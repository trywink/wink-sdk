// A recording of the page has no video container. The timeline and HTML frames are
// one recording. Validate the duration from the timeline itself. A separate
// voice track always gets its own measured duration and allowance.
import { invalidMedia, milliseconds } from "./limits.mjs";

// In milliseconds. `frames`: the names of the frames that travel with it, each of them once in the timeline.
export async function pageDuration(files, frames, recording, limits) {
  const timeline = await timelineOf(files);
  const durationMs = milliseconds(timeline?.duration, limits.videoSeconds);
  const hasAllFrames = Array.isArray(timeline.frames) && frames.size > 0 && timeline.frames.length === frames.size;
  if (timeline.duration !== recording.duration || !hasAllFrames) throw invalidMedia();
  const isWithin = time => Number.isFinite(time) && time >= 0 && time <= timeline.duration;
  const left = new Set(frames);
  const isRight =
    timeline.frames.every(frame => left.delete(frame?.file) && isWithin(frame.t)) &&
    [timeline.scroll, timeline.taps].every(events => isListOf(events, event => isWithin(event?.t))) &&
    isListOf(timeline.strokes, stroke => Array.isArray(stroke) && stroke.every(point => Array.isArray(point) && isWithin(point[2])));
  if (!isRight) throw invalidMedia();
  return durationMs;
}

const isListOf = (values, isRight) => values === undefined || (Array.isArray(values) && values.every(isRight));

async function timelineOf(files) {
  try {
    return JSON.parse(await files.get("timeline.json").text());
  } catch {
    throw invalidMedia();
  }
}
