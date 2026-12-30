// The waveform of a voice note (SPECS.md «Dictating»).
import { ACCENT, token } from "./theme.js";

// Bars 3 wide every 6, 6–28 high, radius 1.5; the big one, the card's voice note, 4 wide every 8, and 8 to the full height
// less 8.
function measuresOf(height) {
  return height > 40 ? { width: 4, lowest: 8, highest: height - 8 } : { width: 3, lowest: 6, highest: height - 4 };
}

// What was heard in accent (the newest on the right, the oldest scrolling away), the bars still to come in surface2.
export function drawWave({ wave, bars, peak }) {
  const width = wave.clientWidth;
  const height = wave.clientHeight;
  if (!width || !height) return;
  const context = contextOf(wave, width, height);
  const bar = measuresOf(height);
  const step = bar.width * 2;
  // As many bars as fit (up to a small gap before the time; more bars, never wider ones), the last one ending at the right
  // edge.
  const slots = Math.max(1, Math.floor((width + step - bar.width) / step));
  const left = Math.floor(width - (slots * step - (step - bar.width)));
  const heard = bars.concat([peak]).slice(-slots);
  const later = token("--wk-surface-2");
  for (let index = 0; index < slots; index++) {
    const isHeard = index < heard.length;
    const barHeight = isHeard ? bar.lowest + Math.min(1, heard[index]) * (bar.highest - bar.lowest) : bar.lowest;
    context.fillStyle = isHeard ? ACCENT : later;
    context.beginPath();
    const box = [left + index * step, height / 2 - barHeight / 2, bar.width, barHeight];
    if (context.roundRect) context.roundRect(...box, bar.width / 2);
    else context.rect(...box);
    context.fill();
  }
}

// Cleared, at the resolution of the screen.
function contextOf(wave, width, height) {
  const scale = devicePixelRatio || 1;
  if (wave.width !== Math.round(width * scale) || wave.height !== Math.round(height * scale)) {
    wave.width = Math.round(width * scale);
    wave.height = Math.round(height * scale);
  }
  const context = wave.getContext("2d");
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, width, height);
  return context;
}
