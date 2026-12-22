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
  "amazonaws.com",
  "amazonaws.com.cn",
  "appspot.com",
  "azureedge.net",
  "azurewebsites.net",
  "blogspot.com",
  "cloudapp.azure.com",
  "cloudfront.net",
  "core.windows.net",
  "duckdns.org",
  "firebaseapp.com",
  "fly.dev",
  "github.io",
  "gitlab.io",
  "herokuapp.com",
  "netlify.app",
  "ngrok-free.app",
  "ngrok.io",
  "ondigitalocean.app",
  "onrender.com",
  "pages.dev",
  "r2.dev",
  "run.app",
  "trycloudflare.com",
  "ts.net",
  "up.railway.app",
  "vercel.app",
  "web.app",
  "workers.dev",
];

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
  if (IP_ADDRESS.test(hostname) || SHARED_HOSTING.some((shared) => hostname.endsWith(`.${shared}`))) return hostname;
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
