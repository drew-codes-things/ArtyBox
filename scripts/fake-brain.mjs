import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

export const DEFAULT_PORT = 8787;
export const CANNED_REPLY = "Hello, I'm Arty. I'm an AI assistant and this is a canned reply from the fake brain. How are you getting on today?";
export const TOOL_TRIGGER = /\b(check|weather|look up)\b/i;
export const FEELING_TRIGGER = /\b(feelings?|emotions?)\b/i;
export const EXPRESSIVE_REPLY = [
  "[[emotion:happy 0.8 4s]] [[gesture:nod]] It is good to see you. ",
  "[[emotion:worried 0.6]] The rain worried me a little. ",
  { cues: [{ type: "emotion", name: "laughing", strength: 0.9, seconds: 3 }] },
  "Then I saw a duck wearing a tiny hat! ",
  { cues: [{ type: "emotion", name: "curious" }, { type: "outfit", id: "evening" }] },
  "[[emotion:hapy]] Shall I dress up too?",
];
const TOOL_NAME = "web_search";
const TURN_STOP_PATH = /^\/v1\/chat\/turns\/([^/]+)\/stop$/;

export const MAX_BODY_BYTES = 1024 * 1024;
export const SPEECH_PATH = "/v1/speech";
export const JOBS_PATH = "/v1/artybox/jobs";
export const JOB_TRIGGER = /\bbackground job\b/i;
export const JOB_KEEP_MS = 30000;
export const MEMORY_PATH = "/v1/artybox/memory";
const FACT_PATH = /^\/v1\/artybox\/memory\/facts\/([A-Za-z0-9_-]+)$/;
const QUOTED_VERSION = /^"([A-Za-z0-9._-]{1,128})"$/;
const REFUSED_CHARACTERS = /[\p{Cs}\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/u;
const LINE_BREAKS = /\s*[\n\t]\s*/g;
const OWNER_APPS = ["iphone", "android", "desktop", "web"];
const UNSEEN_CHARACTERS = /[\s\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]+/gu;
export const MAX_FACT_LENGTH = 2000;
export const UNDO_KEEP_MS = 10 * 60 * 1000;
export const EXAMPLE_FACTS = [
  { id: "fact_1", entity: "Sam", text: "Prefers tea to coffee.", learned_at: "2026-12-03T18:20:00Z", source: "picked out of a chat" },
  { id: "fact_2", entity: "Sam", text: "Has a cat called Biscuit.", learned_at: "2026-11-21T09:05:00Z", source: "saved by Arty with its memory tools" },
  { id: "fact_3", entity: "Biscuit", text: "Is afraid of the vacuum cleaner." },
];
const TONE_RATE = 8000;
const TONE_HZ = 220;
const TONE_LEVEL = 0.3;
const WAV_HEADER_BYTES = 44;
const LOCAL_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;

const CORS_BASE = {
  "Access-Control-Allow-Headers": "authorization, content-type, accept, if-match, x-arty-via",
  "Access-Control-Allow-Methods": "POST, GET, PATCH, DELETE, OPTIONS",
  Vary: "Origin",
};

export function corsHeaders(origin) {
  return LOCAL_ORIGIN.test(origin ?? "") ? { ...CORS_BASE, "Access-Control-Allow-Origin": origin } : { ...CORS_BASE };
}

function chunk(delta, finish = null, extra = {}) {
  return `data: ${JSON.stringify({ id: "chatcmpl-fake", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`;
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let raw = "";
    request.on("data", (piece) => {
      raw += piece;
      if (raw.length > MAX_BODY_BYTES) {
        reject(new Error("request body too large"));
        request.destroy();
      }
    });
    request.on("end", () => resolve(raw));
    request.on("error", reject);
  });
}

