const STRINGS: Record<string, string> = { VERSION: "WebGL 2.0", SHADING_LANGUAGE_VERSION: "WebGL GLSL ES 3.00" };

export function fakeGl(makeXRCompatible: () => Promise<void>): WebGL2RenderingContext {
  const codes = new Map<string, number>();
  const names = new Map<number, string>();
  const code = (name: string): number => {
    const found = codes.get(name) ?? codes.size + 1;
    codes.set(name, found);
    names.set(found, name);
    return found;
  };
  const methods: Record<string, unknown> = {
    makeXRCompatible,
    getContextAttributes: () => ({ xrCompatible: false, antialias: true, depth: true, stencil: false }),
    getParameter: (parameter: number) => {
      const name = names.get(parameter) ?? "";
      if (name === "SCISSOR_BOX" || name === "VIEWPORT") return [0, 0, 1, 1];
      return STRINGS[name] ?? 16;
    },
    getExtension: () => null,
    getSupportedExtensions: () => [],
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
  };
  return new Proxy(methods, {
    get(target, property) {
      const name = String(property);
      if (name in target) return target[name];
      return /^[A-Z0-9_]+$/.test(name) ? code(name) : () => ({});
    },
  }) as unknown as WebGL2RenderingContext;
}
