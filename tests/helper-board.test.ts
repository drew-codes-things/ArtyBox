import { describe, expect, it } from "vitest";
import { JobBoard, LINGER_MS, PHRASES, REMEMBERED_JOBS } from "../src/helper/board";
import type { Job, JobState } from "../src/helper/feed";
import { FACES } from "../src/helper/figure";
import { FULL_HELPER_PX, HELPER_GAP_PX, placeHelper, SMALL_HELPER_PX } from "../src/helper/layout";

const job = (id: string, state: JobState, title = `Job ${id}`): Job => ({ id, title, state });

describe("job board", () => {
  it("shows nothing when nothing runs", () => {
    const board = new JobBoard();
    board.update([], 0);
    expect(board.view(0)).toBeNull();
  });

  it("follows one job through thinking, asking, carrying on and a result", () => {
    const board = new JobBoard();
    const seen = (state: JobState, at: number) => {
      board.update([job("a", state, "Sort photos")], at);
      return board.view(at)!;
    };
    expect(seen("running", 0)).toEqual({ mood: "thinking", bubbles: ["Sort photos", PHRASES.running], waiting: 0, jobs: [`Sort photos: ${PHRASES.running}`] });
    expect(seen("question", 1).mood).toBe("surprised");
    expect(seen("running", 2).bubbles[1]).toBe(PHRASES.resumed);
    expect(seen("running", 3).bubbles[1]).toBe(PHRASES.resumed);
    expect(seen("approval", 4).bubbles[1]).toBe(PHRASES.approval);
    expect(seen("done", 5).mood).toBe("happy");
  });

  it("points a question or approval to where it can be answered", () => {
    expect(PHRASES.question).toMatch(/where you started this job/);
    expect(PHRASES.approval).toMatch(/where you started this job/);
  });

  it("lets a result linger and then hides, even while the server still lists it", () => {
    const board = new JobBoard();
    board.update([job("a", "running")], 0);
    board.update([job("a", "failed")], 1000);
    expect(board.view(1000)!.mood).toBe("worried");
    expect(board.nextExpiry(1000)).toBe(1000 + LINGER_MS);
    board.update([job("a", "failed")], 1000 + LINGER_MS);
    expect(board.view(1000 + LINGER_MS)).toBeNull();
    expect(board.nextExpiry(1000 + LINGER_MS)).toBeNull();
  });

  it("keeps a result for its time when the server drops it early, and drops a vanished job without claiming success", () => {
    const board = new JobBoard();
    board.update([job("a", "running"), job("b", "running")], 0);
    board.update([job("a", "done")], 10);
    board.update([], 20);
    expect(board.view(20)!.bubbles).toEqual(["Job a", PHRASES.done]);
    expect(board.view(10 + LINGER_MS)).toBeNull();
  });

  it("ignores jobs that had finished before it first asked, but not later quick ones", () => {
    const board = new JobBoard();
    board.update([job("old", "done")], 0);
    expect(board.view(0)).toBeNull();
    board.update([job("old", "done"), job("quick", "done")], 10);
    expect(board.view(10)!.bubbles[0]).toBe("Job quick");
    board.clear();
    board.update([job("quick", "done")], 20);
    expect(board.view(20)).toBeNull();
  });

  it("sums up many jobs and puts the most urgent one below", () => {
    const board = new JobBoard();
    const jobs = Array.from({ length: 40 }, (_, index) => job(`r${index}`, "running"));
    board.update([...jobs, job("f", "running"), job("q", "question", "Pick one"), job("p", "approval", "Send it")], 0);
    board.update([...jobs, job("f", "failed"), job("q", "question", "Pick one"), job("p", "approval", "Send it")], 1);
    const view = board.view(1)!;
    expect(view.bubbles).toEqual(["43 jobs: 2 waiting for you, 1 with a problem, 40 running", `Send it: ${PHRASES.approval}`]);
    expect(view.mood).toBe("surprised");
    expect(view.waiting).toBe(2);
    expect(view.jobs).toHaveLength(43);
    expect(view.jobs[0]).toBe(`Send it: ${PHRASES.approval}`);
  });
});

