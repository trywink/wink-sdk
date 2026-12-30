// The overlay's markup, panel by panel. Every control carries its ui/options.json id as data-option (ParityTests).
import { closeSVG, icon, markSVG, recordIcon, stopRing, svg } from "./icons.js";
import { bootstrap } from "./limits.js";
import { clock, esc, L } from "./text.js";

const PHONE = '<rect x="4" y="1.75" width="16" height="20.5" rx="2.8" fill="currentColor" fill-opacity=".25"/>' + '<path d="M10 19h4"/>';
const COMPUTER = '<rect x="2" y="4" width="20" height="14" rx="2" fill="currentColor" fill-opacity=".25"/>' + '<path d="M12 18v3m-4 0h8"/>';
const CLOUD = '<path fill="currentColor" stroke="none" d="M6 19a5 5 0 0 1-1-9.9A7 7 0 0 1 18.8 9a5 5 0 0 1-.8 10Z"/>';
const AGENT =
  '<path fill="currentColor" stroke="none" ' +
  'd="M10 3c1.7 7.7 2.3 8.3 10 10-7.7 1.7-8.3 2.3-10 10C8.3 15.3 7.7 14.7 0 13 7.7 11.3 8.3 10.7 10 3Z' +
  'm9-3c.8 3.8 1.2 4.2 5 5-3.8.8-4.2 1.2-5 5-.8-3.8-1.2-4.2-5-5 3.8-.8 4.2-1.2 5-5Z"/>';
const PLAY =
  '<circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
  '<path d="M10 8.2v7.6l6-3.8z" fill="currentColor"/>';
const KEYBOARD = '<rect x="2" y="3" width="20" height="13" rx="2"/>' + '<path d="M6 7h1m4 0h1m4 0h1M7 12h10M9 19l3 3 3-3"/>';

const linkage = `<span class="linkage" aria-hidden="true">${svg(20, '<path d="M2 12h20M6 8l-4 4 4 4m12-8 4 4-4 4"/>')}</span>`;
const sendIcon = icon("send", 18, undefined, 2.2);

// Written with an element in each line; between two of them there is nothing.
const joined = markup => markup.replace(/>\s*\n\s*</g, "><").trim();

// What is left to write in a field.
const counter = id => `
  <span class="remaining" id="${id}-remaining" role="status" aria-atomic="true">
    <svg aria-hidden="true" viewBox="0 0 28 28">
      <circle class="track" cx="14" cy="14" r="12.5"/>
      <circle class="arc" cx="14" cy="14" r="12.5"/>
    </svg>
    <span aria-hidden="true"></span>
  </span>`;

// The way to Connections from where something cannot be sent.
export const connectionHelp = id =>
  `<button type="button" class="connection-help" data-option="${id}" aria-haspopup="dialog" ` +
  `aria-label="${esc(L("Wink · Connections"))}" title="${esc(L("Wink · Connections"))}">${icon("alert", 24, undefined, 2.5)}</button>`;

// A voice note as it is said.
const voiceNote = (classes = "") => `
  <div class="block voicebig${classes}" hidden>
    <div class="ask"></div>
    <div class="vrow">
      <canvas class="wave"></canvas>
      <span class="voice-clock">
        <span class="time"></span>
        <span class="maximum">${esc(L("Maximum %@", clock(bootstrap.audioSeconds)))}</span>
      </span>
    </div>
  </div>`;

const dock = () => `
  <div class="dock">
    <div class="bar lift">
      <div class="group g1">
        <button class="btn" data-option="capture"><span class="face">${icon("capture")}</span><span class="tip"></span></button>
        <button class="btn" data-option="record"><span class="face"></span><span class="tip"></span></button>
      </div>
      <div class="group g2">
        <button class="btn" data-option="draw"><span class="face">${icon("draw")}</span><span class="tip"></span></button>
        <button class="btn" data-option="erase"><span class="face">${icon("erase")}</span><span class="tip"></span></button>
      </div>
      <button class="btn chat" data-option="chat"><span class="face">${icon("chat")}</span><span class="tip"></span></button>
      <button class="btn queue" data-option="queue">
        <span class="face">${icon("queue")}</span>
        <span class="badge" hidden></span>
        <span class="tip"></span>
      </button>
      <span class="slot"></span>
    </div>
    <button class="mark" data-option="mark">
      <span class="face mk">${markSVG(64)}</span>
      <span class="face cl">${closeSVG(56)}</span>
      <span class="badge" hidden></span>
      <span class="tip off"></span>
    </button>
    <button class="tip rec pill off"></button>
  </div>`;

const composeCard = () => `
  <div class="card compose lift" role="dialog" aria-labelledby="compose-title" tabindex="-1">
    <div class="head">
      <span class="hic">${icon("chat")}</span>
      <h2 id="compose-title"></h2>
      <button type="button" class="hthumb" hidden></button>
      <button type="button" class="hthumb note" hidden></button>
      <button class="x" data-option="close-card">${icon("close", 20)}</button>
    </div>
    <div class="block answering" hidden>
      <div class="ask"></div>
      <blockquote></blockquote>
    </div>
    <div class="limit" role="status" hidden></div>
    <div class="limit byte-limit" id="card-remaining-error" role="alert" hidden></div>
    <div class="block words">
      <div class="ask what"></div>
      <span class="chip" hidden></span>
      <div class="draft-field">
        <textarea rows="5" aria-describedby="card-remaining"></textarea>
        ${counter("card")}
      </div>
    </div>
    ${voiceNote()}
    <div class="foot">
      <button class="round" data-option="voice"></button>
      <span class="grow"></span>
      <button class="outline" data-option="discard"></button>
      <button class="primary" data-option="send">${sendIcon}<span></span></button>
      ${connectionHelp("send-help")}
      <button class="round" data-option="voice-stop" hidden>${stopRing}</button>
      <button class="primary" data-option="voice-send" hidden>${sendIcon}<span></span></button>
    </div>
  </div>`;

