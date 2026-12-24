const BYTE = 255;
const NOISE_GOLDEN = 0x9e3779b9;
const DEFAULT_SEED = 1;
const SKIN_SIZE = 128;
const WEAVE_SIZE = 64;
const PATTERN_SIZE = 128;
const FACE_SIZE = 256;
const THREAD_PIXELS = 8;
const WEAVE_DEPTH = 0.35;
const NORMAL_STRENGTH = 1.6;
const FACE_EDGE = 0.012;

export const WEAVES = ["plain", "twill", "knit"];
export const PATTERNS = ["stripes", "checks", "dots"];

export function linearFromSrgb(value) {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function srgbFromLinear(value) {
  return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
}

const COLOR_DECIMALS = 12;

function sameOnEveryNode(value) {
  return Number(value.toFixed(COLOR_DECIMALS));
}

export function linearColor(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`${hex} is not a colour such as #aabbcc`);
  return [1, 3, 5].map((start) => linearFromSrgb(Number.parseInt(hex.slice(start, start + 2), 16) / BYTE)).map(sameOnEveryNode);
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function colorByte(linear) {
  return Math.round(srgbFromLinear(clamp01(linear)) * BYTE);
}

function mix(from, to, amount) {
  return from + (to - from) * amount;
}

function smooth(amount) {
  return amount * amount * (3 - 2 * amount);
}

export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

function tilingNoise(seed, cells) {
  const random = seededRandom(seed);
  const grid = Float64Array.from({ length: cells * cells }, random);
  const at = (column, row) => grid[(row % cells) * cells + (column % cells)];
  return (u, v) => {
    const x = u * cells;
    const y = v * cells;
    const column = Math.floor(x);
    const row = Math.floor(y);
    const across = smooth(x - column);
    const down = smooth(y - row);
    return mix(mix(at(column, row), at(column + 1, row), across), mix(at(column, row + 1), at(column + 1, row + 1), across), down);
  };
}

function octaveSeed(seed, octave) {
  return (seed + Math.imul(octave, NOISE_GOLDEN)) >>> 0;
}

function colorImage(size, shade) {
  const pixels = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) pixels.set(shade(x, y).map(colorByte), (y * size + x) * 3);
  }
  return { width: size, height: size, channels: 3, colorSpace: "srgb", pixels };
}

export function skinTexture({ color = "#edc4a8", seed = DEFAULT_SEED, size = SKIN_SIZE } = {}) {
  const base = linearColor(color);
  const patches = tilingNoise(octaveSeed(seed, 1), 4);
  const pores = tilingNoise(octaveSeed(seed, 2), size / 2);
  return colorImage(size, (x, y) => {
    const warmth = patches(x / size, y / size) - 0.5;
    const light = 1 + (pores(x / size, y / size) - 0.5) * 0.08;
    return [base[0] * light * (1 + warmth * 0.04), base[1] * light * (1 - warmth * 0.1), base[2] * light * (1 - warmth * 0.12)];
  });
}

function threadProfile(position) {
  return Math.sin(Math.PI * ((position % THREAD_PIXELS) + 0.5) / THREAD_PIXELS);
}

function warpIsOnTop(kind, column, row) {
  return kind === "plain" ? (column + row) % 2 === 0 : (column + row) % 4 < 2;
}

function knitHeight(x, y) {
  const across = (x % THREAD_PIXELS) / THREAD_PIXELS - 0.5;
  const slanted = y + Math.abs(across) * THREAD_PIXELS;
  return threadProfile(slanted) * (0.4 + 0.6 * Math.sin(Math.PI * Math.min(1, Math.abs(across) * 2 + 0.2)));
}

function weaveHeight(kind, x, y) {
  if (kind === "knit") return knitHeight(x, y);
  const onTop = warpIsOnTop(kind, Math.floor(x / THREAD_PIXELS), Math.floor(y / THREAD_PIXELS));
  return onTop ? threadProfile(x) : 0.75 * threadProfile(y);
}

function requireKnown(kind, known, label) {
  if (!known.includes(kind)) throw new Error(`${kind} is not a ${label}: choose ${known.join(", ")}`);
}

function weaveHeights(kind, size) {
  requireKnown(kind, WEAVES, "weave");
  if (size % (THREAD_PIXELS * 4) !== 0) throw new Error(`a weave needs a size that is a multiple of ${THREAD_PIXELS * 4}`);
  const heights = new Float64Array(size * size);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) heights[y * size + x] = weaveHeight(kind, x, y);
  return heights;
}

export function weaveTexture({ kind = "plain", color = "#48669e", seed = DEFAULT_SEED, size = WEAVE_SIZE } = {}) {
  const heights = weaveHeights(kind, size);
  const average = heights.reduce((total, height) => total + height, 0) / heights.length;
  const base = linearColor(color);
  const fibres = tilingNoise(octaveSeed(seed, 1), size / 2);
  return colorImage(size, (x, y) => {
    const light = 1 + (heights[y * size + x] - average) * WEAVE_DEPTH + (fibres(x / size, y / size) - 0.5) * 0.12;
    return base.map((channel) => channel * light);
  });
}

