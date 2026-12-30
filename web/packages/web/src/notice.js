// A line at the foot of the page, for a moment.
import { $ } from "./dom.js";
import { L } from "./text.js";

export let noticeTimer;
export function recordingError(start = false) {
  showNotice(start ? L("Couldn’t start recording. Try again.") : L("Wink could not read this attachment. Try another file."));
}

export function showNotice(message) {
  const notice = $(".record-error");
  notice.textContent = message;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice.hidden = true;
  }, 5000);
}
