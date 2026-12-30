// The area alone, of what the browser shares: cut by the browser itself, or found in the picture and painted apart.
import { stage } from "./dom.js";
import { findArea } from "./find-area.js";
import { markOn } from "./mark-area.js";
import { requestingScreen } from "./record.js";
import { keepSharing, releaseTracks, stopSharing } from "./share.js";
import { showZone } from "./zone.js";

const FRAMES_PER_SECOND = 24;
const MAX_SIDE = 1920;
// How long the first picture has to come, and how long a size has to last to be the one it keeps.
const PICTURE_TIME = 5000;
const SETTLE_TIME = 300;

const settled = () => new Promise(resolve => setTimeout(resolve, SETTLE_TIME));

// Chrome cuts this same tab itself. False if it is another one; null where nothing can be cut.
export async function cropTab(ticket, area) {
  const { screen } = ticket;
  const [track] = screen.getVideoTracks();
  if (!window.CropTarget?.fromElement || !track.cropTo) return null;
  const target = document.createElement("div");
  const viewer = document.createElement("video");
  target.style.cssText = "position:fixed;pointer-events:none";
  stage.append(target);
  showZone(area, target);
  // Chrome sends no picture that nobody looks at, and a crop waits for one.
  viewer.muted = true;
  viewer.srcObject = screen;
  viewer.play().catch(() => {});
  ticket.cleanup = async () => {
    if (!target.isConnected) return;
    target.remove();
    try {
      await track.cropTo(null); // whole again for the next recording
    } catch {
      // It has ended.
    }
    viewer.srcObject = null;
  };
  try {
    await track.cropTo(await CropTarget.fromElement(target));
    return true;
  } catch {
    await ticket.cleanup(); // refused, no more pictures come until all of it is asked for
    return false;
  }
}

// The area alone. A window or a screen brings more than the page, so the area is looked for in it, and marked again only
// when it is not found. `stop` is called when what is shared moves under it.
export async function cropStream(ticket, track, area, stop) {
  if (await cropTab(ticket, area)) {
    keepSharing(ticket);
    return track;
  }
  const isWanted = () => requestingScreen === ticket && track.readyState !== "ended";
  if (!isWanted()) throw Error();
  const video = document.createElement("video");
  video.muted = video.playsInline = true;
  video.srcObject = ticket.screen;
  let timer;
  let output;
  ticket.cleanup = () => {
    clearInterval(timer);
    video.pause();
    video.srcObject = null;
    releaseTracks(output);
  };
  // No picture ever came: said, not waited for without end.
  const tooLate = new Promise((_, reject) => setTimeout(reject, PICTURE_TIME));
  await Promise.race([video.play(), tooLate]).catch(() => {
    stopSharing();
    throw Error();
  });
  await settled();
  if (requestingScreen !== ticket || !video.videoWidth || !video.videoHeight) throw Error();

  const found = await locate(ticket, { video, area, isWanted, spot: spotOf(track) });
  const selection = found.place || (await markOn(ticket, video));
  if (!isWanted() || found.hasMoved()) throw Error();
  const { canvas, paint } = painter(video, selection);
  const paintOrStop = () => (found.hasMoved() ? stop() : paint());
  paintOrStop();
  output = canvas.captureStream(FRAMES_PER_SECOND);
  timer = setInterval(paintOrStop, 1000 / FRAMES_PER_SECOND);
  return output.getVideoTracks()[0];
}

// Gives what says where this page is: were it to move under the area, something else would be recorded. A window shared
// alone can go anywhere on the screen.
function spotOf(track) {
  const isWindow = track.getSettings?.().displaySurface === "window";
  const pinch = () => {
    const viewport = window.visualViewport;
    if (!viewport) return [];
    return [viewport.scale, viewport.offsetLeft, viewport.offsetTop].map(value => Math.round(value * 100));
  };
  return () => [innerWidth, innerHeight, devicePixelRatio, ...pinch(), ...(isWindow ? [] : [window.screenX, window.screenY])].join();
}

// Looks for the area in the picture. Again when what is shared changed size meanwhile: marked by hand, it would be on a
// picture that is gone.
async function locate(ticket, { video, area, isWanted, spot }) {
  let width;
  let height;
  let here;
  let place;
  const isResized = () => video.videoWidth !== width || video.videoHeight !== height;
  for (let tries = 0; tries < 3; tries++) {
    width = video.videoWidth;
    height = video.videoHeight;
    here = spot();
    place = await findArea(ticket, video, area);
    if (place) keepSharing(ticket);
    if (!isWanted()) throw Error();
    if (!isResized()) break;
    await settled();
  }
  width = video.videoWidth;
  height = video.videoHeight;
  return { place, hasMoved: () => isResized() || document.hidden || (!!place && spot() !== here) };
}

// A canvas with the selection of the video, and what paints it again.
function painter(video, [x, y, width, height]) {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  // Even, as the encoders want them.
  canvas.width = 2 * Math.floor((width * scale) / 2);
  canvas.height = 2 * Math.floor((height * scale) / 2);
  const context = canvas.getContext("2d", { alpha: false });
  return { canvas, paint: () => context.drawImage(video, x, y, width, height, 0, 0, canvas.width, canvas.height) };
}
