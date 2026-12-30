// Hosts that only this computer or its network reach.
const LOCAL_HOSTS = [
  "localhost",
  "[\\w-]+",
  "[\\w.-]+\\.(?:localhost|local|lan|internal|test|home\\.arpa)",
  "(?:0|10|127)\\.[\\d.]+",
  "192\\.168\\.[\\d.]+",
  "169\\.254\\.[\\d.]+",
  "172\\.(?:1[6-9]|2\\d|3[01])\\.[\\d.]+",
  "100\\.(?:6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\.[\\d.]+",
  "\\[(?:::1|f[cd][\\w:.]*|fe[89ab][\\w:.]*)\\]",
].join("|");
const LOCAL_HOST = new RegExp(`^(?:${LOCAL_HOSTS})$`, "i");
const SAYS_LOCAL = new RegExp(`blob:|//(?:[^/\\s"'()<>?#@]*@)?(?:${LOCAL_HOSTS})(?=[:/\\s"'()<>?#&\\\\]|$)`, "i");

// The whole address, without its fragment, of one that is local. Null for any other.
export function nearby(address, base = document.baseURI) {
  let url;
  try {
    url = new URL(address, base);
  } catch {
    return null;
  }
  const isLocal = url.protocol === "blob:" || (/^https?:$/.test(url.protocol) && LOCAL_HOST.test(url.hostname));
  return isLocal ? url.href.split("#")[0] : null;
}

// Whether a style of the page may name a local address.
export const maySayLocal = css => /url\(|@import/i.test(css) && (LOCAL_HOST.test(location.hostname) || SAYS_LOCAL.test(css));
