import { generateKeyPairSync, sign } from "node:crypto";

const TAGS = { boolean: 0x01, integer: 0x02, bitString: 0x03, octetString: 0x04, objectId: 0x06, utf8: 0x0c, utcTime: 0x17, sequence: 0x30, set: 0x31, version: 0xa0, extensions: 0xa3, ipAddress: 0x87 };
const OIDS = { ecdsaWithSha256: "2a8648ce3d040302", commonName: "550403", subjectAltName: "551d11", basicConstraints: "551d13" };
const DAY_MS = 86400000;

function lengthOf(size) {
  if (size < 0x80) return [size];
  const bytes = [];
  for (let rest = size; rest > 0; rest >>= 8) bytes.unshift(rest & 0xff);
  return [0x80 | bytes.length, ...bytes];
}

function der(tag, ...parts) {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag, ...lengthOf(body.length)]), body]);
}

const sequence = (...parts) => der(TAGS.sequence, ...parts);
const objectId = (name) => der(TAGS.objectId, Buffer.from(OIDS[name], "hex"));
const bitString = (content) => der(TAGS.bitString, Buffer.from([0]), content);
const extension = (name, value) => sequence(objectId(name), der(TAGS.octetString, value));
const utcTime = (time) => der(TAGS.utcTime, Buffer.from(`${new Date(time).toISOString().replace(/[-:T]/g, "").slice(2, 14)}Z`));

export function makeLoopbackCertificate() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const algorithm = sequence(objectId("ecdsaWithSha256"));
  const name = sequence(der(TAGS.set, sequence(objectId("commonName"), der(TAGS.utf8, Buffer.from("ArtyBox test")))));
  const toBeSigned = sequence(
    der(TAGS.version, der(TAGS.integer, Buffer.from([2]))),
    der(TAGS.integer, Buffer.from([1])),
    algorithm,
    name,
    sequence(utcTime(Date.now() - DAY_MS), utcTime(Date.now() + DAY_MS)),
    name,
    publicKey.export({ type: "spki", format: "der" }),
    der(
      TAGS.extensions,
      sequence(
        extension("basicConstraints", sequence(der(TAGS.boolean, Buffer.from([0xff])))),
        extension("subjectAltName", sequence(der(TAGS.ipAddress, Buffer.from([127, 0, 0, 1])))),
      ),
    ),
  );
  const certificate = sequence(toBeSigned, algorithm, bitString(sign("sha256", toBeSigned, privateKey)));
  const lines = certificate.toString("base64").match(/.{1,64}/g).join("\n");
  return { cert: `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`, key: privateKey.export({ type: "pkcs8", format: "pem" }) };
}
