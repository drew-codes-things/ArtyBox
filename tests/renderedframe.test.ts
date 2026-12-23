import type * as THREE from "three";
import { describe, expect, it } from "vitest";
import { RenderedFrame } from "../src/renderedframe";

type Drawn = THREE.Mesh<THREE.PlaneGeometry, THREE.RawShaderMaterial>;

class FakeRenderer {
  readonly domElement = { width: 40, height: 30 };
  onCanvas = "nothing";
  private readonly textures = new Map<unknown, string>();
  private target: unknown = null;

  copyFramebufferToTexture(texture: unknown): void {
    this.textures.set(texture, this.onCanvas);
  }

  setRenderTarget(target: unknown): void {
    this.target = target;
  }

  render({ material }: Drawn): void {
    if (this.target === null) this.onCanvas = this.textures.get(material.uniforms.picture!.value) ?? "nothing";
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
