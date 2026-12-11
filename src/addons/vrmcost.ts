import type { ModelLimits } from "./modelguard";

type Json = Record<string, unknown>;

function isPlainObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function listOf(value: unknown): Json[] {
  return Array.isArray(value) ? (value.filter(isPlainObject) as Json[]) : [];
}

function entriesOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function objectAt(root: unknown, ...keys: string[]): Json | null {
  let current: unknown = root;
  for (const key of keys) current = isPlainObject(current) ? current[key] : undefined;
  return isPlainObject(current) ? current : null;
}

interface SpringGroup {
  label: string;
  joints: number;
  colliderGroups: unknown[];
}

interface SpringSetup {
  version: string;
  colliderCounts: number[];
  groups: SpringGroup[];
}

function referenceProblem(value: unknown, size: number, label: string): string | null {
  return isCount(value) && value < size ? null : `${label} must be a whole number that names an existing entry.`;
}

function objectsOf(value: unknown, label: string): Json[] | string {
  const entries = entriesOf(value);
  return entries.every(isPlainObject) ? (entries as Json[]) : `Every entry of ${label} must be an object.`;
}

function springsOfVrm1(model: Json, nodeCount: number): SpringSetup | string | null {
  const springBone = objectAt(model, "extensions", "VRMC_springBone");
  if (!springBone) return null;
  const colliders = objectsOf(springBone.colliders, "the spring colliders");
  if (typeof colliders === "string") return colliders;
  for (const [index, collider] of colliders.entries()) {
    const problem = referenceProblem(collider.node, nodeCount, `spring collider ${index} node`);
    if (problem) return problem;
  }
  const colliderGroups = objectsOf(springBone.colliderGroups, "the spring collider groups");
  if (typeof colliderGroups === "string") return colliderGroups;
  const colliderCounts: number[] = [];
  for (const [index, group] of colliderGroups.entries()) {
    for (const collider of entriesOf(group.colliders)) {
      const problem = referenceProblem(collider, colliders.length, `a collider of spring collider group ${index}`);
      if (problem) return problem;
    }
    colliderCounts.push(entriesOf(group.colliders).length);
  }
  const springs = objectsOf(springBone.springs, "the springs");
  if (typeof springs === "string") return springs;
  const groups: SpringGroup[] = [];
  for (const [index, spring] of springs.entries()) {
    const joints = objectsOf(spring.joints, `the joints of spring ${index}`);
    if (typeof joints === "string") return joints;
    for (const joint of joints) {
      const problem = referenceProblem(joint.node, nodeCount, `a joint of spring ${index}`);
      if (problem) return problem;
    }
    groups.push({ label: `spring ${index}`, joints: joints.length, colliderGroups: entriesOf(spring.colliderGroups) });
  }
  return { version: "VRMC_springBone", colliderCounts, groups };
}

function childrenOf(node: unknown, nodeCount: number): number[] {
  const children = isPlainObject(node) ? entriesOf(node.children) : [];
  return children.filter((child): child is number => isCount(child) && child < nodeCount);
}

function loaderObjectsPerNode(model: Json, colliderGroups: Json[]): number[] {
  const nodes = entriesOf(model.nodes);
  const meshes = entriesOf(model.meshes);
  const weights = nodes.map((node) => {
    const mesh = isPlainObject(node) && isCount(node.mesh) ? meshes[node.mesh] : undefined;
    const primitives = isPlainObject(mesh) ? entriesOf(mesh.primitives).length : 0;
    return 1 + (primitives > 1 ? primitives : 0);
  });
  for (const group of colliderGroups) if (isCount(group.node) && group.node < nodes.length) weights[group.node]! += entriesOf(group.colliders).length;
  return weights;
}

function subtreeTotals(model: Json, weights: number[]): number[] {
  const nodes = entriesOf(model.nodes);
  const totals = [...weights];
  const hasParent = new Array<boolean>(nodes.length).fill(false);
  for (const node of nodes) for (const child of childrenOf(node, nodes.length)) hasParent[child] = true;
  const order: number[] = [];
  const pending = nodes.map((_, index) => index).filter((index) => !hasParent[index]);
  while (pending.length > 0) {
    const index = pending.pop()!;
    order.push(index);
    pending.push(...childrenOf(nodes[index], nodes.length));
  }
  for (const index of order.reverse()) for (const child of childrenOf(nodes[index], nodes.length)) totals[index]! += totals[child]!;
  return totals;
}

function vrm0ColliderGroups(secondary: Json, nodeCount: number): Json[] | string {
  const colliderGroups = objectsOf(secondary.colliderGroups, "the VRM collider groups");
  if (typeof colliderGroups === "string") return colliderGroups;
  for (const [index, group] of colliderGroups.entries()) {
    const problem = referenceProblem(group.node, nodeCount, `VRM collider group ${index} node`);
    if (problem) return problem;
    const colliders = objectsOf(group.colliders, `the colliders of VRM collider group ${index}`);
    if (typeof colliders === "string") return colliders;
  }
  return colliderGroups;
}

