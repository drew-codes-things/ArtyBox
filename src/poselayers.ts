import * as THREE from "three";

interface JointPose {
  rotation: THREE.Quaternion;
  position: THREE.Vector3;
}

function poseOf(node: THREE.Object3D): JointPose {
  return { rotation: node.quaternion.clone(), position: node.position.clone() };
}

export class PoseLayer {
  private readonly under = new Map<THREE.Object3D, JointPose>();

  keep(node: THREE.Object3D): void {
    if (!this.under.has(node)) this.under.set(node, poseOf(node));
  }

  restore(): void {
    for (const [node, pose] of this.under) {
      node.quaternion.copy(pose.rotation);
      node.position.copy(pose.position);
    }
    this.under.clear();
  }
}

const CLIP_FADE_SECONDS = 0.3;
const LARGEST_FADE_TURN_PER_SECOND = THREE.MathUtils.degToRad(540);
const ARRIVED_RADIANS = 1e-3;

export class PoseFade {
  private joints: THREE.Object3D[] = [];
  private from: JointPose[] = [];
  private shown: THREE.Quaternion[] = [];
  private age: number | null = null;
  private readonly layer = new PoseLayer();

  attach(joints: THREE.Object3D[]): void {
    this.cancel();
    this.joints = joints;
  }

  begin(): void {
    if (this.age === 0) return;
    this.from = this.joints.map(poseOf);
    this.shown = this.from.map((pose) => pose.rotation.clone());
    this.age = 0;
  }

  cancel(): void {
    this.layer.restore();
    this.age = null;
  }

  restore(): void {
    this.layer.restore();
  }

  apply(deltaSeconds: number): void {
    if (this.age === null) return;
    this.age += deltaSeconds;
    const weight = THREE.MathUtils.smoothstep(this.age / CLIP_FADE_SECONDS, 0, 1);
    const largestTurn = LARGEST_FADE_TURN_PER_SECOND * deltaSeconds;
    let arrived = weight === 1;
    this.joints.forEach((node, index) => {
      this.layer.keep(node);
      const goal = this.from[index].rotation.clone().slerp(node.quaternion, weight);
      const next = this.shown[index].rotateTowards(goal, largestTurn);
      arrived &&= next.angleTo(goal) < ARRIVED_RADIANS;
      node.quaternion.copy(next);
      node.position.lerpVectors(this.from[index].position, node.position.clone(), weight);
    });
    if (arrived) this.age = null;
  }
}