describe("job announcements", () => {
  it("speaks only a new approval and a finish, never a changed title", () => {
    const board = new JobBoard();
    expect(board.update([job("a", "running", "Step 1")], 0)).toBe("");
    expect(board.update([job("a", "running", "Step 2")], 1)).toBe("");
    expect(board.update([job("a", "question", "Step 2")], 2)).toBe("");
    expect(board.update([job("a", "approval", "Send it")], 3)).toBe(`Send it: ${PHRASES.approval}.`);
    expect(board.update([job("a", "approval", "Send it now")], 4)).toBe("");
    expect(board.update([job("a", "running")], 5)).toBe("");
    expect(board.update([job("a", "approval", "Again")], 6)).toBe(`Again: ${PHRASES.approval}.`);
    expect(board.update([job("a", "done", "Mail")], 7)).toBe(`Mail: ${PHRASES.done}.`);
    expect(board.update([job("a", "done", "Mail sent")], 8)).toBe("");
  });

  it("announces each finish once, even when the job leaves the list and comes back", () => {
    const board = new JobBoard();
    board.update([job("a", "running")], 0);
    expect(board.update([job("a", "done")], 1)).not.toBe("");
    board.update([], 2 + LINGER_MS);
    expect(board.update([job("a", "done")], 3 + LINGER_MS)).toBe("");
    expect(board.view(3 + LINGER_MS)).toBeNull();
  });

  it("does not repeat an approval or a finish after its entries are dropped", () => {
    const board = new JobBoard();
    board.update([job("a", "approval"), job("b", "failed")], 0);
    expect(board.update([job("a", "approval"), job("b", "failed")], 1)).toBe("");
    board.drop();
    expect(board.update([job("a", "approval"), job("b", "failed")], 2)).toBe("");
    expect(board.update([job("a", "done")], 3)).toBe(`Job a: ${PHRASES.done}.`);
  });

  it("keeps the memory of announced jobs bounded", () => {
    const board = new JobBoard();
    board.update([job("first", "running")], 0);
    board.update([job("first", "done")], 1);
    for (let index = 0; index < REMEMBERED_JOBS; index += 1) board.update([job(`n${index}`, "done")], 2 + index);
    const later = LINGER_MS + 2 * REMEMBERED_JOBS;
    board.update([], later);
    expect(board.update([job("first", "done")], later + 1)).toBe(`Job first: ${PHRASES.done}.`);
    expect(board.update([job(`n${REMEMBERED_JOBS - 1}`, "done")], later + 2)).toBe("");
  });
});

describe("helper figure and room", () => {
  it("has a different face for every mood", () => {
    expect(new Set(Object.values(FACES).map((face) => face.eyes + face.mouth)).size).toBe(4);
  });

  it("shrinks and then hides as the space between the bar and the controls closes", () => {
    const at = (room: number) => placeHelper(100, 100 + room + 2 * HELPER_GAP_PX);
    expect(at(FULL_HELPER_PX)).toEqual({ size: "full", room: FULL_HELPER_PX });
    expect(at(FULL_HELPER_PX - 1).size).toBe("small");
    expect(at(SMALL_HELPER_PX).size).toBe("small");
    expect(at(SMALL_HELPER_PX - 1).size).toBe("none");
    expect(placeHelper(300, 200)).toEqual({ size: "none", room: 0 });
  });

  it("never picks a size whose drawing is taller than the room", () => {
    const at = (room: number) => placeHelper(100, 100 + room + 2 * HELPER_GAP_PX, (size) => (size === "full" ? 260 : 150)).size;
    expect(at(260)).toBe("full");
    expect(at(259)).toBe("small");
    expect(at(149)).toBe("none");
  });
});
