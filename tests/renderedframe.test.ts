import type * as THREE from "three";
import { describe, expect, it } from "vitest";
import { RenderedFrame } from "../src/renderedframe";

type Drawn = THREE.Mesh<THREE.PlaneGeometry, THREE.RawShaderMaterial>;

class FakeRenderer {
  readonly domElement = { width: 40, height: 30 };
  onCanvas = "nothing";
  mixed = { newer: "nothing", share: 0 };
  private readonly textures = new Map<unknown, string>();
  private target: unknown = null;

  copyFramebufferToTexture(texture: unknown): void {
    this.textures.set(texture, this.onCanvas);
  }

  setRenderTarget(target: unknown): void {
    this.target = target;
  }

  render({ material }: Drawn): void {
    if (this.target !== null) return;
    const { picture, newer, newerShare } = material.uniforms;
    this.onCanvas = this.textures.get(picture!.value) ?? "nothing";
    this.mixed = { newer: this.textures.get(newer!.value) ?? "nothing", share: newerShare!.value };
  }

  readRenderTargetPixels(): void {}
}

function open() {
  const renderer = new FakeRenderer();
  const frame = new RenderedFrame(renderer as unknown as THREE.WebGLRenderer);
  const draw = (picture: string): void => {
    renderer.onCanvas = picture;
    frame.read();
  };
  return { renderer, frame, draw };
}

describe("the finished frame", () => {
  it("puts back the last picture that was kept, not the one just read", () => {
    const { renderer, frame, draw } = open();
    for (const [safe, unsafe] of [["first", "second"], ["third", "fourth"]] as const) {
      draw(safe);
      frame.keep();
      draw(unsafe);
      frame.restore();
      expect(renderer.onCanvas).toBe(safe);
    }
  });

  it("mixes the newer picture into the one that was kept", () => {
    const { renderer, frame, draw } = open();
    draw("safe");
    frame.keep();
    draw("newer");
    frame.mixIn(0.2);
    expect(renderer.mixed).toEqual({ newer: "newer", share: 0.2 });
    frame.restore();
    expect(renderer.mixed.share).toBe(0);
  });

  it("can put the same picture back again and again", () => {
    const { renderer, frame, draw } = open();
    draw("safe");
    frame.keep();
    for (const unsafe of ["one", "two", "three"]) {
      draw(unsafe);
      frame.restore();
      expect(renderer.onCanvas).toBe("safe");
    }
  });
});
