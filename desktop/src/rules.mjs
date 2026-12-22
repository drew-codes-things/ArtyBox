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
const SHARED_HOSTING = [
  "app.github.dev",
  "azureedge.net",
  "blogspot.com",
  "cloudfront.net",
  "ddns.net",
  "deno.dev",
  "deno.net",
  "duckdns.org",
  "dynv6.net",
  "firebaseapp.com",
  "fly.dev",
  "github.io",
  "gitlab.io",
  "glitch.me",
  "herokuapp.com",
  "hopto.org",
  "loca.lt",
  "netlify.app",
  "ngrok-free.app",
  "ngrok-free.dev",
  "ngrok.app",
  "ngrok.dev",
  "ngrok.io",
  "ondigitalocean.app",
  "onrender.com",
  "pages.dev",
  "r2.dev",
  "repl.co",
  "replit.app",
  "surge.sh",
  "sytes.net",
  "trycloudflare.com",
  "ts.net",
  "up.railway.app",
  "vercel.app",
  "web.app",
  "wixsite.com",
  "wordpress.com",
  "workers.dev",
  "zapto.org",
];
const SHARED_HOSTING_WITH_SERVICE_NAMES = [
  String.raw`(?:(?:s3[a-z0-9-]*|dualstack|execute-api|lambda-url|elb|compute(?:-\d)?|[a-z]{2}(?:-gov)?-[a-z]+-\d)\.)*amazonaws\.com(?:\.cn)?`,
  String.raw`(?:[a-z]{2}(?:-gov)?-[a-z]+-\d\.)?elasticbeanstalk\.com`,
  String.raw`(?:(?:blob|web|file|queue|table|dfs|z\d+)\.)*core\.windows\.net`,
  String.raw`(?:(?:scm|[a-z]+-\d+)\.)*azurewebsites\.net`,
  String.raw`(?:[a-z0-9]+\.)?cloudapp\.azure\.com`,
  String.raw`(?:(?:a|[a-z]+-[a-z]+\d)\.)?run\.app`,
  String.raw`(?:[a-z]{2}\.r\.)?appspot\.com`,
  String.raw`(?:static\.)?hf\.space`,
  String.raw`(?:[a-z0-9]+\.)?replit\.dev`,
];
const OWNED_NAME = new RegExp(
  String.raw`(?:^|\.)([^.]+\.(?:${[...SHARED_HOSTING.map((name) => name.replaceAll(".", String.raw`\.`)), ...SHARED_HOSTING_WITH_SERVICE_NAMES].join("|")}))$`,
);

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

export function mayAskForPermission(permission, details) {
  const types = details.mediaTypes ?? [];
  const onlySound = types.length > 0 && types.every((type) => type === "audio");
  return permission === "media" && onlySound && details.isMainFrame === true && isShellPage(details.requestingUrl);
}

export function holdsPermission(permission, requestingOrigin, details) {
  return permission === "media" && details.mediaType === "audio" && details.isMainFrame === true && isShellPage(requestingOrigin);
}
