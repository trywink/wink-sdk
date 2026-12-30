// What the page's Content-Security-Policy stops is said once in the console, with what to add.
import { SCRIPT } from "./script.js";

const NEEDED_FOR = {
  "script-src": "its own files",
  "worker-src": "the compression of attachments",
  "font-src": "its fonts",
  "img-src": "the pictures of captures",
  "media-src": "the preview of recordings and voice notes",
  "connect-src": "its connection",
  "require-trusted-types-for": "what it draws",
};

const told = new Set();
let isWatching = false;

// Whether something has been said already.
export const hasTold = () => told.size > 0;

export function tell(text) {
  if (told.has(text)) return;
  told.add(text);
  console.warn("Wink: " + text);
}

export function watchPolicy(cloud) {
  if (isWatching) return;
  isWatching = true;
  const relay = cloud ? [cloud, cloud.replace(/^http/, "ws")] : [];
  document.addEventListener("securitypolicyviolation", violation => {
    if (violation.disposition === "enforce") advise(violation, relay);
  });
}

function advise({ effectiveDirective, blockedURI, target, sourceFile, originalPolicy }, relay) {
  const directive = effectiveDirective.replace(/^script-src-elem$/, "script-src");
  if (!Object.hasOwn(NEEDED_FOR, directive)) return;
  const isToRelay = relay.some(origin => blockedURI.startsWith(origin));
  const folder = SCRIPT && new URL(".", SCRIPT).href;
  const isOurs = folder && (blockedURI.startsWith(folder) || (sourceFile || "").startsWith(folder));
  if (!isToRelay && !isOurs && target?.id !== "wink-root") return;
  const isCapture = directive === "connect-src" && !isToRelay;
  const stopped = isCapture ? "the styles and images of a capture" : NEEDED_FOR[directive];
  const say = advice => tell(`this page's Content-Security-Policy stops ${stopped}. ${advice}`);
  if (directive === "require-trusted-types-for") {
    say("Add wink wink-worker to trusted-types.");
    return;
  }
  if (directive === "script-src" && /'strict-dynamic'/.test(originalPolicy)) {
    say("Put the page's nonce on its script tag.");
    return;
  }
  const source = isToRelay ? relay.join(" ") : sourceOf(blockedURI);
  if (source) say(`Add ${source} to ${directive}.`);
}

// How a policy names where something comes from, or null.
function sourceOf(uri) {
  const local = uri.match(/^(data|blob)\b/);
  if (local) return local[0] + ":";
  if (!URL.canParse(uri)) return null;
  const { origin } = new URL(uri);
  return origin === location.origin ? "'self'" : origin;
}
