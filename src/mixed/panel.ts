import * as THREE from "three";

export type RoomAction = "move" | "turn-left" | "turn-right" | "smaller" | "bigger" | "real-size" | "mic" | "stop" | "leave";

export const PANEL_PIXELS = { width: 768, height: 480 } as const;
export const PANEL_METRES = { width: 0.6, height: 0.375 } as const;
const TEXT_LINES = 5;
const LINE_HEIGHT = 44;
const MARGIN = 20;
const BUTTON_HEIGHT = 90;
export const PANEL_DRAW_ORDER = 110;
export const REDRAW_EVERY_MS = 200;
const DISTANCE = 0.9;
const BELOW_EYES = 0.35;
const TOO_FAR = 1.8;
const TOO_FAR_AROUND = 0.65;
const SETTLED = 0.05;
const FOLLOW_PER_SECOND = 4;

export interface PanelButton {
  action: RoomAction;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function row(y: number, entries: readonly (readonly [RoomAction, string])[]): PanelButton[] {
  const width = (PANEL_PIXELS.width - MARGIN) / entries.length;
  return entries.map(([action, label], index) => ({ action, label, x: MARGIN + index * width, y, width: width - MARGIN, height: BUTTON_HEIGHT }));
}

export const PANEL_BUTTONS: readonly PanelButton[] = [
  ...row(260, [["move", "Move"], ["turn-left", "Turn left"], ["turn-right", "Turn right"], ["smaller", "Smaller"], ["bigger", "Bigger"]]),
  ...row(370, [["real-size", "Real size"], ["mic", "Mic"], ["stop", "Stop"], ["leave", "Leave room"]]),
];

export function buttonAt(x: number, y: number): RoomAction | null {
  const found = PANEL_BUTTONS.find((button) => x >= button.x && x <= button.x + button.width && y >= button.y && y <= button.y + button.height);
  return found?.action ?? null;
}

export function wrapLines(text: string, fits: (line: string) => boolean): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const longer = line ? `${line} ${word}` : word;
    if (line && !fits(longer)) {
      lines.push(line);
      line = word;
    } else line = longer;
  }
  if (line) lines.push(line);
  return lines.slice(-TEXT_LINES);
}

export class HeadsetPanel {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly texture: THREE.CanvasTexture;
  private readonly pen: CanvasRenderingContext2D | null;
  private readonly inverse = new THREE.Matrix4();
  private readonly origin = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly goal = new THREE.Vector3();
  private hint = "";
  private text = "";
  private mic = "";
  private drawnHint = "";
  private drawnText = "";
  private drawnMic = "";
  private drawnAt = -Infinity;
  private following = false;
  private placed = false;

  constructor(private readonly scene: THREE.Scene, canvas: HTMLCanvasElement) {
    canvas.width = PANEL_PIXELS.width;
    canvas.height = PANEL_PIXELS.height;
    this.pen = canvas.getContext("2d");
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(PANEL_METRES.width, PANEL_METRES.height),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthTest: false }),
    );
    this.mesh.renderOrder = PANEL_DRAW_ORDER;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  show(hint: string, text: string, mic: string): void {
    this.hint = hint;
    this.text = text;
    this.mic = mic;
  }

  update(now: number, deltaSeconds: number, viewer: THREE.Vector3, forward: THREE.Vector3): void {
    this.follow(deltaSeconds, viewer, forward);
    if (this.hint === this.drawnHint && this.text === this.drawnText && this.mic === this.drawnMic && this.drawnAt > -Infinity) return;
    if (now - this.drawnAt < REDRAW_EVERY_MS) return;
    this.drawnAt = now;
    this.drawnHint = this.hint;
    this.drawnText = this.text;
    this.drawnMic = this.mic;
    this.draw();
  }

  hit(origin: THREE.Vector3, direction: THREE.Vector3): RoomAction | null {
    const distance = this.reach(origin, direction);
    if (distance === null) return null;
    const across = (this.origin.x + this.direction.x * distance) / PANEL_METRES.width + 0.5;
    const down = 0.5 - (this.origin.y + this.direction.y * distance) / PANEL_METRES.height;
    return buttonAt(across * PANEL_PIXELS.width, down * PANEL_PIXELS.height);
  }

  reach(origin: THREE.Vector3, direction: THREE.Vector3): number | null {
    if (!this.mesh.visible) return null;
    this.mesh.updateMatrixWorld(true);
    this.inverse.copy(this.mesh.matrixWorld).invert();
    this.origin.copy(origin).applyMatrix4(this.inverse);
    this.direction.copy(direction).transformDirection(this.inverse);
    const distance = -this.origin.z / this.direction.z;
    if (!(distance > 0)) return null;
    const across = this.origin.x + this.direction.x * distance;
    const up = this.origin.y + this.direction.y * distance;
    return Math.abs(across) <= PANEL_METRES.width / 2 && Math.abs(up) <= PANEL_METRES.height / 2 ? distance : null;
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
  }

  private follow(deltaSeconds: number, viewer: THREE.Vector3, forward: THREE.Vector3): void {
    const flat = Math.hypot(forward.x, forward.z) || 1;
    this.goal.set(viewer.x + (forward.x / flat) * DISTANCE, viewer.y - BELOW_EYES, viewer.z + (forward.z / flat) * DISTANCE);
    const { position } = this.mesh;
    const awayX = position.x - viewer.x;
    const awayZ = position.z - viewer.z;
    const away = Math.hypot(awayX, awayZ) || 1;
    const facing = (awayX * forward.x + awayZ * forward.z) / (away * flat);
    if (away > TOO_FAR || Math.acos(Math.min(1, Math.max(-1, facing))) > TOO_FAR_AROUND) this.following = true;
    if (!this.placed) {
      this.placed = true;
      this.following = false;
      this.mesh.visible = true;
      position.copy(this.goal);
    } else if (this.following) {
      position.lerp(this.goal, 1 - Math.exp(-FOLLOW_PER_SECOND * deltaSeconds));
      this.following = position.distanceTo(this.goal) > SETTLED;
    }
    this.mesh.lookAt(viewer);
  }

  private draw(): void {
    const pen = this.pen;
    if (!pen) return;
    pen.clearRect(0, 0, PANEL_PIXELS.width, PANEL_PIXELS.height);
    pen.fillStyle = "rgba(12, 14, 32, 0.88)";
    pen.fillRect(0, 0, PANEL_PIXELS.width, PANEL_PIXELS.height);
    pen.font = "32px system-ui, sans-serif";
    pen.textBaseline = "top";
    pen.textAlign = "left";
    pen.fillStyle = "#e8ecff";
    const width = PANEL_PIXELS.width - 2 * MARGIN;
    const fits = (line: string): boolean => pen.measureText(line).width <= width;
    const hint = wrapLines(this.hint, fits);
    const lines = [...hint, ...wrapLines(this.text, fits).slice(hint.length - TEXT_LINES)];
    lines.forEach((line, index) => pen.fillText(line, MARGIN, MARGIN + index * LINE_HEIGHT, width));
    pen.font = "26px system-ui, sans-serif";
    pen.textBaseline = "middle";
    pen.textAlign = "center";
    for (const button of PANEL_BUTTONS) {
      pen.fillStyle = "#2a3566";
      pen.fillRect(button.x, button.y, button.width, button.height);
      pen.fillStyle = "#e8ecff";
      pen.fillText(button.action === "mic" ? this.mic : button.label, button.x + button.width / 2, button.y + button.height / 2, button.width - 8);
    }
    this.texture.needsUpdate = true;
  }
}
