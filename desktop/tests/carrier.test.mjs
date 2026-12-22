import assert from "node:assert/strict";
import { createServer } from "node:https";
import { test } from "node:test";
import tls from "node:tls";
import { agentFor, carry } from "../src/carrier.mjs";
import { makeLoopbackCertificate } from "./helpers/certificate.mjs";

test("an https server is carried to, and trusted through the computer's own certificates", async (context) => {
  const { cert, key } = makeLoopbackCertificate();
  const server = createServer({ cert, key }, (_request, response) => response.end("secure answer"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const usual = tls.getCACertificates;
  context.mock.method(tls, "getCACertificates", (kind) => (kind === "system" ? [cert] : usual(kind)));
  const origin = `https://127.0.0.1:${server.address().port}`;
  const answer = await carry(new Request(`${origin}/plain`), { agent: agentFor(origin, "DIRECT") });
  assert.equal(await answer.text(), "secure answer");
});
