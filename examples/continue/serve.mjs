import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_PORT = 5175;
const FOLDER = fileURLToPath(new URL(".", import.meta.url));
const FILES = { "/": ["index.html", "text/html"], "/sender.js": ["sender.js", "text/javascript"] };

export function createExampleSender() {
  return createServer((request, response) => {
    const file = FILES[request.url];
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": `${file[1]}; charset=utf-8` }).end(readFileSync(join(FOLDER, file[0])));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? DEFAULT_PORT);
  createExampleSender().listen(port, "127.0.0.1", () => console.log(`example chat on http://127.0.0.1:${port}`));
}
