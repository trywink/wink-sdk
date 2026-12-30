// What a recording of the page is played with: «Play», the moment it is at, how long it is, and its voice note.
import { L, clock } from "./text.js";
import { ACCENT, INK_WIDTH } from "./theme.js";

const TAP_TIME = 0.45;

export function add(parent, tag, css) {
  const element = document.createElement(tag);
  element.style.cssText = css;
  parent.appendChild(element);
  return element;
}

// The strokes and the touches as they were at that moment.
export function drawInk(ctx, { width, height }, { strokes = [], taps = [] }, paths, position) {
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = ctx.fillStyle = ACCENT;
  ctx.lineWidth = INK_WIDTH;
  ctx.lineCap = ctx.lineJoin = "round";
  for (const path of paths) ctx.stroke(path);
  for (const line of strokes) {
    ctx.beginPath();
    for (const [x, y, at] of line) {
      if (at > position) break;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  for (const tap of taps) {
    const age = position - tap.t;
    if (age < 0 || age > TAP_TIME) continue;
    ctx.beginPath();
    ctx.arc(tap.x, tap.y, 12 + age * 26, 0, 2 * Math.PI);
    ctx.globalAlpha = 1 - age / TAP_TIME;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}

// Plays from 0 to `duration`, in seconds. `paint` draws a moment, and gives it within the recording.
export class Player {
  position = 0;
  isPlaying = false;
  // When it would have started to be now where it is.
  startedAt = 0;
  frame = 0;

  constructor(wrap, { duration, voice, paint, signal }) {
    Object.assign(this, { duration, paint, signal });
    const controls = add(wrap, "div", "display:flex;align-items:center;gap:8px;width:min(440px,calc(100vw - 32px));font:13px system-ui");
    this.button = add(controls, "button", "color:white;width:44px;height:44px;font-size:18px");
    this.button.onclick = () => (this.isPlaying ? this.pause() : this.play());
    this.slider = add(controls, "input", "flex:1;min-width:0;accent-color:var(--wk-accent)");
    Object.assign(this.slider, { type: "range", min: "0", max: duration, step: "any" });
    this.slider.setAttribute("aria-label", L("Recording"));
    this.slider.oninput = () => this.seek(this.slider.valueAsNumber);
    this.time = add(controls, "span", "font-variant-numeric:tabular-nums");
    if (voice) {
      this.audio = new Audio();
      this.audioURL = URL.createObjectURL(voice);
      this.audio.src = this.audioURL;
    }
    this.pause();
    this.show(0);
  }

  show(position) {
    this.position = this.paint(position);
    this.slider.value = this.position;
    this.time.textContent = clock(this.position) + " / " + clock(this.duration);
  }

  pause() {
    cancelAnimationFrame(this.frame);
    this.isPlaying = false;
    this.audio?.pause();
    this.button.textContent = "▶";
    this.button.setAttribute("aria-label", L("Play"));
  }

  play() {
    if (this.position >= this.duration) this.show(0);
    this.isPlaying = true;
    this.button.textContent = "Ⅱ";
    this.button.setAttribute("aria-label", L("Pause"));
    this.startedAt = performance.now() - this.position * 1000;
    if (this.audio) {
      this.audio.currentTime = this.position;
      this.audio.play().catch(() => {});
    }
    this.tick();
  }

  seek(position) {
    this.show(position);
    this.startedAt = performance.now() - this.position * 1000;
    if (this.audio) this.audio.currentTime = this.position;
  }

  // The voice note says the time while it sounds.
  tick() {
    if (!this.isPlaying || this.signal.aborted) return;
    const { audio } = this;
    const elapsed = (performance.now() - this.startedAt) / 1000;
    const isSounding = audio && !audio.paused && !audio.ended && !audio.error && audio.readyState >= 2;
    if (isSounding) this.startedAt = performance.now() - audio.currentTime * 1000;
    this.show(isSounding ? audio.currentTime : elapsed);
    if (this.position >= this.duration) this.pause();
    else this.frame = requestAnimationFrame(() => this.tick());
  }

  close() {
    cancelAnimationFrame(this.frame);
    if (!this.audio) return;
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
    URL.revokeObjectURL(this.audioURL);
  }
}
