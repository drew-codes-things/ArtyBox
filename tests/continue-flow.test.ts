import { describe, expect, it } from "vitest";
import { considerOffer, type Choice, type Question } from "../src/continue/flow";
import { MAX_TRUSTED_ORIGINS, TRUSTED_KEY, forgetOrigin, trustOrigin, trustedOrigins } from "../src/continue/trusted";

const ORIGIN = "http://chat.test";
const DATA = { type: "artybox.continue.offer", version: 1, title: "Trip", messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }] };

function memory(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) };
}

function room({ answers = [] as Choice[], open = [false], store = memory(), data = DATA as Record<string, unknown>, present = true, origin = ORIGIN } = {}) {
  const questions: Question[] = [];
  const replies: string[] = [];
  const taken: unknown[] = [];
  const notices: string[] = [];
  let reads = 0;
  const run = () =>
    considerOffer(
      { origin, data, reply: (answer) => void replies.push(answer) },
      {
        store,
        isPresent: () => present,
        isOpen: () => open[Math.min(reads++, open.length - 1)],
        ask: async (question) => {
          questions.push(question);
          return answers.shift() ?? "no";
        },
        take: (messages) => void taken.push(messages),
        notify: (notice) => void notices.push(notice),
      },
    );
  return { run, questions, replies, taken, notices, store };
}

describe("accepting a conversation", () => {
  it("asks the first time, naming the address, title and count", async () => {
    const box = room({ answers: ["once"] });
    await box.run();
    expect(box.questions).toEqual([{ origin: ORIGIN, title: "Trip", count: 2, omitted: 0, replaces: false, canTrust: true }]);
    expect(box.replies).toEqual(["taken"]);
    expect(box.taken).toEqual([DATA.messages.map((message) => ({ ...message, passedOn: true }))]);
    expect(trustedOrigins(box.store)).toEqual([]);
  });

  it("takes nothing on Not now", async () => {
    const box = room({ answers: ["no"] });
    await box.run();
    expect(box.replies).toEqual(["refused"]);
    expect(box.taken).toEqual([]);
  });

  it("does not ask again after Always", async () => {
    const store = memory();
    await room({ answers: ["always"], store }).run();
    expect(trustedOrigins(store)).toEqual([ORIGIN]);
    const next = room({ store });
    await next.run();
    expect(next.questions).toEqual([]);
    expect(next.replies).toEqual(["taken"]);
  });

  it.each([
    ["the same host on https", "https://chat.test"],
    ["the same host on another port", "http://chat.test:8080"],
    ["a longer name that starts the same", "http://chat.test.evil.example"],
    ["a longer port that starts the same", "http://chat.test:80801", "http://chat.test:8080"],
    ["the bare host when only a port is trusted", "http://chat.test", "http://chat.test:8080"],
    ["a name below the trusted one", "http://sub.chat.test"],
    ["the trusted one at the end of another name", "http://evilchat.test"],
  ])("asks for %s, however alike it looks to a trusted address", async (_name, origin, trusted = ORIGIN) => {
    const store = memory();
    trustOrigin(store, trusted);
    const box = room({ answers: ["no"], store, origin });
    await box.run();
    expect(box.questions).toMatchObject([{ origin, canTrust: true }]);
    expect(box.taken).toEqual([]);
  });

  it("forgets only the exact address", () => {
    const store = memory();
    for (const origin of [ORIGIN, "https://chat.test", "http://chat.test:8080"]) trustOrigin(store, origin);
    forgetOrigin(store, ORIGIN);
    expect(trustedOrigins(store)).toEqual(["https://chat.test", "http://chat.test:8080"]);
  });

  it("asks before replacing an open conversation, even from a trusted address", async () => {
    const store = memory();
    trustOrigin(store, ORIGIN);
    const box = room({ answers: ["no"], open: [true], store });
    await box.run();
    expect(box.questions).toEqual([{ origin: ORIGIN, title: "Trip", count: 2, omitted: 0, replaces: true, canTrust: false }]);
    expect(box.taken).toEqual([]);
  });

  it("asks again when a conversation started while the question was on screen", async () => {
    const box = room({ answers: ["once", "no"], open: [false, true] });
    await box.run();
    expect(box.questions.map((question) => question.replaces)).toEqual([false, true]);
    expect(box.replies).toEqual(["refused"]);
    expect(box.taken).toEqual([]);
  });

  it("refuses without asking once the person has left, even from a trusted address", async () => {
    const store = memory();
    trustOrigin(store, ORIGIN);
    const box = room({ present: false, store });
    await box.run();
    expect(box.questions).toEqual([]);
    expect(box.replies).toEqual(["refused"]);
    expect(box.taken).toEqual([]);
  });

  it("says why an offer is refused without asking", async () => {
    const box = room({ data: { ...DATA, version: 9 } });
    await box.run();
    expect(box.questions).toEqual([]);
    expect(box.replies).toEqual(["refused"]);
    expect(box.notices[0]).toContain(ORIGIN);
    expect(box.notices[0]).toMatch(/newer version/);
  });

  it("says so when older messages are left out", async () => {
    const messages = Array.from({ length: 70 }, (_, index) => ({ role: "user", content: `m${index}` }));
    const box = room({ answers: ["once"], data: { ...DATA, messages } });
    await box.run();
    expect(box.questions[0]).toMatchObject({ count: 59, omitted: 11 });
    expect(box.notices.at(-1)).toMatch(/11 older messages were left out/);
  });
});

describe("the trusted addresses", () => {
  it("adds, lists and takes back exact origins", () => {
    const store = memory();
    trustOrigin(store, ORIGIN);
    trustOrigin(store, ORIGIN);
    trustOrigin(store, "https://chat.test");
    expect(trustedOrigins(store)).toEqual([ORIGIN, "https://chat.test"]);
    forgetOrigin(store, ORIGIN);
    expect(trustedOrigins(store)).toEqual(["https://chat.test"]);
    forgetOrigin(store, "https://chat.test");
    expect(store.getItem(TRUSTED_KEY)).toBeNull();
  });

  it("keeps only the newest ones and survives a damaged entry", () => {
    const store = memory();
    for (let index = 0; index < MAX_TRUSTED_ORIGINS + 3; index += 1) trustOrigin(store, `http://site${index}.test`);
    expect(trustedOrigins(store)).toHaveLength(MAX_TRUSTED_ORIGINS);
    expect(trustedOrigins(store)).not.toContain("http://site0.test");
    for (const damaged of ["nonsense", "{}", '[1,null,"not an origin","http://chat.test/path"]']) {
      expect(trustedOrigins(memory({ [TRUSTED_KEY]: damaged }))).toEqual([]);
    }
  });
});
