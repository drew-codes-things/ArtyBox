import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

export const DEFAULT_PORT = 8787;
export const CANNED_REPLY = "Hello, I'm Arty. I'm an AI assistant and this is a canned reply from the fake brain. How are you getting on today?";
export const TOOL_TRIGGER = /\b(check|weather|look up)\b/i;
const TOOL_NAME = "web_search";

export const MAX_BODY_BYTES = 1024 * 1024;
const LOCAL_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;

const CORS_BASE = {
  "Access-Control-Allow-Headers": "authorization, content-type, accept",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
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

function pieces(text) {
  return text.match(/\S+\s*/g) ?? [];
}

function pause(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function createFakeBrain({ apiKey = process.env.FAKE_BRAIN_KEY ?? "", delayMs = Number(process.env.FAKE_BRAIN_DELAY_MS ?? 60), reply = CANNED_REPLY } = {}) {
  const requests = [];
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
    const usesTool = TOOL_TRIGGER.test(String(lastUser?.content ?? ""));
    if (usesTool) {
      await pause(delayMs * 3);
      if (hungUp) return;
      response.write(chunk({ tool_calls: [{ index: 0, id: "call_fake", type: "function", function: { name: TOOL_NAME, arguments: "{}" } }] }));
    }
    let first = true;
    for (const piece of pieces(reply)) {
      await pause(delayMs);
      if (hungUp) return;
      response.write(chunk(first ? { role: "assistant", content: piece } : { content: piece }));
      first = false;
    }
    response.write(chunk({}, "stop", { arty: { steps: usesTool ? 1 : 0 } }));
    response.write("data: [DONE]\n\n");
    response.end();
  });
  return { server, requests, stats };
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
