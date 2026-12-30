// The test of the round trip: a message that Echo, on the computer, gives back.
import { c } from "./config.js";
import { showStatus } from "./connection-status.js";
import { field, sheetSession, valid } from "./connections.js";
import { via } from "./handing.js";
import { SPINNER } from "./icons.js";
import { receiptOf } from "./list.js";
import { drawIn } from "./page-policy.js";
import { send } from "./send.js";
import { factsOf } from "./signals.js";
import { L, hourCycle } from "./text.js";

const ANSWER_TIME = 45_000;
// Runs one thing of the sheet, the only one meanwhile, with a spinner where its result goes. `isCurrent` says whether
// the sheet still waits for it, `work` gets the transport and the spinner, and `fail` says why it did not go well.
export async function runInSheet(session, name, output, { isCurrent, work, fail }) {
  session.running = name;
  const progress = spinner();
  output.replaceChildren(progress);
  showStatus(session);
  try {
    const transport = await via(session.ch);
    if (!isCurrent()) return;
    showStatus(session);
    await work(transport, progress);
  } catch (error) {
    if (isCurrent()) fail(error);
  } finally {
    if (isCurrent()) {
      session.running = false;
      showStatus(session);
    }
  }
}

function spinner() {
  const element = document.createElement("span");
  element.className = "spin";
  element.style.width = "fit-content";
  element.setAttribute("role", "img");
  element.setAttribute("aria-label", L("Checking…"));
  drawIn(element, SPINNER);
  return element;
}

async function testRoundTrip() {
  const session = sheetSession;
  if (!valid(session) || session.running) return;
  showStatus(session);
  if (field(".echo button").disabled) return;
  const output = field(".checks output");
  const { deviceID } = factsOf(session.ch);
  const diagnostic = (session.diagnostic = {});
  const isCurrent = () => valid(session) && session.diagnostic === diagnostic;
  field(".confirmed").textContent = "";
  await runInSheet(session, "echo", output, {
    isCurrent,
    async work() {
      const canTest = !field(".echo").hidden && factsOf(session.ch).deviceID === deviceID;
      if (canTest) await sendTest(session, deviceID, isCurrent, output);
      else output.textContent = "";
    },
    fail() {
      output.textContent = L("Could not start the test.");
    },
  });
}

async function sendTest(session, deviceID, isCurrent, output) {
  const text = "Wink test " + crypto.randomUUID();
  output.textContent = "";
  const sent = await send({ text, channel: session.ch, diagnostic: true });
  if (!sent) throw Error();
  if (!isCurrent()) return;
  output.textContent = L("Test queued");
  const deadline = Date.now() + ANSWER_TIME;
  while (isCurrent() && Date.now() < deadline) {
    const receipt = receiptOf(sent);
    if (receipt?.state === "done" && receipt.reply === "Echo " + text) {
      const facts = factsOf(session.ch);
      if (deviceID !== facts.deviceID || facts.pairing !== "paired") throw Error();
      field(".confirmed").textContent = L("Confirmed") + " · " + new Date().toLocaleTimeString("en", { hourCycle });
      output.textContent = "";
      return;
    }
    if (receipt?.state === "failed") {
      output.textContent = L("The test failed. Try again.");
      return;
    }
    if (receipt?.state === "received" || receipt?.state === "working")
      output.textContent = L("Your computer received the test. Waiting for a reply…");
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (isCurrent()) output.textContent = L("No confirmation after 45 seconds.");
}

// Shows whether the test can run: only Echo answers it.
export function showRoundTrip(session, { pairing }, deviceID, agent) {
  field(".echo").hidden = !deviceID;
  const title = session.running === "echo" ? L("Waiting for a reply…") : L("Test round trip");
  if (field(".echo button span").textContent !== title) field(".echo button span").textContent = title;
  const canTest = pairing === "paired" && !!deviceID && !!c.channelID(session.ch) && agent === "echo";
  field(".echo button").disabled = !!session.running || !canTest;
}

export function setUpRoundTrip() {
  field(".echo > small").textContent = L("The test sends a control message to Echo on your computer without screenshots or files.");
  field(".echo button span").textContent = L("Test round trip");
  field(".echo button").onclick = testRoundTrip;
}
