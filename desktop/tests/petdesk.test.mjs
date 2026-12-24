import assert from "node:assert/strict";
import { test } from "node:test";
import { checkedChat } from "../src/checks.mjs";
import { EMPTY_CHAT, PetDesk } from "../src/petdesk.mjs";
import { madeUpChat } from "./helpers/petpage.mjs";

const WAIT_MS = 20;
const never = () => new Promise(() => undefined);
const refuses = (message) => async () => {
  throw new Error(message);
};

function rig({ full = {}, pet = {}, openPet } = {}) {
  const events = [];
  const problems = [];
  const state = { isWanted: true, isQuitting: false, pets: 0 };
  const place = (name, chat, changes) => ({
    handOver: async () => {
      events.push(`${name} gives`);
      return chat;
    },
    receive: async (given) => void events.push([`${name} gets`, given]),
    discard: async () => void events.push(`${name} discarded`),
    recall: refuses("no chat here"),
    given: () => null,
    ...changes,
  });
  const petPlace = place("pet", madeUpChat({ model: "from-pet" }), { follow: async () => null, destroy: () => void events.push("pet closed"), ...pet });
  const desk = new PetDesk({
    full: place("full", madeUpChat(), { carryOn: () => void events.push("full carries on"), ...full }),
    openPet: openPet ?? (async () => petPlace),
    isWanted: () => state.isWanted,
    isQuitting: () => state.isQuitting,
    setWanted: (isWanted) => (state.isWanted = isWanted),
    tellProblem: (message) => problems.push(message),
    waitMs: WAIT_MS,
  });
  const names = () => events.map((event) => (Array.isArray(event) ? event[0] : event));
  const lastGiven = () => events.filter(Array.isArray).at(-1)[1];
  const listeners = () => ["full", "pet"].filter((name) => desk.mayListen(name));
  return { desk, state, problems, names, lastGiven, listeners, petPlace };
}

test("opening moves the chat to the pet and closing brings it back", async () => {
  const { desk, state, problems, names, lastGiven, listeners } = rig();
  assert.deepEqual([listeners(), desk.isHere("full")], [["full"], true]);
  await desk.refresh();
  assert.deepEqual([listeners(), desk.isHere("full")], [["pet"], false]);
  assert.deepEqual(lastGiven(), madeUpChat());
  state.isWanted = false;
  await desk.refresh();
  assert.deepEqual(names(), ["full gives", "pet gets", "pet gives", "full gets", "pet closed"]);
  assert.deepEqual([listeners(), desk.isHere("full"), problems], [["full"], true, []]);
});

test("nobody may listen while the chat is on its way", async () => {
  const seen = [];
  const { desk, listeners } = rig({
    full: { handOver: async () => (seen.push(listeners()), madeUpChat()) },
    pet: { receive: async () => void seen.push(listeners()) },
  });
  await desk.refresh();
  assert.deepEqual(seen, [[], ["pet"]]);
});

test("a pet without a microphone is closed and the chat is put back whole", async () => {
  const { desk, state, problems, names, lastGiven, listeners } = rig({ pet: { receive: refuses("no microphone") } });
  await desk.refresh();
  assert.deepEqual(names(), ["full gives", "pet discarded", "full gets", "pet closed"]);
  assert.deepEqual(lastGiven(), madeUpChat());
  assert.deepEqual([listeners(), state.isWanted, desk.isHere("full")], [["full"], false, true]);
  assert.match(problems[0], /stayed in the full window.*no microphone/);
});

test("a pet that cannot open leaves the chat untouched", async () => {
  const { desk, state, problems, names, listeners } = rig({ openPet: refuses("Too late.") });
  await desk.refresh();
  assert.deepEqual([names(), listeners(), state.isWanted], [[], ["full"], false]);
  assert.match(problems[0], /could not open. Too late/);
});

test("a full window that never answers keeps its chat and carries on", async () => {
  const { desk, state, names, listeners } = rig({ full: { handOver: never } });
  await desk.refresh();
  assert.deepEqual(names(), ["pet closed", "full carries on"]);
  assert.deepEqual([listeners(), state.isWanted, desk.isHere("full")], [["full"], false, true]);
});

test("a full window that cannot take the chat back leaves the pet open with it", async () => {
  let isBroken = false;
  const { desk, state, problems, listeners } = rig({ full: { receive: async () => (isBroken ? refuses("still loading")() : undefined) } });
  await desk.refresh();
  isBroken = true;
  state.isWanted = false;
  await desk.refresh();
  assert.deepEqual([listeners(), state.isWanted, desk.isHere("pet")], [["pet"], true, true]);
  assert.match(problems[0], /stayed with the pet.*still loading/);
});

