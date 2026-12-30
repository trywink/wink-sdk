// The words of the controls, which do not change.
import { $, opt, sayBox, text } from "./dom.js";
import { L } from "./text.js";

// The texts that do not change
const label = (id, key) => {
  const b = opt(id);
  b.title = L(key);
  b.setAttribute("aria-label", L(key));
  const t = b.querySelector(".tip");
  if (t) t.textContent = L(key);
};

export function setUpLabels() {
  label("capture", "Capture");
  label("erase", "Erase strokes");
  label("chat", "Chat");
  label("queue", "Inbox");
  {
    const t = $(".replycard .head .fu");
    t.setAttribute("aria-label", L("Mark as resolved"));
    t.title = L("Mark as resolved");
  }
  for (const [id, key] of [
    ["close-card", "Close"],
    ["close-reply", "Close"],
    ["close-queue", "Close"],
    ["close-attachment", "Close"],
    ["zone-cancel", "Cancel"],
    ["back-reply", "Back"],
    ["previous-reply", "Previous task"],
    ["next-reply", "Next task"],
    ["talk-capture", "Capture"],
    ["talk-record", "Record screen"],
    ["talk-draw", "Draw"],
    ["talk-voice", "Record a voice note"],
    ["talk-voice-preview", "Voice note"],
  ]) {
    opt(id).title = L(key);
    opt(id).setAttribute("aria-label", L(key));
  }
  $(".zonepick .lab").textContent = L("Drag an area or tap for everything");
  opt("zone-whole").textContent = L("Whole screen");
  opt("discard").textContent = opt("talk-discard").textContent = L("Discard");
  $(".ask.what").textContent = L("What should it do?");
  text.setAttribute("aria-label", L("What should it do?"));
  sayBox.setAttribute("aria-label", L("Write a message"));
  $(".voicebig .ask").textContent = L("Voice note");
  $(".sheet h2").textContent = L("Inbox");
  for (const id of ["talk-send", "talk-voice-send"]) opt(id).querySelector("span").textContent = L("Send");
  $(".tvoice .ask").textContent = L("Voice note");
  opt("edit").querySelector("span").textContent = L("Edit");
  opt("cancel").querySelector("span").textContent = L("Cancel");
}