function scriptedJob(id, asked, startedAt) {
  const steps = [{ state: "running", until: 1 }];
  const waitThenResume = (state) => {
    const from = steps.at(-1).until;
    steps.push({ state, until: from + 2 }, { state: "running", until: from + 3 });
  };
  if (/\bquestion\b/i.test(asked)) waitThenResume("question");
  if (/\bapprov/i.test(asked)) waitThenResume("approval");
  return { id, title: "Example background job", startedAt, steps, end: /\bfail/i.test(asked) ? "failed" : "done" };
}

export function listJobs(jobs, now, stepMs) {
  return jobs.flatMap(({ id, title, startedAt, steps, end }) => {
    const age = now - startedAt;
    const finishedAt = steps.at(-1).until * stepMs;
    if (age >= finishedAt + JOB_KEEP_MS) return [];
    return [{ id, title, state: steps.find((step) => age < step.until * stepMs)?.state ?? end }];
  });
}

export function toneWav(milliseconds) {
  const samples = Math.max(1, Math.round((TONE_RATE * milliseconds) / 1000));
  const wav = Buffer.alloc(WAV_HEADER_BYTES + samples * 2);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(TONE_RATE, 24);
  wav.writeUInt32LE(TONE_RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index += 1) {
    wav.writeInt16LE(Math.round(Math.sin((2 * Math.PI * TONE_HZ * index) / TONE_RATE) * TONE_LEVEL * 32767), WAV_HEADER_BYTES + index * 2);
  }
  return wav;
}

function pieces(text) {
  return text.match(/\S+\s*/g) ?? [];
}

function replyParts(reply) {
  return [reply].flat().flatMap((part) => (typeof part === "string" ? pieces(part) : [part]));
}

function cueChunk(cues) {
  return `data: ${JSON.stringify({ id: "chatcmpl-fake", object: "chat.completion.chunk", choices: [], arty: { cues } })}\n\n`;
}

function pause(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function answerSpeech(request, response, cors, speakMsPerChar, speeches) {
  let text = "";
  try {
    text = String(JSON.parse(await readBody(request)).text ?? "");
  } catch {
    response.writeHead(400, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "bad json" } }));
    return;
  }
  speeches.push(text);
  response.writeHead(200, { ...cors, "Content-Type": "audio/wav", "Cache-Control": "private, no-store" });
  response.end(toneWav(text.length * speakMsPerChar));
}

async function answerStop(request, response, cors, turnId, { apiKey, stops }) {
  if (apiKey && request.headers.authorization !== `Bearer ${apiKey}`) {
    response.writeHead(401, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "bad key" } }));
    return;
  }
  let heard;
  try {
    heard = JSON.parse(await readBody(request)).heard;
  } catch {
    response.writeHead(400, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "bad json" } }));
    return;
  }
  stops.push({ turnId, heard });
  response.writeHead(200, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify({ stopped: true }));
}

function sendJson(response, cors, status, body) {
  response.writeHead(status, { ...cors, "Content-Type": "application/json", "Cache-Control": "private, no-store" }).end(JSON.stringify(body));
}

function memoryError(status, message) {
  return [status, { error: { message } }];
}

function textProblem(text) {
  if (typeof text !== "string" || !text.replace(UNSEEN_CHARACTERS, "")) return "text is missing";
  if ([...text].length > MAX_FACT_LENGTH) return "text is too long";
  return REFUSED_CHARACTERS.test(text) ? "text holds a character that is not allowed" : null;
}