test("a pet that hangs or dies gives back the chat it was given, without listening", async () => {
  for (const lose of [
    async ({ desk, state, petPlace }) => {
      petPlace.handOver = never;
      state.isWanted = false;
      await desk.refresh();
    },
    ({ desk, petPlace }) => desk.petIsGone(petPlace),
    async ({ desk, petPlace }) => {
      petPlace.follow = refuses("stuck");
      await desk.refresh();
    },
  ]) {
    const all = rig();
    await all.desk.refresh();
    await lose(all);
    assert.deepEqual(all.lastGiven(), madeUpChat({ listens: false }));
    assert.deepEqual([all.listeners(), all.desk.isHere("full"), all.names().at(-1), all.state.isWanted], [["full"], true, "full gets", false]);
    assert.equal(all.problems.length, 1);
  }
});

test("a resting pet's newest words survive its loss", async () => {
  const resting = madeUpChat({ model: "newest" });
  const { desk, petPlace, lastGiven } = rig({ pet: { follow: async () => resting } });
  await desk.refresh();
  await desk.petIsGone(petPlace);
  assert.deepEqual(lastGiven(), { ...resting, listens: false });
});

test("a stranded chat is offered again when the full window comes back", async () => {
  let isBroken = true;
  const { desk, petPlace, lastGiven, problems } = rig({ full: { receive: async (chat) => (isBroken ? refuses("gone")() : void given.push(chat)) } });
  const given = [];
  await desk.refresh();
  await desk.petIsGone(petPlace);
  assert.equal(desk.isHere("full"), false);
  assert.match(problems.at(-1), /gone/);
  isBroken = false;
  await desk.refresh();
  assert.equal(desk.isHere("full"), true);
  assert.deepEqual(given, [madeUpChat({ listens: false })]);
  assert.deepEqual(lastGiven(), madeUpChat());
});

test("nothing moves while the app quits, and an old pet's end changes nothing", async () => {
  const { desk, state, names, listeners } = rig();
  await desk.refresh();
  await desk.petIsGone({});
  state.isQuitting = true;
  state.isWanted = false;
  await desk.refresh();
  assert.deepEqual([names(), listeners()], [["full gives", "pet gets"], ["pet"]]);
});

const settled = () => new Promise((resolve) => setTimeout(resolve, WAIT_MS / 2));

test("an answer that comes after the full window carried on changes nothing", async () => {
  const late = Promise.withResolvers();
  const { desk, names, listeners } = rig({ full: { handOver: () => late.promise } });
  await desk.refresh();
  late.resolve(madeUpChat({ model: "late" }));
  await settled();
  assert.deepEqual([names(), listeners(), desk.isHere("full")], [["pet closed", "full carries on"], ["full"], true]);
});

test("a slow full window is asked again before the pet is closed", async () => {
  let asked = 0;
  const { desk, state, problems, listeners, lastGiven } = rig({ full: { handOver: () => ((asked += 1) === 1 ? never() : Promise.resolve(madeUpChat({ model: "second" }))) } });
  await desk.refresh();
  assert.deepEqual([asked, listeners(), state.isWanted, desk.isHere("pet"), problems], [2, ["pet"], true, true, []]);
  assert.equal(lastGiven().model, "second");
});

test("a slow pet is asked again before it is closed, so its last words are kept", async () => {
  let asked = 0;
  const { desk, state, problems, lastGiven } = rig({ pet: { handOver: () => ((asked += 1) === 1 ? never() : Promise.resolve(madeUpChat({ model: "last words" }))) } });
  await desk.refresh();
  state.isWanted = false;
  await desk.refresh();
  assert.deepEqual([asked, desk.isHere("full"), problems], [2, true, []]);
  assert.equal(lastGiven().model, "last words");
});

test("a chat that a window gave before its page ended too slowly is put back, not left behind", async () => {
  const newest = madeUpChat({ model: "newest" });
  const slowFull = rig({ full: { handOver: never, given: () => newest } });
  await slowFull.desk.refresh();
  assert.deepEqual([slowFull.names(), slowFull.desk.isHere("full")], [["pet closed", "full gets"], true]);
  assert.deepEqual(slowFull.lastGiven(), { ...newest, listens: false });
  const slowPet = rig({ pet: { handOver: never, given: () => newest } });
  await slowPet.desk.refresh();
  slowPet.state.isWanted = false;
  await slowPet.desk.refresh();
  assert.deepEqual(slowPet.lastGiven(), { ...newest, listens: false });
  assert.doesNotMatch(slowPet.problems[0], /without its last words/);
});

test("a pet that starts too late does not take the chat over again", async () => {
  const late = Promise.withResolvers();
  const { desk, listeners } = rig({ pet: { receive: () => late.promise } });
  await desk.refresh();
  late.resolve();
  await settled();
  assert.deepEqual([desk.isHere("full"), desk.isHere("pet"), listeners()], [true, false, ["full"]]);
});

test("a full window that takes a stranded chat late has it, and is not given it twice", async () => {
  const late = Promise.withResolvers();
  let given = 0;
  const { desk, petPlace } = rig({ full: { receive: () => ((given += 1), late.promise) } });
  await desk.refresh();
  await desk.petIsGone(petPlace);
  assert.equal(desk.isHere("full"), false);
  const again = desk.refresh();
  late.resolve();
  await again;
  await desk.refresh();
  assert.deepEqual([given, desk.isHere("full")], [1, true]);
});

