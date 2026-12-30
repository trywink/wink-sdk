import { c } from "@wink/config.js";
import { recordableType, StreamRecording } from "@wink/media-recorder.js";
import { begin, complete, recording, requestMic, requestingScreen } from "@wink/record.js";
import { releaseTracks } from "@wink/share.js";
import { measure } from "../../web/packages/web/transport/measure.mjs";
import { paintFrame } from "./capture.mjs";

const formats = ["video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];

export async function recordShared(job) {
  const { ticket, origin, area, view } = job;
  const wanted = () => requestingScreen === ticket && c.channel() === origin.channel;
  const picture = document.createElement("canvas");
  await paintFrame(picture, area, view, true);
  if (!wanted()) return;
  const mic = await requestMic(job);
  if (!wanted()) return releaseTracks(mic);
  const screen = (ticket.screen = picture.captureStream(10));
  const [track] = screen.getVideoTracks();
  const stream = new MediaStream([track, ...(mic?.getAudioTracks() ?? [])]);
  let timer;
  let failed = false;
  const release = () => {
    clearTimeout(timer);
    releaseTracks(screen, mic);
  };

  job.active = new StreamRecording(stream, {
    type: recordableType(formats),
    span: job.max,
    slice: 1000,
    maxBytes: job.allowed.video,
    async complete(blob) {
      release();
      if (failed || !blob) return complete(job, null);
      // A stalled encoder can yield just its first frame, even after seconds on the clock.
      // Let the same probe that checks an upload decide whether this is a playable recording.
      const media = await measure(blob).catch(() => null);
      if (media?.mediaType !== "video" || c.channel() !== origin.channel) return complete(job, null);
      const duration = media.seconds;
      if (!Number.isFinite(duration) || duration <= 0 || duration * 1000 > job.max) return complete(job, null);
      const name = blob.type === "video/mp4" ? "video.mp4" : "video.webm";
      complete(job, { kind: "video", view, recording: job.recordingOf("screen", duration), dur: duration, files: [[name, blob]] });
    },
  });
  const active = () => recording === job.active && !job.active.ending;
  const draw = async () => {
    if (!active()) return;
    try {
      await paintFrame(picture, area, view, true);
      if (!active()) return;
      track.requestFrame?.();
      timer = setTimeout(draw, 100);
    } catch {
      if (active()) {
        failed = true;
        job.active.stop();
      }
    }
  };
  job.active.afterStop = release;
  job.started = job.active.started;
  begin(job);
  draw();
}
