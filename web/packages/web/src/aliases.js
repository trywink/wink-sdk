// The names of this account and of this device, shown and changed in Connections.
import { c } from "./config.js";
import { field, sheetSession, valid } from "./connections.js";
import { via } from "./handing.js";
import { keepPanel, panelOf } from "./kept-signals.js";
import { factsOf } from "./signals.js";
import { L } from "./text.js";

const LONGEST = 48;
// The names are asked for once each time that the panel opens. After a failure, how long until they are asked for again,
// in milliseconds.
const ASK_AGAIN = 30_000;

const isEditing = () => !field(".nameEditor").hidden;

export function resetAliases(session) {
  closeEditor();
  field(".names").hidden = true;
  field(".accountAlias bdi").textContent = "";
  field(".deviceAlias bdi").textContent = "";
  if (session) Object.assign(session, { aliasRequest: null, aliases: null, nextAlias: 0 });
}

export function takeAliases(session, names) {
  if (!isEditing() && !session.aliasRequest && showNames(session, names)) keepPanel(session.ch, { aliases: names });
}

export async function refreshAliases(session) {
  const { ch, deviceID } = session;
  if (!deviceID) return;
  if (!session.aliases && !isEditing()) showNames(session, panelOf(ch)?.aliases);
  const isSameDevice = () => factsOf(ch).deviceID === deviceID;
  if (!session.reloadAlias || !isSameDevice() || session.aliasRequest || isEditing() || session.nextAlias > Date.now()) return;
  session.reloadAlias = false;
  const request = {};
  session.aliasRequest = request;
  session.nextAlias = Infinity;
  try {
    const transport = await via(ch);
    const names = await transport.aliases?.();
    const isCurrent = valid(session) && request === session.aliasRequest && isSameDevice();
    if (isCurrent && showNames(session, names)) keepPanel(ch, { aliases: names });
  } catch {
    // Leave the last confirmed name visible while offline.
    session.nextAlias = Date.now() + ASK_AGAIN;
  } finally {
    if (session.aliasRequest === request) session.aliasRequest = null;
  }
}

// Showing them.

const isName = value =>
  typeof value?.alias === "string" &&
  Array.from(value.alias).length <= LONGEST &&
  Number.isSafeInteger(value.revision) &&
  value.revision >= 0;

// False, with nothing changed, when they are not the names of this device.
function showNames(session, names) {
  const { channel, devices, account } = names ?? {};
  if (channel !== c.channelID(session.ch) || !Array.isArray(devices) || devices.length !== 1) return false;
  const [device] = devices;
  if (device?.id !== session.deviceID || account?.id != null || !isName(account) || !isName(device)) return false;
  session.aliases = device;
  field(".accountAlias").hidden = !account.alias;
  field(".accountAlias bdi").textContent = account.alias;
  field(".deviceAlias bdi").textContent = device.alias || L("Add alias");
  field(".names").hidden = false;
  return true;
}

function showProblem(words = "") {
  field(".nameError").hidden = !words;
  field(".nameError").textContent = words;
}

// Changing this device's.

function setBusy(input, isBusy) {
  for (const control of [input, field(".saveAlias"), field(".cancelAlias")]) if (control) control.disabled = isBusy;
}

function openEditor() {
  const session = sheetSession;
  if (!valid(session) || !session.aliases || isEditing()) return;
  session.aliasRequest = null;
  showProblem();
  const input = document.createElement("input");
  input.type = "text";
  input.autocomplete = "off";
  input.setAttribute("aria-label", L("Device alias"));
  input.setAttribute("aria-describedby", "aliasHint");
  input.value = session.aliases.alias;
  input.onkeydown = pressKey;
  field(".deviceAlias").hidden = true;
  field(".nameEditor").hidden = false;
  field(".nameEditor").prepend(input);
  input.focus();
}

function pressKey(event) {
  if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
  event.preventDefault();
  event.stopPropagation();
  field(event.key === "Enter" ? ".saveAlias" : ".cancelAlias").click();
}

function closeEditor() {
  field(".nameEditor input")?.remove();
  field(".nameEditor").hidden = true;
  field(".deviceAlias").hidden = false;
  setBusy(null, false);
  showProblem();
}

function closeAndFocus() {
  closeEditor();
  field(".deviceAlias").focus();
}

async function saveName() {
  const session = sheetSession;
  const input = field(".nameEditor input");
  if (!valid(session) || !input || !session.aliases || session.aliasRequest) return;
  const name = input.value.normalize("NFC").trim();
  if (Array.from(name).length > LONGEST) {
    showProblem(L("Use up to 48 characters on one line."));
    return;
  }
  const request = {};
  session.aliasRequest = request;
  const { ch } = session;
  const { id, revision } = session.aliases;
  setBusy(input, true);
  const isCurrent = () => {
    const { deviceID, pairing } = factsOf(ch);
    return valid(session) && session.aliasRequest === request && deviceID === id && pairing === "paired";
  };
  try {
    const transport = await via(ch);
    if (!isCurrent()) return;
    const names = await transport.saveDeviceAlias(id, name, revision);
    if (!isCurrent()) return;
    if (!showNames(session, names) || session.aliases.alias !== name) throw new Error("The alias was not saved");
    keepPanel(ch, { aliases: names });
    closeAndFocus();
  } catch (error) {
    if (isCurrent()) sayFailure(session, error);
  } finally {
    if (request === session.aliasRequest) {
      session.aliasRequest = null;
      setBusy(input, false);
      if (!session.nextAlias) refreshAliases(session);
    }
  }
}

function sayFailure(session, { status }) {
  if (status === 409) {
    closeEditor();
    session.nextAlias = 0;
    session.reloadAlias = true;
    showProblem(L("The alias changed. Check the latest name and try again."));
  } else if (status === 400) showProblem(L("Use up to 48 characters on one line."));
  else showProblem(L("Could not confirm the alias. Check your connection and try again."));
}

export function setUpAliases() {
  field(".accountAlias span").textContent = L("Account alias");
  field(".deviceAlias span").textContent = L("Device alias");
  field("#aliasHint").textContent = L(
    "Wink Cloud shares this name across linked apps. Use up to 48 characters or leave it blank to clear it.",
  );
  field(".saveAlias").textContent = L("Save");
  field(".cancelAlias").textContent = L("Cancel");
  field(".deviceAlias").onclick = openEditor;
  field(".cancelAlias").onclick = closeAndFocus;
  field(".saveAlias").onclick = saveName;
}