test("opening the pet again hands it the stranded chat, not an empty one", async () => {
  let isBroken = true;
  const kept = [];
  const { desk, state, petPlace, lastGiven } = rig({
    full: {
      receive: async (chat) => {
        if (isBroken) throw new Error("gone");
        kept.push(chat);
      },
      handOver: async () => kept.pop() ?? madeUpChat({ messages: [], model: "first" }),
    },
  });
  await desk.refresh();
  await desk.petIsGone(petPlace);
  state.isWanted = true;
  await desk.refresh();
  assert.deepEqual([desk.isHere("full"), desk.isHere("pet")], [false, false]);
  isBroken = false;
  await desk.refresh();
  assert.equal(desk.isHere("pet"), true);
  assert.deepEqual(lastGiven(), madeUpChat({ messages: [], model: "first", listens: false }));
});

test("a pet lost while the app quits is left alone", async () => {
  const { desk, state, petPlace, names, problems } = rig();
  await desk.refresh();
  state.isQuitting = true;
  await desk.petIsGone(petPlace);
  assert.deepEqual([names(), state.isWanted, problems], [["full gives", "pet gets"], true, []]);
});

test("words said to a window that then failed are not lost, wherever the chat ends up", async () => {
  const latest = madeUpChat({ model: "latest", listens: false });
  const broken = { receive: refuses("no microphone"), recall: async () => latest };
  const back = rig({ pet: broken });
  await back.desk.refresh();
  assert.deepEqual(back.lastGiven(), { ...latest, listens: true });
  const stranded = rig({ pet: { ...broken, discard: refuses("stuck") } });
  await stranded.desk.refresh();
  assert.deepEqual(stranded.lastGiven(), latest);
  const closing = rig({ pet: { given: () => madeUpChat({ model: "older" }) }, full: { receive: async () => undefined } });
  await closing.desk.refresh();
  let isBroken = true;
  const taken = [];
  Object.assign(closing.desk.full, {
    receive: async (chat) => {
      if (isBroken) throw new Error("slow");
      taken.push(chat);
    },
    recall: async () => latest,
    discard: async () => {
      isBroken = false;
      throw new Error("stuck");
    },
  });
  closing.state.isWanted = false;
  await closing.desk.refresh();
  assert.deepEqual(taken, [latest]);
});

test("a window asked what was said may not listen, and its answer counts only in time", async () => {
  const late = Promise.withResolvers();
  const seen = [];
  const { desk, state, listeners, petPlace, lastGiven } = rig({ pet: { receive: refuses("no microphone"), recall: () => (seen.push(listeners()), late.promise) } });
  await desk.refresh();
  petPlace.receive = async () => undefined;
  state.isWanted = true;
  await desk.refresh();
  late.resolve(madeUpChat({ model: "too late" }));
  await settled();
  await desk.petIsGone(petPlace);
  assert.deepEqual([seen, lastGiven()], [[[]], madeUpChat({ listens: false })]);
});

test("a pet that failed may not listen while it is being closed", async () => {
  const seen = [];
  const { desk, listeners } = rig({ pet: { receive: refuses("no microphone"), discard: async () => void seen.push(listeners()) } });
  await desk.refresh();
  assert.deepEqual(seen, [[]]);
});

test("a draft that was not sent comes back to the full window after the pet is lost", async () => {
  const { desk, petPlace, lastGiven } = rig({ full: { handOver: async () => madeUpChat({ draft: "and then" }) } });
  await desk.refresh();
  await desk.petIsGone(petPlace);
  assert.equal(lastGiven().draft, "and then");
});

test("a draft that the pet sent does not come back, and the chat does", async () => {
  const { desk, petPlace, lastGiven } = rig({ full: { handOver: async () => madeUpChat({ draft: "and then", isDraftCut: true }) } });
  await desk.refresh();
  desk.draftIsSent();
  await desk.petIsGone(petPlace);
  assert.deepEqual(lastGiven(), madeUpChat({ listens: false }));
});

test("a draft sent while the pet still started does not come back when the start fails", async () => {
  const all = rig({
    full: { handOver: async () => madeUpChat({ draft: "and then" }) },
    pet: {
      receive: async () => {
        all.desk.draftIsSent();
        throw new Error("no microphone");
      },
    },
  });
  await all.desk.refresh();
  assert.deepEqual(all.lastGiven(), madeUpChat());
});

test("the chat before any chat is one the app takes, with nothing in it", () => {
  assert.deepEqual(checkedChat(EMPTY_CHAT), { messages: [], listens: false, isMuted: false, model: "", key: null, draft: "", isDraftCut: false });
  assert.doesNotThrow(() => rig().desk.draftIsSent());
});