const talkCard = () => `
  <div class="card replycard lift" role="dialog" aria-labelledby="reply-title" tabindex="-1">
    <div class="head">
      <button class="x back" data-option="back-reply">${icon("chevron-left", 20)}</button>
      <button class="circle fu" data-option="resolve-follow-up" hidden></button>
      <h2 id="reply-title"></h2>
      <button class="hide-keyboard" hidden>${svg(22, KEYBOARD)}</button>
      <span class="nav">
        <button class="step" data-option="previous-reply">${icon("chevron-left", 20)}</button>
        <span class="count" role="img"></span>
        <button class="step" data-option="next-reply">${icon("chevron-right", 20)}</button>
      </span>
      <button class="x" data-option="close-reply">${icon("close", 20)}</button>
    </div>
    <div class="talk">
      <div class="tl"></div>
    </div>
    <div class="composer">
      <div class="limit byte-limit" id="reply-remaining-error" role="alert" hidden></div>
      <div class="tfield">
        <textarea class="say" rows="1" aria-describedby="reply-remaining"></textarea>
      </div>
      ${voiceNote(" tvoice")}
      <div class="foot">
        <button class="tool" data-option="talk-capture">${icon("capture", 20)}</button>
        <button class="tool" data-option="talk-record">${recordIcon(20)}</button>
        <button class="tool" data-option="talk-draw">${icon("draw", 20)}</button>
        <button class="round" data-option="talk-voice">${icon("voice", 20)}</button>
        <button class="tool" data-option="talk-voice-preview" hidden>${svg(24, PLAY)}</button>
        <span class="grow"></span>
        ${counter("reply")}
        <button class="outline" data-option="talk-discard" hidden></button>
        <button class="primary" data-option="talk-send">${sendIcon}<span></span></button>
        ${connectionHelp("talk-send-help")}
        <button class="round" data-option="talk-voice-stop" hidden>${stopRing}</button>
        <button class="primary" data-option="talk-voice-send" hidden>${sendIcon}<span></span></button>
      </div>
    </div>
  </div>`;

// This device, Wink Cloud, the computer and the agent, as they are linked.
const presence = () => `
  <button type="button" class="presence" aria-haspopup="dialog">
    ${svg(20, PHONE)}
    ${linkage}
    <span class="cloud">
      ${svg(20, CLOUD)}
      <small class="queueQuota"></small>
    </span>
    ${linkage}
    <span class="host-pair">
      ${svg(20, COMPUTER)}
      ${linkage}
      ${svg(20, AGENT)}
    </span>
  </button>`;

const inboxSheet = () => `
  <div class="sheet lift" role="dialog" aria-labelledby="inbox-title" tabindex="-1">
    <div class="inbox-head">
      <div class="head">
        <span class="hic">${icon("queue")}</span>
        <h2 id="inbox-title"></h2>
        ${presence()}
        <button class="x" data-option="close-queue">${icon("close", 20)}</button>
      </div>
      <p class="why" hidden></p>
      <div class="seg" role="tablist">
        <button role="tab" data-option="tab-all" data-tab="all"><span class="lab"></span></button>
        <button role="tab" data-option="tab-to-send" data-tab="toSend"><span class="lab"></span></button>
        <button role="tab" data-option="tab-working" data-tab="working"><span class="lab"></span></button>
      </div>
    </div>
    <div class="list"></div>
  </div>`;

const rowMenu = () => `
  <div class="menu lift" role="menu" hidden>
    <button role="menuitem" data-option="edit">${icon("draw", 18, undefined, 2.2)}<span></span></button>
    <button role="menuitem" data-option="cancel">${icon("close", 18, undefined, 2.2)}<span></span></button>
  </div>`;

const areaPicker = () => `
  <div class="zonepick" hidden>
    <div class="lab"></div>
    <div class="rect" hidden></div>
    <div class="zbar lift">
      <button class="x" data-option="zone-cancel">${icon("close", 20)}</button>
      <span class="grow"></span>
      <button class="outline" data-option="zone-whole"></button>
      <p class="hint" hidden></p>
    </div>
  </div>`;

const viewer = () => `
  <div class="viewer" role="dialog" aria-modal="true" hidden>
    <div class="vmedia"></div>
    <button class="x" data-option="close-attachment">${icon("close", 20)}</button>
  </div>`;

const question = () => `
  <div class="asking" hidden>
    <div class="askbox lift" role="alertdialog" aria-modal="true" aria-labelledby="wink-ask" aria-describedby="wink-ask-what">
      <h2 id="wink-ask"></h2>
      <div class="what" id="wink-ask-what"></div>
      <div class="answers">
        <button class="outline" data-option="ask-no"></button>
        <button class="outline ko" data-option="ask-yes"></button>
      </div>
    </div>
  </div>`;

export const overlayMarkup = () =>
  joined(`
  <div class="stage">
    <canvas class="ink"></canvas>
    <div class="recframe" hidden></div>
    <div class="safe"></div>
    <div class="scrim" hidden></div>
    <div class="record-error" role="alert" hidden></div>
    <button class="tip rec overpill" hidden></button>
    ${dock()}
    ${composeCard()}
    ${talkCard()}
    ${inboxSheet()}
    ${rowMenu()}
    ${areaPicker()}
    ${viewer()}
    ${question()}
  </div>`);
