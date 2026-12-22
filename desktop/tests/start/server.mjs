import { createServer } from "node:http";

export const REPLY = "A plain answer from the test server.";

function stream(response) {
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: REPLY }, finish_reason: null }] })}\n\n`);
  response.end("data: [DONE]\n\n");
}

export function startStrictServer(key) {
  const seen = [];
  const server = createServer((request, response) => {
    seen.push({ method: request.method, url: request.url, authorization: request.headers.authorization ?? null });
    if (request.headers.origin !== undefined) return response.writeHead(403).end();
    if (request.method === "OPTIONS") return response.writeHead(404).end();
    if (request.headers.authorization !== `Bearer ${key}`) return response.writeHead(401).end();
    if (request.url === "/v1/models") return response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data: [{ id: "plain-7b" }] }));
    if (request.url === "/v1/chat/completions") return stream(response);
    return response.writeHead(404).end();
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, seen, address: `http://127.0.0.1:${server.address().port}` }));
  });
}
