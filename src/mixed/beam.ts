import * as THREE from "three";
import { PANEL_DRAW_ORDER } from "./panel";

export const BEAM_METRES = 1;
const DOT_RADIUS = 0.008;
const BEAM_COLOR = 0xffffff;
const ALONG = new THREE.Vector3(0, 0, -1);

export class PointerBeam {
  readonly line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  readonly dot: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;

  constructor(private readonly scene: THREE.Scene) {
    this.line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), ALONG]),
      new THREE.LineBasicMaterial({ color: BEAM_COLOR, transparent: true, opacity: 0.7, depthTest: false }),
    );
    this.dot = new THREE.Mesh(new THREE.SphereGeometry(DOT_RADIUS, 8, 6), new THREE.MeshBasicMaterial({ color: BEAM_COLOR, transparent: true, depthTest: false }));
    this.line.renderOrder = PANEL_DRAW_ORDER + 1;
    this.dot.renderOrder = PANEL_DRAW_ORDER + 2;
    this.line.frustumCulled = false;
    this.hide();
    scene.add(this.line, this.dot);
  }

  show(origin: THREE.Vector3, direction: THREE.Vector3, reach: number | null): void {
    const length = reach ?? BEAM_METRES;
    this.line.position.copy(origin);
    this.line.quaternion.setFromUnitVectors(ALONG, direction);
    this.line.scale.set(1, 1, length);
    this.line.visible = true;
    this.dot.position.copy(direction).multiplyScalar(length).add(origin);
    this.dot.visible = reach !== null;
  }

  hide(): void {
    this.line.visible = false;
    this.dot.visible = false;
  }

  dispose(): void {
    this.scene.remove(this.line, this.dot);
    this.line.geometry.dispose();
    this.line.material.dispose();
    this.dot.geometry.dispose();
    this.dot.material.dispose();
  }
}
