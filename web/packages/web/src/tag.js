// Wink from a <script> tag, with no adapter: the wink.js of the folder ends with this call (tag-folder.mjs). An
// adapter keeps Wink out of what is published and a tag does not, so it starts on this computer and at the addresses
// the tag names, and nowhere else: there it loads nothing and touches nothing.
import { Wink } from "./api.js";
import { hasTold, tell, watchPolicy } from "./page-policy-advice.js";
import { SCRIPT, TAG } from "./script.js";
import { start } from "./start.js";

// The Wink of this page, when an adapter and a tag are both in it or its scripts ran again.
export const running = Symbol.for("wink");

const THIS_COMPUTER = /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/;

export async function fromTag(winkCloud) {
  if (window[running]) {
    window.Wink = window[running];
    return;
  }
  const { allow = "", project, cloud = winkCloud } = TAG?.dataset || {};
  const problem = placeProblem(allow);
  if (problem) {
    tell(problem);
    return;
  }
  window[running] = Wink;
  if (document.readyState === "loading")
    await new Promise(resolve => document.addEventListener("DOMContentLoaded", resolve, { once: true }));
  if (!isServer(cloud)) {
    tell(
      "it did not start: data-cloud has to be the HTTPS address of your own server, such as https://wink.example.com, " +
        "with nothing after it.",
    );
    return;
  }
  watchPolicy(cloud);
  if (!(await loadSealed())) return;
  // Several sites can share an address, each in its folder: Wink's own folder tells them apart.
  await start({ cloud, project: project || new URL(".", SCRIPT).pathname });
  if (!window.isSecureContext) tell("this page is not served over HTTPS, so the browser does not let it pair.");
  keepOnPage(document.getElementById("wink-root"));
}

// Why it does not start where the page is, if so.
function placeProblem(allow) {
  if (location.protocol === "file:") return "it did not start. Open this page through a web server, at localhost.";
  const here = location.origin;
  const isAllowed = allow.split(/[\s,]+/).some(address => URL.canParse(address) && new URL(address).origin === here);
  if (THIS_COMPUTER.test(location.hostname) || isAllowed) return null;
  return (
    `it did not start. It starts on localhost, and this page is at ${here}. To use it here while you develop, ` +
    `add data-allow="${here}" to its script tag.`
  );
}

const isServer = address => URL.canParse(address) && new URL(address).origin === address && address.startsWith("https://");

async function loadSealed() {
  const address = new URL("wink-sealed.mjs", SCRIPT).href;
  try {
    await import(address);
    return true;
  } catch {
    await new Promise(resolve => setTimeout(resolve, 100)); // what the page's policy stops is said by watchPolicy
    if (!hasTold())
      tell(
        `it did not start: it could not load ${address}. Copy the whole folder of Wink, and check that this address ` +
          "opens in the browser.",
      );
    return false;
  }
}

// Some sites change page by putting another <body> in place, or a copy they kept of one, which has no overlay.
function keepOnPage(host) {
  let timer = 0;
  const observer = new MutationObserver(() => {
    if (!host.isConnected && !timer) timer = setTimeout(putBack, 50);
  });
  const watch = () => {
    for (const element of [document.documentElement, document.body]) if (element) observer.observe(element, { childList: true });
  };
  function putBack() {
    timer = 0;
    for (const other of document.querySelectorAll("#wink-root")) if (other !== host) other.remove();
    if (!host.isConnected) (document.body || document.documentElement).appendChild(host);
    watch();
  }
  watch();
}