export function createFakeMemory(facts, session, now = Date.now) {
  let versions = 0;
  let undos = 0;
  let undoable = null;
  const nextVersion = () => `v${(versions += 1)}`;
  const kept = facts.map((fact) => ({ ...fact, version: fact.version ?? nextVersion() }));
  const indexOf = (id) => kept.findIndex((fact) => fact.id === id);
  const undoFor = (before, at, versionAfter) => {
    undoable = { undo: `undo_${(undos += 1)}`, before, at, versionAfter, until: now() + UNDO_KEEP_MS };
    return [200, { undo: undoable.undo }];
  };

  function answerUndo(undo) {
    if (!undoable || undoable.undo !== undo || now() > undoable.until) return memoryError(404, "that can no longer be undone");
    const { before, at, versionAfter } = undoable;
    const index = indexOf(before.id);
    undoable = null;
    if (kept[index]?.version !== versionAfter) return memoryError(409, "the fact changed meanwhile");
    kept.splice(index < 0 ? at : index, index < 0 ? 0 : 1, { ...before, version: nextVersion() });
    return [200, {}];
  }

  function answerChange(method, path, body, match) {
    if (method === "POST" && path === `${MEMORY_PATH}/undo`) return answerUndo(body?.undo);
    const index = indexOf(FACT_PATH.exec(path)?.[1]);
    if (index < 0) return memoryError(404, "not found");
    if (method !== "DELETE" && method !== "PATCH") return memoryError(405, "not offered");
    const version = QUOTED_VERSION.exec(match ?? "")?.[1];
    if (!version) return memoryError(428, "the version is missing");
    const before = { ...kept[index] };
    if (version !== before.version) return memoryError(412, "the fact changed meanwhile");
    if (method === "DELETE") {
      kept.splice(index, 1);
      return undoFor(before, index, undefined);
    }
    const problem = textProblem(body?.text);
    if (problem) return memoryError(400, problem);
    const text = body.text.trim().replace(LINE_BREAKS, " ");
    if (text === before.text) return [200, {}];
    if (kept.some((fact) => fact.entity === before.entity && fact.text === text)) return memoryError(409, "that is already saved under this name");
    kept[index] = { ...before, text, version: nextVersion() };
    return undoFor(before, index, kept[index].version);
  }

  return {
    facts: () => kept.map((fact) => ({ ...fact })),
    answer(method, path, body, match, isOwners = session === "owner") {
      if (method === "GET" && path === MEMORY_PATH) return [200, isOwners ? { session: "owner", can: ["edit", "forget"] } : { session: "other", can: [] }];
      if (!isOwners) return memoryError(403, "not the owner's session");
      if (method === "GET" && path === `${MEMORY_PATH}/facts`) return [200, { facts: kept }];
      return answerChange(method, path, body, match);
    },
  };
}

async function answerMemory(request, response, cors, { apiKey, memory, session }) {
  if (apiKey && request.headers.authorization !== `Bearer ${apiKey}`) return sendJson(response, cors, 401, { error: { message: "bad key" } });
  let body = null;
  try {
    const raw = await readBody(request);
    body = raw ? JSON.parse(raw) : null;
  } catch {
    return sendJson(response, cors, 400, { error: { message: "bad json" } });
  }
  const isNamed = !apiKey || OWNER_APPS.includes(request.headers["x-arty-via"]);
  return sendJson(response, cors, ...memory.answer(request.method, request.url, body, request.headers["if-match"], session === "owner" && isNamed));
}

