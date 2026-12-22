export const SCHEME = "artybox";
export const APP_HOST = "app";
export const ASK_HOST = "ask";
export const APP_ORIGIN = `${SCHEME}://${APP_HOST}`;

const WEB_PROTOCOLS = ["http:", "https:"];
const PAGE_LOCAL_PROTOCOLS = ["blob:", "data:"];

function parse(address) {
  return typeof address === "string" && URL.canParse(address) ? new URL(address) : null;
}

export function shellPage(host) {
  return `${SCHEME}://${host}/`;
}

export function isShellPage(address, host = APP_HOST) {
  const url = parse(address);
  return url !== null && url.protocol === `${SCHEME}:` && url.host === host && url.username === "" && url.password === "";
}

export function serverOrigin(address) {
  const url = parse(address);
  return url !== null && WEB_PROTOCOLS.includes(url.protocol) ? url.origin : null;
}

export function outsideLink(address) {
  const url = parse(address);
  return url !== null && WEB_PROTOCOLS.includes(url.protocol) ? url.href : null;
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