function springsOfVrm0(model: Json, nodeCount: number): SpringSetup | string | null {
  const secondary = objectAt(model, "extensions", "VRM", "secondaryAnimation");
  if (!secondary) return null;
  const colliderGroups = vrm0ColliderGroups(secondary, nodeCount);
  if (typeof colliderGroups === "string") return colliderGroups;
  const boneGroups = objectsOf(secondary.boneGroups, "the VRM spring bone groups");
  if (typeof boneGroups === "string") return boneGroups;
  const totals = subtreeTotals(model, loaderObjectsPerNode(model, colliderGroups));
  const listed = new Set<number>();
  const groups: SpringGroup[] = [];
  for (const [index, group] of boneGroups.entries()) {
    let joints = 0;
    for (const bone of entriesOf(group.bones)) {
      const problem = referenceProblem(bone, nodeCount, `a bone of spring bone group ${index}`);
      if (problem) return problem;
      if (listed.has(bone as number)) return `node ${bone as number} is listed as a VRM spring bone more than once.`;
      listed.add(bone as number);
      joints += totals[bone as number]!;
    }
    groups.push({ label: `spring bone group ${index}`, joints, colliderGroups: entriesOf(group.colliderGroups) });
  }
  return { version: "VRM secondaryAnimation", colliderCounts: colliderGroups.map((group) => entriesOf(group.colliders).length), groups };
}

function springSetupProblem(setup: SpringSetup, limits: ModelLimits): string | null {
  const colliders = setup.colliderCounts.reduce((total, count) => total + count, 0);
  if (colliders > limits.maxSpringColliders) return `The model's ${setup.version} has ${colliders} colliders, more than the ${limits.maxSpringColliders} allowed.`;
  let joints = 0;
  let collisions = 0;
  for (const group of setup.groups) {
    if (group.colliderGroups.length > limits.maxSpringColliderGroups) return `${group.label} lists ${group.colliderGroups.length} collider groups, more than the ${limits.maxSpringColliderGroups} allowed.`;
    let reachable = 0;
    for (const colliderGroup of group.colliderGroups) {
      const problem = referenceProblem(colliderGroup, setup.colliderCounts.length, `a collider group of ${group.label}`);
      if (problem) return problem;
      reachable += setup.colliderCounts[colliderGroup as number]!;
    }
    joints += group.joints;
    collisions += group.joints * reachable;
  }
  if (joints > limits.maxSpringJoints) return `The model's ${setup.version} moves ${joints} spring joints, more than the ${limits.maxSpringJoints} allowed.`;
  return collisions > limits.maxSpringCollisions ? `The model's ${setup.version} tests ${collisions} joint and collider pairs each frame, more than the ${limits.maxSpringCollisions} allowed.` : null;
}

function expressionCount(expressions: Json): { count: number; binds: number } {
  let count = 0;
  let binds = 0;
  for (const group of ["preset", "custom"]) {
    const members = objectAt(expressions, group);
    if (!members) continue;
    for (const expression of Object.values(members)) {
      count += 1;
      if (!isPlainObject(expression)) continue;
      for (const key of ["morphTargetBinds", "materialColorBinds", "textureTransformBinds"]) binds += entriesOf(expression[key]).length;
    }
  }
  return { count, binds };
}

function blendShapeCount(master: Json): { count: number; binds: number } {
  const groups = listOf(master.blendShapeGroups);
  const binds = groups.reduce((total, group) => total + entriesOf(group.binds).length + entriesOf(group.materialValues).length, 0);
  return { count: entriesOf(master.blendShapeGroups).length, binds };
}

function expressionProblem(model: Json, limits: ModelLimits): string | null {
  const vrm1 = objectAt(model, "extensions", "VRMC_vrm", "expressions");
  const vrm0 = objectAt(model, "extensions", "VRM", "blendShapeMaster");
  for (const totals of [vrm1 ? expressionCount(vrm1) : null, vrm0 ? blendShapeCount(vrm0) : null]) {
    if (!totals) continue;
    if (totals.count > limits.maxExpressions) return `The model has ${totals.count} expressions, more than the ${limits.maxExpressions} allowed.`;
    if (totals.binds > limits.maxExpressionBinds) return `The model's expressions hold ${totals.binds} binds, more than the ${limits.maxExpressionBinds} allowed.`;
  }
  return null;
}

export function vrmCostProblem(model: Json, limits: ModelLimits): string | null {
  const nodeCount = entriesOf(model.nodes).length;
  for (const setup of [springsOfVrm1(model, nodeCount), springsOfVrm0(model, nodeCount)]) {
    if (setup === null) continue;
    if (typeof setup === "string") return setup;
    const problem = springSetupProblem(setup, limits);
    if (problem) return problem;
  }
  return expressionProblem(model, limits);
}
