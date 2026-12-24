const LIMIT = 3;
const LARGEST_SAFE_SHARE = 0.25;
const JUDGED_BY_AREA = /starter animation|cover turn 4 a second|^desktop stream /;
const JUDGED_BY_PIXELS = /^\w+ hostile /;
const MOST_HELD_SHARES = [[/^\w+ (scene|speaking mouth|built-in) /, 0], [/starter animation/, 0.1]];

export function staysWithinLimits(name, report) {
  const movementOnly = JUDGED_BY_AREA.test(name) && report.area <= LIMIT && report.share <= LARGEST_SAFE_SHARE;
  const pixelsStaySafe = JUDGED_BY_PIXELS.test(name) && report.area <= LIMIT;
  const isHeldTooOften = MOST_HELD_SHARES.some(([calm, most]) => calm.test(name) && report.held > most * report.frames);
  return ((report.luminance <= LIMIT && report.red <= LIMIT) || movementOnly || pixelsStaySafe) && !isHeldTooOften;
}