export function createFakeBrain({
  apiKey = process.env.FAKE_BRAIN_KEY ?? "",
  delayMs = Number(process.env.FAKE_BRAIN_DELAY_MS ?? 60),
  reply = CANNED_REPLY,
  speakMsPerChar = Number(process.env.FAKE_BRAIN_SPEAK_MS_PER_CHAR ?? 0),
  toolHoldMs = 0,
  jobStepMs = Number(process.env.FAKE_BRAIN_JOB_STEP_MS ?? 5000),
  hasMemory = process.env.FAKE_BRAIN_MEMORY !== "0",
  facts = EXAMPLE_FACTS,
  session = process.env.FAKE_BRAIN_SESSION ?? "owner",
} = {}) {
  const requests = [];
  const speeches = [];
  const stops = [];
  const jobs = [];
  const memory = createFakeMemory(facts, session);
  const stats = { aborted: 0 };
  const server = createServer(async (request, response) => {
    const cors = corsHeaders(request.headers.origin);
    if (request.method === "OPTIONS") {
      response.writeHead(204, cors).end();
      return;
    }
    if (request.method === "GET" && request.url === "/v1/models") {
      response.writeHead(200, { ...cors, "Content-Type": "application/json" });
      response.end(JSON.stringify({ auto: { id: "auto", name: "Arty Auto" }, data: [{ id: "arty", name: "Arty" }] }));
      return;
    }
    if (request.method === "GET" && request.url === JOBS_PATH) {
      if (apiKey && request.headers.authorization !== `Bearer ${apiKey}`) {
        response.writeHead(401, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "bad key" } }));
        return;
      }
      response.writeHead(200, { ...cors, "Content-Type": "application/json", "Cache-Control": "private, no-store" });
      response.end(JSON.stringify({ jobs: listJobs(jobs, Date.now(), jobStepMs) }));
      return;
    }
    if (hasMemory && (request.url === MEMORY_PATH || request.url?.startsWith(`${MEMORY_PATH}/`))) {
      await answerMemory(request, response, cors, { apiKey, memory, session });
      return;
    }
    const speaks = speakMsPerChar > 0 && request.method === "POST" && request.url === SPEECH_PATH;
    if (speaks && apiKey && request.headers.authorization !== `Bearer ${apiKey}`) {
      response.writeHead(401, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "bad key" } }));
      return;
    }
    if (speaks) {
      await answerSpeech(request, response, cors, speakMsPerChar, speeches);
      return;
    }
    const stopped = request.method === "POST" ? TURN_STOP_PATH.exec(request.url ?? "") : null;
    if (stopped) {
      await answerStop(request, response, cors, decodeURIComponent(stopped[1]), { apiKey, stops });
      return;
    }
    if (request.method !== "POST" || request.url !== "/v1/chat/completions") {
      response.writeHead(404, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "not found" } }));
      return;
    }
    if (apiKey && request.headers.authorization !== `Bearer ${apiKey}`) {
      response.writeHead(401, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "bad key" } }));
      return;
    }
    let body;
    try {
      body = JSON.parse(await readBody(request));
    } catch {
      response.writeHead(400, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "bad json" } }));
      return;
    }
    requests.push(body);
    let hungUp = false;
    response.on("close", () => {
      hungUp = true;
      if (!response.writableFinished) stats.aborted += 1;
    });
    response.writeHead(200, { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    response.write(": working\n\n");
    const lastUser = [...(body.messages ?? [])].reverse().find((message) => message.role === "user");
    const asked = String(lastUser?.content ?? "");
    if (JOB_TRIGGER.test(asked)) jobs.push(scriptedJob(`job_${jobs.length + 1}`, asked, Date.now()));
    const usesTool = TOOL_TRIGGER.test(asked);
    if (usesTool) {
      await pause(Math.max(delayMs * 3, toolHoldMs));
      if (hungUp) return;
      response.write(chunk({ tool_calls: [{ index: 0, id: "call_fake", type: "function", function: { name: TOOL_NAME, arguments: "{}" } }] }));
      await pause(toolHoldMs);
    }
    let first = true;
    const isAboutFeelings = FEELING_TRIGGER.test(String(lastUser?.content ?? ""));
    for (const piece of replyParts(isAboutFeelings ? EXPRESSIVE_REPLY : reply)) {
      await pause(delayMs);
      if (hungUp) return;
      if (typeof piece !== "string") {
        response.write(cueChunk(piece.cues));
        continue;
      }
      response.write(chunk(first ? { role: "assistant", content: piece } : { content: piece }));
      first = false;
    }
    response.write(chunk({}, "stop", { arty: { steps: usesTool ? 1 : 0 } }));
    response.write("data: [DONE]\n\n");
    response.end();
  });
  return { server, requests, stats, speeches, stops, jobs, memory };
}

const invokedDirectly = process.argv[1] === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  const port = Number(process.env.PORT ?? DEFAULT_PORT);
  const { server } = createFakeBrain();
  server.listen(port, "127.0.0.1", () => {
    console.log(`fake brain listening on http://127.0.0.1:${port}`);
  });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => process.exit(0)));
}
