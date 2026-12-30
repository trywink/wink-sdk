// What the overlay is made of: one element in the page, with everything of Wink inside its shadow root.
import { overlayMarkup } from "./markup.js";
import { drawIn, sheetOf } from "./page-policy.js";
import { STYLE } from "./style.js";

export let host;
export let root;
// The stage has everything: the ink, the dock (the mark and its bar), the panels and what goes over them.
export let stage;
export let canvas;
export let ctx;
export let scrim;
export let safeBox;
export let overpill;
export let dock;
export let bar;
export let mark;
export let pill;
// The card, a conversation and the Inbox.
export let card;
export let text;
export let wave;
export let replyCard;
export let sayBox;
export let queueBox;
export let list;
export let menu;
export let question;

export const $ = selector => root.querySelector(selector);
export const opt = id => root.querySelector(`[data-option="${id}"]`);

export function setUpDom() {
  host = document.createElement("div");
  host.id = "wink-root";
  host.setAttribute("data-wink", "");
  root = host.attachShadow({ mode: "open" });
  root.adoptedStyleSheets = [sheetOf(STYLE)];
  drawIn(root, overlayMarkup());
  stage = $(".stage");
  dock = $(".dock");
  bar = $(".bar");
  mark = opt("mark");
  canvas = $("canvas.ink");
  ctx = canvas.getContext("2d");
  sayBox = $("textarea.say");
  card = $(".compose");
  text = $("textarea");
  wave = $(".wave");
  replyCard = $(".replycard");
  queueBox = $(".sheet");
  list = $(".list");
  question = $(".asking");
  menu = $(".menu");
  pill = $(".pill");
  overpill = $(".overpill");
  scrim = $(".scrim");
  safeBox = $(".safe");
}