export function weaveNormalTexture({ kind = "plain", size = WEAVE_SIZE } = {}) {
  const heights = weaveHeights(kind, size);
  const at = (x, y) => heights[((y + size) % size) * size + ((x + size) % size)];
  const pixels = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const slopeX = ((at(x - 1, y) - at(x + 1, y)) / 2) * NORMAL_STRENGTH;
      const slopeY = ((at(x, y + 1) - at(x, y - 1)) / 2) * NORMAL_STRENGTH;
      const length = Math.hypot(slopeX, slopeY, 1);
      pixels.set([slopeX, slopeY, 1].map((part) => Math.round((part / length / 2 + 0.5) * BYTE)), (y * size + x) * 3);
    }
  }
  return { width: size, height: size, channels: 3, colorSpace: "linear", pixels };
}

function patternAmount(kind, u, v) {
  if (kind === "stripes") return (v * 4) % 1 < 0.35 ? 1 : 0;
  if (kind === "checks") return (((u * 4) % 1 < 0.5 ? 1 : 0) + ((v * 4) % 1 < 0.5 ? 1 : 0)) / 2;
  const shifted = Math.floor(v * 4) % 2 === 0 ? 0 : 0.5;
  return Math.hypot(((u * 4 + shifted) % 1) - 0.5, ((v * 4) % 1) - 0.5) < 0.24 ? 1 : 0;
}

export function patternTexture({ kind = "stripes", color = "#48669e", accent = "#f2efe6", seed = DEFAULT_SEED, size = PATTERN_SIZE } = {}) {
  requireKnown(kind, PATTERNS, "pattern");
  const base = linearColor(color);
  const over = linearColor(accent);
  const fibres = tilingNoise(octaveSeed(seed, 1), size / 2);
  return colorImage(size, (x, y) => {
    const amount = patternAmount(kind, (x + 0.5) / size, (y + 0.5) / size);
    const light = 1 + (fibres(x / size, y / size) - 0.5) * 0.14;
    return base.map((channel, index) => mix(channel, over[index], amount) * light);
  });
}

function insideEllipse(u, v, [centerU, centerV, radiusU, radiusV]) {
  const distance = Math.hypot((u - centerU) / radiusU, (v - centerV) / radiusV) - 1;
  return clamp01(0.5 - (distance * Math.min(radiusU, radiusV)) / FACE_EDGE);
}

function onArc(u, v, [centerU, centerV, halfWidth, bend, thickness]) {
  const across = (u - centerU) / halfWidth;
  if (Math.abs(across) > 1) return 0;
  const middle = centerV + bend * (across * across - 1);
  const half = thickness * Math.sqrt(1 - across * across);
  return clamp01(0.5 + (half - Math.abs(v - middle)) / FACE_EDGE);
}

function faceLayers(iris, seed) {
  const random = seededRandom(seed);
  const browTilt = 0.035 + random() * 0.02;
  const smile = -0.03 - random() * 0.02;
  const layers = [];
  for (const side of [-1, 1]) {
    const eye = 0.5 + side * 0.19;
    layers.push(
      { color: "#e98f86", strength: 0.35, cover: (u, v) => insideEllipse(u, v, [0.5 + side * 0.3, 0.62, 0.09, 0.05]) },
      { color: "#fbfaf7", strength: 1, cover: (u, v) => insideEllipse(u, v, [eye, 0.45, 0.085, 0.1]) },
      { color: iris, strength: 1, cover: (u, v) => insideEllipse(u, v, [eye, 0.46, 0.055, 0.08]) },
      { color: "#17141c", strength: 1, cover: (u, v) => insideEllipse(u, v, [eye, 0.46, 0.028, 0.045]) },
      { color: "#ffffff", strength: 1, cover: (u, v) => insideEllipse(u, v, [eye + 0.02, 0.425, 0.016, 0.02]) },
      { color: "#2a2028", strength: 1, cover: (u, v) => onArc(u, v, [eye, 0.4, 0.095, 0.05, 0.016]) },
      { color: "#4a3428", strength: 1, cover: (u, v) => onArc(u, v, [eye, 0.28, 0.09, browTilt, 0.014]) },
    );
  }
  layers.push({ color: "#a8433f", strength: 1, cover: (u, v) => onArc(u, v, [0.5, 0.76, 0.12, smile, 0.014]) });
  return layers.map((layer) => ({ ...layer, color: linearColor(layer.color) }));
}

function composite(layers, clear, u, v) {
  let color = clear;
  let alpha = 0;
  for (const layer of layers) {
    const cover = layer.cover(u, v) * layer.strength;
    if (cover <= 0) continue;
    const total = cover + alpha * (1 - cover);
    color = color.map((channel, index) => (layer.color[index] * cover + channel * alpha * (1 - cover)) / total);
    alpha = total;
  }
  return [...color.map(colorByte), Math.round(alpha * BYTE)];
}

export function faceTexture({ iris = "#3f7a6b", skin = "#edc4a8", seed = DEFAULT_SEED, size = FACE_SIZE } = {}) {
  const layers = faceLayers(iris, seed);
  const clear = linearColor(skin);
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) pixels.set(composite(layers, clear, (x + 0.5) / size, (y + 0.5) / size), (y * size + x) * 4);
  }
  return { width: size, height: size, channels: 4, colorSpace: "srgb", pixels };
}
