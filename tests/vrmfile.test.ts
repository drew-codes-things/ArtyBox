import { describe, expect, it } from "vitest";
import { MAX_VRM_BYTES, vrmFileProblem } from "../src/vrmfile";

describe("vrmFileProblem", () => {
  it("accepts a normal .vrm file in any case", () => {
    expect(vrmFileProblem({ name: "arty.vrm", size: 5_000_000 })).toBeNull();
    expect(vrmFileProblem({ name: "ARTY.VRM", size: 1 })).toBeNull();
  });

  it("rejects other extensions", () => {
    expect(vrmFileProblem({ name: "arty.glb", size: 10 })).toMatch(/not a \.vrm/);
    expect(vrmFileProblem({ name: "vrm", size: 10 })).not.toBeNull();
  });

  it("rejects a file over the size cap and accepts one exactly at it", () => {
    expect(vrmFileProblem({ name: "big.vrm", size: MAX_VRM_BYTES + 1 })).toMatch(/larger than 64 MB/);
    expect(vrmFileProblem({ name: "edge.vrm", size: MAX_VRM_BYTES })).toBeNull();
  });
});
