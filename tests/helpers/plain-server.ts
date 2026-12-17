import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface PlainServerOptions {
  models?: string[] | null;
  apiKey?: string;
  reply?: string;
  spaFallback?: boolean;
  modelsDelayMs?: number;
}

export interface PlainServer {
  server: Server;
  url: string;
  requests: { path: string; body: unknown }[];
  paths: string[];
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let raw = "";
    request.on("data", (piece) => (raw += piece));
    request.on("end", () => resolve(raw));
    request.on("error", reject);
  });
}

function sse(delta: object, finish: string | null = null): string {
  return `data: ${JSON.stringify({ id: "chatcmpl-plain", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
}

export async function startPlainServer({ models = ["plain-7b", "plain-13b"], apiKey = "", reply = "Hello from a plain server", spaFallback = false, modelsDelayMs = 0 }: PlainServerOptions = {}): Promise<PlainServer> {
  const requests: PlainServer["requests"] = [];
  const paths: string[] = [];
  const server = createServer(async (request, response) => {
    const path = request.url ?? "";
    paths.push(`${request.method} ${path}`);
    if (apiKey && request.headers.authorization !== `Bearer ${apiKey}`) {
      response.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "bad key" } }));
      return;
    }
    if (request.method === "GET" && path === "/v1/models" && models !== null) {
      if (modelsDelayMs > 0) await new Promise((done) => setTimeout(done, modelsDelayMs));
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ object: "list", data: models.map((id) => ({ id, object: "model" })) }));
      return;
    }
    if (request.method === "POST" && path === "/v1/chat/completions") {
      const body = JSON.parse(await readBody(request)) as unknown;
      requests.push({ path, body });
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.write(sse({ role: "assistant", content: "" }));
      for (const piece of reply.match(/\S+\s*/g) ?? []) response.write(sse({ content: piece }));
      response.write(sse({}, "stop"));
      response.write("data: [DONE]\n\n");
      response.end();
      return;
    }
    if (spaFallback) {
      response.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><title>app</title>");
      return;
    }
    response.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "not found" } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, paths };
}

export function stopServer(running: PlainServer): Promise<void> {
  return new Promise((resolve) => running.server.close(() => resolve()));
}
