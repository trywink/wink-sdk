// Where this page is in the picture that the browser shares of a window or a screen.
import { areaWithin, boxOver, shareOfEach, someWhite, squaresOf, tonesOf, turnedPlace } from "./area-squares.js";
import { stage } from "./dom.js";
import { requestingScreen } from "./record.js";
import { prefersStill } from "./theme.js";
import { showZone } from "./zone.js";

// Looked for in a smaller picture: every pixel of a large screen takes seconds in Safari. A pixel counts only when nearly
// all of it changed, so the edges keep to the pixel.
const LARGEST = 2000;
// Window capture can lag by half a second plus a compositor frame. Allow the
// initial pattern to arrive before inverting it, even with just one inversion
// for reduced motion. Later phases can finish early after two matching samples.
const FIRST_LOOKS = 13;
// Adjacent moving content can obscure a match for part of a frame sequence.
// Sample more often within the same window, still requiring two consecutive matches.
const LOOKS = 23;
// How many times it looks, 50 ms apart, until they are gone.
const LAST_LOOKS = 40;

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

// Thrown when nobody waits for it any more, or what is shared is another thing by now.
const LOST = Symbol("lost");

// Where the area is in what the browser shares, when that is a window or a screen. Over the area, a few black and white
// squares drawn at random for this recording: they all turn round at once, and go when Wink takes them away. A cursor
// or a film in another window does not do that by chance. In any doubt, null: the area is asked for again.
export async function findArea(ticket, video, area) {
  const search = new AreaSearch(ticket, video, area);
  try {
    return await search.run();
  } catch (error) {
    if (error !== LOST) throw error;
    return null;
  } finally {
    search.end();
  }
}

class AreaSearch {
  #canvas = document.createElement("canvas");
  #context = this.#canvas.getContext("2d", { willReadFrequently: true });

  constructor(ticket, video, area) {
    Object.assign(this, { ticket, video, area });
    const { videoWidth, videoHeight } = video;
    this.shared = { width: videoWidth, height: videoHeight };
    const scale = Math.min(1, LARGEST / Math.max(videoWidth, videoHeight));
    const width = Math.round(videoWidth * scale);
    const height = Math.round(videoHeight * scale);
    this.#canvas.width = width;
    this.#canvas.height = height;
    this.#context.imageSmoothingQuality = "high";
    this.box = boxOver(area);
    this.white = someWhite();
    this.squares = squaresOf(this.white);
    this.sought = { box: this.box, white: this.white, width, height, scale };
    showZone(this.box, this.squares);
    stage.append(this.squares);
  }

  async run() {
    const found = await this.#look();
    this.squares.remove();
    if (!found) {
      await wait(500);
      return null;
    }
    if (!(await this.#seeThemGo(found))) return null;
    const { width, height } = this.sought;
    return areaWithin(found.place, this.box, this.area, { x: this.shared.width / width, y: this.shared.height / height });
  }

  end() {
    this.squares.remove();
    this.#canvas.width = this.#canvas.height = 0;
  }

  // Tried twice, half a second each way: far from three flashes a second. Once for whoever asks for less motion.
  async #look() {
    const isStill = prefersStill();
    let before = await this.#firstPicture();
    for (const isTurned of isStill ? [true] : [true, false, true]) {
      this.squares.style.filter = isTurned ? "invert(1)" : "none";
      const { place, now } = await this.#placeSince(before, isTurned);
      if (place) return { place, isTurned };
      before = now;
    }
    return null;
  }

  async #firstPicture() {
    this.squares.style.filter = "none";
    for (let look = 0; look < FIRST_LOOKS; look++) await this.#pause(60);
    return this.#tones();
  }

  // Where they turned round since that picture, seen twice in the same place; and the last picture.
  async #placeSince(before, isTurned) {
    let last = null;
    let now;
    for (let look = 0; look < LOOKS; look++) {
      await this.#pause(40);
      now = this.#tones();
      const place = turnedPlace(this.sought, before, now, isTurned);
      if (place && last && Object.keys(place).every(key => place[key] === last[key])) return { place, now };
      last = place;
    }
    return { place: null, now };
  }

  // They go from the picture too, seen twice: so they were Wink's, and they are not in the movie.
  async #seeThemGo({ place, isTurned }) {
    let times = 0;
    for (let look = 0; look < LAST_LOOKS && times < 2; look++) {
      await this.#pause(50);
      times = this.#areGone(place, isTurned) ? times + 1 : 0;
    }
    return times === 2;
  }

  #areGone({ x, y, width, height }, isTurned) {
    const now = this.#tones(x, y, width, height);
    const shares = shareOfEach(this.white, width, height, isTurned, (x, y, tone) => now[y * width + x] === tone);
    return shares.some(share => share < 0.5);
  }

  #tones(x = 0, y = 0, width = this.sought.width, height = this.sought.height) {
    this.#context.drawImage(this.video, 0, 0, this.sought.width, this.sought.height);
    return tonesOf(this.#context, x, y, width, height);
  }

  // Hidden, this page draws nothing, and its clock slows down: Chrome goes to the tab that was chosen, when it is another.
  async #pause(milliseconds) {
    await wait(milliseconds);
    const isResized = this.video.videoWidth !== this.shared.width || this.video.videoHeight !== this.shared.height;
    if (requestingScreen !== this.ticket || document.hidden || isResized) throw LOST;
  }
}
