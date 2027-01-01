// What the browser shares of the screen: asking for it, keeping it open and cutting this page out of it.
import { cropTab } from "./crop-stream.js";
import { $ } from "./dom.js";
import { findArea } from "./find-area.js";
import { speechTracks } from "./media-recorder.js";
import { noticeTimer, showNotice } from "./notice.js";
import { requestingScreen } from "./record.js";
import { L } from "./text.js";

// How much larger than this window something has to be to be another one.
const LARGER = 1.03;

// What the browser shares. It asks every time and lets no page save the answer, so what this page was seen in stays open
// for the next recordings while the page is. Anything else ends with its recording. The browser says so all along, and its
// own button ends it.
export let shared = null;
// Where its window was then.
export let seenAt = null;

export const windowAt = () => screenX + " " + screenY;

export function keepSharing(ticket) {
  if (ticket.either || requestingScreen !== ticket) return;
  shared = ticket.screen;
  seenAt = windowAt();
}

export function forgetShared(screen) {
  if (shared === screen) shared = null;
}

export function stopSharing() {
  const screen = shared;
  shared = null;
  releaseTracks(screen);
}

// Keep ownership of streams through permission prompts and asynchronous
// recorder shutdown. MediaRecorder.stop() alone does not release tracks.
export function releaseTracks(...streams) {
  for (const stream of streams) stream?.getTracks().forEach(releaseTrack);
}

function releaseTrack(track) {
  if (shared?.getTracks().includes(track)) return; // only stopSharing lets it go
  if (track.readyState !== "ended") track.stop();
  const release = speechTracks.get(track);
  speechTracks.delete(track);
  release?.();
}

// Asking.

// This tab or its window, never the whole screen: that brings whatever is over the page. Chrome leaves it out of what it
// offers. Another browser does not read that option: there it is said while it asks, and again if the screen is chosen.
export const sayWhich = () => showNotice(L("Choose this window, not the whole screen."));

export async function askToShare(ticket) {
  let leavesScreensOut = false;
  const asking = navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: "browser" },
    audio: false,
    preferCurrentTab: true,
    selfBrowserSurface: "include",
    surfaceSwitching: "exclude",
    get monitorTypeSurfaces() {
      leavesScreensOut = true;
      return "exclude";
    },
  });
  if (leavesScreensOut) return asking;
  sayWhich();
  clearTimeout(noticeTimer); // for as long as it asks
  const timer = noticeTimer;
  ticket.dismissPicker = () => {
    if (noticeTimer === timer) $(".record-error").hidden = true;
    delete ticket.dismissPicker;
  };
  try {
    return await asking;
  } finally {
    ticket.dismissPicker?.();
  }
}

// What was chosen.

// Whether this page is in what was chosen, which may be another window or tab. Chrome says it of a tab when it is asked to
// cut it; anywhere else, a small square in the middle of the page is looked for, as an area is.
export async function showsThisPage(ticket) {
  const middle = middleOfPage();
  const isCut = await cropTab(ticket, middle);
  if (isCut) await ticket.cleanup();
  if (isCut != null) return isCut;
  const video = document.createElement("video");
  video.muted = video.playsInline = true;
  try {
    video.srcObject = ticket.screen;
    await Promise.race([video.play(), new Promise((_, reject) => setTimeout(reject, 5000))]);
    await new Promise(resolve => setTimeout(resolve, 300)); // a size it keeps
    return !!(await findArea(ticket, video, middle));
  } catch {
    return false;
  } finally {
    video.pause();
    video.srcObject = null;
  }
}

function middleOfPage(side = 96) {
  const { offsetLeft = 0, offsetTop = 0, width = innerWidth, height = innerHeight } = window.visualViewport ?? {};
  return {
    x: Math.round(offsetLeft + (width - side) / 2),
    y: Math.round(offsetTop + (height - side) / 2),
    width: side,
    height: side,
  };
}

// Firefox does not say what it shares. It names a window by its title, but not with the system's own picker, on a Mac or
// in Wayland: that leaves one same name for a window and a screen. Then it is a screen when it is larger than this window,
// or has the screen's shape and not the window's. Null when this window fills the screen, and it may be either.
export function isWholeScreen(track) {
  const { displaySurface, width, height } = track.getSettings?.() ?? {};
  const title = document.title || "Mozilla Firefox";
  const isNamed = track.label === title || track.label?.startsWith(title + " ");
  if (displaySurface || isNamed) return displaySurface === "monitor";
  const largest = LARGER * devicePixelRatio;
  if (width > outerWidth * largest || height > outerHeight * largest) return true;
  const differenceFrom = (otherWidth, otherHeight) => Math.abs(width / height - otherWidth / otherHeight);
  if (differenceFrom(screen.width, screen.height) >= 0.01) return false;
  if (differenceFrom(outerWidth, outerHeight) > 0.02) return true;
  const fillsScreen = outerWidth > 0.97 * screen.width && outerHeight > 0.97 * screen.height;
  return fillsScreen ? null : false;
}

export function setUpShare() {
  // This tab may go to another window, and what is shared stays with the old one. The page is hidden meanwhile, or changes
  // size, or its place on the screen does.
  const forgetPlace = () => {
    seenAt = null;
  };
  addEventListener("resize", forgetPlace);
  document.addEventListener("visibilitychange", forgetPlace);
}
