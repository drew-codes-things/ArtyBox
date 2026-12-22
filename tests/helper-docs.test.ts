import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { JOB_STATES, JOBS_TIMEOUT_MS, MAX_ID_LENGTH, MAX_JOBS, MAX_TITLE_LENGTH, parseJobs } from "../src/helper/feed";
import { MAX_RETRY_MS } from "../src/helper/watcher";

describe("docs/jobs.md", () => {
  const DOC = readFileSync(join(import.meta.dirname, "..", "docs", "jobs.md"), "utf8");
  const examples = [...DOC.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((match) => JSON.parse(match[1]) as { jobs: unknown[] });

  it("has only examples that the client reads exactly as written", () => {
    expect(examples.length).toBeGreaterThan(0);
    for (const example of examples) expect(parseJobs(example)).toEqual(example.jobs);
    expect(new Set(examples.flatMap((example) => example.jobs.map((job) => (job as { state: string }).state)))).toEqual(new Set(JOB_STATES));
  });

  it("states the numbers the code uses", () => {
    expect(DOC).toContain(`${JOBS_TIMEOUT_MS / 1000} seconds`);
    expect(DOC).toContain(`${MAX_RETRY_MS / 60000} minutes`);
    expect(DOC).toContain(`${MAX_ID_LENGTH} characters`);
    expect(DOC).toContain(`${MAX_TITLE_LENGTH} characters`);
    expect(DOC).toContain(`first ${MAX_JOBS} valid jobs`);
    expect(DOC).toContain(`GET /v1/artybox/jobs`);
  });
});
