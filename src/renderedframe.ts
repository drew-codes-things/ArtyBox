import * as THREE from "three";
import { CHANNELS_PER_POINT, SAMPLE_GRID } from "./flashguard";

export interface Placement {
  left: number;
  top: number;
  width: number;
  height: number;
}

const WHOLE_VIEW: Placement = { left: 0, top: 0, width: 1, height: 1 };

const VERTEX = `
out vec2 place;
void main() {
  place = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const COPY = `
uniform sampler2D picture;
uniform sampler2D newer;
uniform float newerShare;
in vec2 place;
out vec4 color;
void main() {
  color = mix(texture(picture, place), texture(newer, place), newerShare);
}`;

const SAMPLE = `
uniform sampler2D picture;
uniform vec4 canvasBox;
out vec4 color;
vec2 scatter(vec2 cell) {
  return fract(sin(vec2(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)))) * 43758.5453);
}
void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  vec2 onPage = (cell + scatter(cell)) / vec2(${SAMPLE_GRID.columns}.0, ${SAMPLE_GRID.rows}.0);
  vec2 onCanvas = (onPage - canvasBox.xy) / canvasBox.zw;
  bool isOutside = any(lessThan(onCanvas, vec2(0.0))) || any(greaterThan(onCanvas, vec2(1.0)));
  color = isOutside ? vec4(0.0) : texture(picture, vec2(onCanvas.x, 1.0 - onCanvas.y));
}`;

function fullScreen(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.Mesh<THREE.PlaneGeometry, THREE.RawShaderMaterial> {
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: `in vec3 position;${VERTEX}`,
    fragmentShader: `precision highp float;${fragmentShader}`,
    uniforms,
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  return mesh;
}

export class RenderedFrame {
  private readonly camera = new THREE.Camera();
  private readonly grid = new THREE.WebGLRenderTarget(SAMPLE_GRID.columns, SAMPLE_GRID.rows, { depthBuffer: false });
  private readonly points = new Uint8Array(SAMPLE_GRID.columns * SAMPLE_GRID.rows * CHANNELS_PER_POINT);
  private readonly picture: THREE.IUniform<THREE.Texture | null> = { value: null };
  private readonly canvasBox = { value: new THREE.Vector4() };
  private readonly newer: THREE.IUniform<THREE.Texture | null> = { value: null };
  private readonly newerShare = { value: 0 };
  private readonly copy = fullScreen(COPY, { picture: this.picture, newer: this.newer, newerShare: this.newerShare });
  private readonly sample = fullScreen(SAMPLE, { picture: this.picture, canvasBox: this.canvasBox });
  private kept = new THREE.FramebufferTexture(1, 1);
  private latest = new THREE.FramebufferTexture(1, 1);

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  read({ left, top, width, height } = WHOLE_VIEW): Uint8Array {
    this.fitLatest();
    this.renderer.copyFramebufferToTexture(this.latest);
    this.canvasBox.value.set(left, top, width, height);
    this.draw(this.sample, this.latest, this.grid);
    this.renderer.readRenderTargetPixels(this.grid, 0, 0, SAMPLE_GRID.columns, SAMPLE_GRID.rows, this.points);
    return this.points;
  }

  keep(): void {
    [this.kept, this.latest] = [this.latest, this.kept];
  }

  restore(): void {
    this.mixIn(0);
  }

  mixIn(newerShare: number): void {
    this.newer.value = this.latest;
    this.newerShare.value = newerShare;
    this.draw(this.copy, this.kept, null);
  }

  dispose(): void {
    for (const { geometry, material } of [this.copy, this.sample]) {
      geometry.dispose();
      material.dispose();
    }
    for (const owned of [this.grid, this.kept, this.latest]) owned.dispose();
  }

  private fitLatest(): void {
    const { width, height } = this.renderer.domElement;
    if (this.latest.image.width === width && this.latest.image.height === height) return;
    this.latest.dispose();
    this.latest = new THREE.FramebufferTexture(width, height);
  }

  private draw(mesh: THREE.Mesh, picture: THREE.Texture, target: THREE.WebGLRenderTarget | null): void {
    this.picture.value = picture;
    this.renderer.setRenderTarget(target);
    this.renderer.render(mesh as unknown as THREE.Scene, this.camera);
    this.renderer.setRenderTarget(null);
  }
}
