import assert from "node:assert/strict";
import { test } from "node:test";
import { PetDesk } from "../src/petdesk.mjs";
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
