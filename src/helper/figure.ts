import type { Mood } from "./board";

export interface Face {
  eyes: string;
  mouth: string;
}

export const FACES: Record<Mood, Face> = {
  thinking: { eyes: "M20 30a3 3 0 1 0 6 0a3 3 0 1 0-6 0M40 30a3 3 0 1 0 6 0a3 3 0 1 0-6 0", mouth: "M28 46h10" },
  happy: { eyes: "M19 35q4-7 8 0M39 35q4-7 8 0", mouth: "M24 42q9 11 18 0" },
  worried: { eyes: "M19 31l8-4M47 31l-8-4M22 35h2M42 35h2", mouth: "M24 49q4-6 9-2t9-2" },
  surprised: { eyes: "M18 33a5 5 0 1 0 10 0a5 5 0 1 0-10 0M38 33a5 5 0 1 0 10 0a5 5 0 1 0-10 0", mouth: "M28 47a5 6 0 1 0 10 0a5 6 0 1 0-10 0" },
};

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

function shape(tag: string, attributes: Record<string, string>): SVGElement {
  const node = document.createElementNS(SVG_NAMESPACE, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

export interface Figure {
  root: SVGElement;
  setMood(mood: Mood): void;
}

export function createFigure(): Figure {
  const root = shape("svg", { viewBox: "0 0 66 76", class: "helper-figure", "aria-hidden": "true" });
  const eyes = shape("path", { class: "helper-face" });
  const mouth = shape("path", { class: "helper-face" });
  root.append(
    shape("path", { class: "helper-stalk", d: "M33 14V7" }),
    shape("path", { class: "helper-spark", d: "M33 0l5 5l-5 5l-5-5z" }),
    shape("rect", { class: "helper-body", x: "7", y: "14", width: "52", height: "48", rx: "20" }),
    shape("ellipse", { class: "helper-shadow", cx: "33", cy: "72", rx: "17", ry: "3" }),
    eyes,
    mouth,
  );
  return {
    root,
    setMood(mood) {
      root.dataset.mood = mood;
      eyes.setAttribute("d", FACES[mood].eyes);
      mouth.setAttribute("d", FACES[mood].mouth);
    },
  };
}
