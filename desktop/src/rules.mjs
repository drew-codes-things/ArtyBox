export const SCHEME = "artybox";
export const APP_HOST = "app";
export const ASK_HOST = "ask";
export const APP_ORIGIN = `${SCHEME}://${APP_HOST}`;

const WEB_PROTOCOLS = ["http:", "https:"];
const PAGE_LOCAL_PROTOCOLS = ["blob:", "data:"];
const MAX_HOST = 100;
const IP_ADDRESS = /^(\[[0-9a-f:.]+\]|[0-9.]+)$/;
const HOST_LABEL = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?$/;
const COUNTRY_LABEL = /^([a-z]{2}|xn--.*)$/;
const LABELS_AT_THE_END = 2;
const MEMORY_ROUTE = ["v1", "artybox", "memory"];
const MOST_DECODINGS = 8;
const ESCAPED_LETTER = /%[0-7][0-9a-f]/gi;
const UNSEEN_CHARACTERS = /[\p{Cc}\p{Cf}\p{Z}]/gu;
const PARAMETERS = /[;?#].*$/;
const NGROK_REGION = String.raw`(?:(?:ap|au|eu|in|jp|sa|us)\.)?`;
const AMAZON_SERVICE = String.raw`(?:(?:s3[a-z0-9-]*|dualstack|execute-api|lambda-url|elb|compute(?:-\d)?|[a-z]{2}(?:-gov)?-[a-z]+-\d)\.)*`;
export const SHARED_HOSTING = {
  "amazonaws.com": AMAZON_SERVICE,
  "amazonaws.com.cn": AMAZON_SERVICE,
  "app.github.dev": "",
  "appspot.com": String.raw`(?:[a-z]{2}\.r\.)?`,
  "azureedge.net": "",
  "azurewebsites.net": String.raw`(?:(?:scm|[a-z]+\d*-\d+)\.)*`,
  "blogspot.com": "",
  "cloudapp.azure.com": String.raw`(?:[a-z0-9]+\.)?`,
  "cloudfront.net": "",
  "core.windows.net": String.raw`(?:(?:blob|web|file|queue|table|dfs|z\d+)\.)*`,
  "ddns.net": "",
  "deno.dev": "",
  "deno.net": "",
  "duckdns.org": "",
  "dynv6.net": "",
  "elasticbeanstalk.com": String.raw`(?:[a-z]{2}(?:-gov)?-[a-z]+-\d\.)?`,
  "firebaseapp.com": "",
  "fly.dev": "",
  "github.io": "",
  "gitlab.io": "",
  "glitch.me": "",
  "herokuapp.com": "",
  "hf.space": String.raw`(?:static\.)?`,
  "hopto.org": "",
  "loca.lt": "",
  "netlify.app": "",
  "ngrok-free.app": NGROK_REGION,
  "ngrok-free.dev": NGROK_REGION,
  "ngrok.app": NGROK_REGION,
  "ngrok.dev": NGROK_REGION,
  "ngrok.io": NGROK_REGION,
  "ondigitalocean.app": "",
  "onrender.com": "",
  "pages.dev": "",
  "r2.dev": "",
  "repl.co": "",
  "replit.app": "",
  "replit.dev": String.raw`(?:[a-z0-9]+\.)?`,
  "run.app": String.raw`(?:(?:a|[a-z]+-[a-z]+\d+)\.)?`,
  "surge.sh": "",
  "sytes.net": "",
  "trycloudflare.com": "",
  "ts.net": "",
  "up.railway.app": "",
  "vercel.app": "",
  "web.app": "",
  "wixsite.com": "",
  "wordpress.com": "",
  "workers.dev": "",
  "zapto.org": "",
};
const HOSTING_PATTERNS = Object.entries(SHARED_HOSTING).map(([name, labelsBefore]) => `${labelsBefore}${name.replaceAll(".", String.raw`\.`)}`);
const OWNED_NAME = new RegExp(String.raw`(?:^|\.)([^.]+\.(?:${HOSTING_PATTERNS.join("|")}))$`);

function parse(address) {
  return typeof address === "string" && URL.canParse(address) ? new URL(address) : null;
}

function isPlainHost(host) {
  return host.length <= MAX_HOST && (IP_ADDRESS.test(host) || host.split(".").every((label) => HOST_LABEL.test(label)));
}

function parseWeb(address) {
  const url = parse(address);
  return url !== null && WEB_PROTOCOLS.includes(url.protocol) && isPlainHost(url.hostname) ? url : null;
}

export function hostEnd(address) {
  const { hostname } = new URL(address);
  if (IP_ADDRESS.test(hostname)) return hostname;
  const owned = OWNED_NAME.exec(hostname);
  if (owned) return owned[1];
  const labels = hostname.split(".");
  return labels.slice(COUNTRY_LABEL.test(labels.at(-1)) ? -LABELS_AT_THE_END - 1 : -LABELS_AT_THE_END).join(".");
}

export function shellPage(host) {
  return `${SCHEME}://${host}/`;
}

export function petPage() {
  return `${shellPage(APP_HOST)}?view=pet`;
}

export function isShellPage(address, host = APP_HOST) {
  const url = parse(address);
  return url !== null && url.protocol === `${SCHEME}:` && url.host === host && url.username === "" && url.password === "";
}

export function serverOrigin(address) {
  return parseWeb(address)?.origin ?? null;
}

export function outsideLink(address) {
  return parseWeb(address)?.href ?? null;
}

export function staysInWindow(currentAddress, nextAddress) {
  return [APP_HOST, ASK_HOST].some((host) => isShellPage(currentAddress, host) && isShellPage(nextAddress, host));
}

export function mayRequest(address, chosenOrigin) {
  const url = parse(address);
  if (url === null) return false;
  if (PAGE_LOCAL_PROTOCOLS.includes(url.protocol)) return true;
  if (isShellPage(address, APP_HOST) || isShellPage(address, ASK_HOST)) return true;
  return chosenOrigin !== null && serverOrigin(address) === chosenOrigin;
}

function decodedOnce(path) {
  try {
    return decodeURIComponent(path);
  } catch {
    return null;
  }
}

function decodedPath(path) {
  let decoded = decodedOnce(path);
  for (let round = 1; decoded !== null && round < MOST_DECODINGS; round += 1) {
    const further = decoded.replace(ESCAPED_LETTER, decodeURIComponent);
    if (further === decoded) return decoded;
    decoded = further;
  }
  return null;
}

function passesThroughMemory(path) {
  const walked = [];
  for (const segment of path.replace(UNSEEN_CHARACTERS, "").toLowerCase().split(/[/\\]/)) {
    const name = segment.replace(PARAMETERS, "");
    if (name === "..") walked.pop();
    else if (name !== "" && name !== ".") walked.push(name);
    if (MEMORY_ROUTE.every((part, index) => walked.at(index - MEMORY_ROUTE.length) === part)) return true;
  }
  return false;
}

export function isMemoryRoute(address) {
  const url = parseWeb(address);
  if (url === null) return false;
  const path = decodedPath(url.pathname);
  return path === null || passesThroughMemory(path);
}

export function mayAskForPermission(permission, details) {
  const types = details.mediaTypes ?? [];
  const onlySound = types.length > 0 && types.every((type) => type === "audio");
  return permission === "media" && onlySound && details.isMainFrame === true && isShellPage(details.requestingUrl);
}

export function holdsPermission(permission, requestingOrigin, details) {
  return permission === "media" && details.mediaType === "audio" && details.isMainFrame === true && isShellPage(requestingOrigin);
}
