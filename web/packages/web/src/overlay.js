// The overlay on the page: the mark, its bar, the card and the Inbox.
import { setUpAliases } from "./aliases.js";
import { restoreDraft, setUpCard } from "./card.js";
import { configure } from "./config.js";
import { setUpConnections, sheetSession } from "./connections.js";
import { setUpDiscard } from "./discard.js";
import { setUpDom } from "./dom.js";
import { setUpDraw } from "./draw.js";
import { setUpFocus } from "./focus.js";
import { setUpFoldOnPage } from "./fold-on-page.js";
import { setUpFollowUps } from "./follow-ups.js";
import { loadFonts } from "./fonts.js";
import { setUpInbox } from "./inbox.js";
import { setUpKeptSignals } from "./kept-signals.js";
import { setUpKeys } from "./keys.js";
import { setUpLabels } from "./labels.js";
import { setUpLimits } from "./limits.js";
import { copyWaiting, sentList, setUpList } from "./list.js";
import { rereadChanges } from "./list-changes.js";
import { setUpMark } from "./mark.js";
import { setUpMenu } from "./menu.js";
import { setUpPageCalls } from "./page-calls.js";
import { cancelScreenRequest, recording, setUpRecord } from "./record.js";
import { update } from "./render.js";
import { setUpShare, stopSharing } from "./share.js";
import { refresh, setUpSync } from "./sync.js";
import { replying, setUpTalk } from "./talk.js";
import { setUpTasks } from "./tasks.js";
import { setUpTheme } from "./theme.js";
import { setUpThreadActions } from "./thread-actions.js";
import { setUpThreads } from "./threads.js";
import { pictureOf } from "./thumbnail.js";
import { setUpUsage } from "./usage.js";
import { setUpViewer } from "./viewer.js";
import { putOnPage, setUpVisibility } from "./visibility.js";
import { cancelVoiceRequest, setUpVoice, stopVoice, voice } from "./voice.js";
import { closePicker, forgetTool, picking, setUpZone } from "./zone.js";

export function mount(settings) {
  configure(settings);
  loadFonts();
  setUpDom();
  putOnPage();
  setUpLimits();
  setUpTheme();
  setUpLabels();
  setUpConnections();
  setUpAliases();
  setUpUsage();
  setUpMark();
  setUpFocus();
  setUpDraw();
  setUpZone();
  setUpRecord();
  setUpShare();
  setUpCard();
  setUpVoice();
  setUpPageCalls();
  setUpList();
  setUpKeptSignals();
  setUpTasks();
  setUpFollowUps();
  setUpInbox();
  setUpMenu();
  setUpDiscard();
  setUpViewer();
  setUpTalk();
  setUpThreads();
  setUpThreadActions();
  setUpSync();
  setUpKeys();
  setUpVisibility();
  setUpFoldOnPage();
  refreshRegularly();
  followPage();
  for (const { thumb } of sentList()) pictureOf(thumb); // read before the Inbox opens, so nothing changes under the eye
  update();
  copyWaiting();
  restoreDraft();
}

// Every 5 seconds, and every 2 with a conversation open.
function refreshRegularly() {
  let seconds = 0;
  refresh();
  setInterval(() => {
    seconds++;
    if (!document.hidden && seconds % (replying ? 2 : 5) === 0) refresh(false, { periodic: true });
  }, 1000);
}

// The page goes, comes back, or finds the network again.
function followPage() {
  addEventListener("pagehide", stopCapturing);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) leaveConnections();
    else comeBack();
  });
  addEventListener("pageshow", ({ persisted }) => {
    if (!persisted) return;
    rereadChanges();
    refresh(true);
  });
  addEventListener("online", () => {
    refresh(true);
  });
}

function stopCapturing() {
  cancelScreenRequest();
  cancelVoiceRequest();
  if (picking()) {
    closePicker();
    forgetTool();
  }
  recording?.stop();
  stopSharing();
  if (voice) stopVoice(true, true);
}

function leaveConnections() {
  if (sheetSession) Object.assign(sheetSession, { checking: null, away: true });
  refresh();
}

function comeBack() {
  rereadChanges();
  if (sheetSession && (sheetSession.away || sheetSession.probe == null)) {
    sheetSession.away = false;
  }
  refresh(true);
}
