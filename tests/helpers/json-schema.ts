type Schema = Record<string, unknown>;

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (Number.isInteger(value)) return "integer";
  return typeof value;
}

function typeMatches(expected: string, value: unknown): boolean {
  const actual = typeOf(value);
  return expected === actual || (expected === "number" && actual === "integer");
}

function resolveRef(root: Schema, ref: string): Schema {
  const parts = ref.replace(/^#\//, "").split("/");
  let node: unknown = root;
  for (const part of parts) node = (node as Schema)[part];
  return node as Schema;
}

export function validateAgainstSchema(root: Schema, value: unknown, schema: Schema = root, path = "$"): string[] {
  if (typeof schema.$ref === "string") return validateAgainstSchema(root, value, resolveRef(root, schema.$ref), path);
  const problems: string[] = [];
  if (schema.not && validateAgainstSchema(root, value, schema.not as Schema, path).length === 0) problems.push(`${path}: matches what it must not`);
  const types = schema.type === undefined ? [] : ([] as string[]).concat(schema.type as string | string[]);
  if (types.length > 0 && !types.some((expected) => typeMatches(expected, value))) return [`${path}: expected ${types.join("|")}, got ${typeOf(value)}`];
  if ("const" in schema && value !== schema.const) problems.push(`${path}: must equal ${JSON.stringify(schema.const)}`);
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) problems.push(`${path}: not one of ${JSON.stringify(schema.enum)}`);
  if (typeof value === "string") {
    const codePoints = [...value].length;
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern, "u").test(value)) problems.push(`${path}: does not match ${schema.pattern}`);
    if (typeof schema.minLength === "number" && codePoints < schema.minLength) problems.push(`${path}: shorter than ${schema.minLength}`);
    if (typeof schema.maxLength === "number" && codePoints > schema.maxLength) problems.push(`${path}: longer than ${schema.maxLength}`);
  }
  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) problems.push(`${path}: below ${schema.minimum}`);
    if (typeof schema.maximum === "number" && value > schema.maximum) problems.push(`${path}: above ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) problems.push(`${path}: more than ${schema.maxItems} items`);
    if (typeof schema.minItems === "number" && value.length < schema.minItems) problems.push(`${path}: fewer than ${schema.minItems} items`);
    if (schema.items) value.forEach((item, index) => problems.push(...validateAgainstSchema(root, item, schema.items as Schema, `${path}[${index}]`)));
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of (schema.required as string[] | undefined) ?? []) if (!(key in record)) problems.push(`${path}: missing ${key}`);
    const properties = (schema.properties as Record<string, Schema> | undefined) ?? {};
    if (schema.additionalProperties === false) for (const key of Object.keys(record)) if (!Object.hasOwn(properties, key)) problems.push(`${path}: unknown ${key}`);
    for (const [key, child] of Object.entries(properties)) if (key in record) problems.push(...validateAgainstSchema(root, record[key], child, `${path}.${key}`));
  }
  return problems;
}
