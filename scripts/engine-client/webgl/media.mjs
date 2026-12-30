// Unity owns the crop and supplies bottom-up RGBA frames. No desktop or tab capture.
import { sealedSize } from "wink-web/transport/limits.mjs";
import { liveWebMSeconds } from "wink-web/transport/webm-duration.mjs";
import { StreamRecording, recordableType, resumeCapture, speechTracks } from "./media-recorder.js";

// The WebGL bundle routes the recorder's share.js dependency here, without the DOM overlay.
export function releaseTracks(...streams) {
  for (const stream of streams)
    for (const track of stream?.getTracks() ?? []) {
      if (track.readyState !== "ended") track.stop();
      const release = speechTracks.get(track);
      speechTracks.delete(track);
      release?.();
    }
}

const voiceTypes = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm"];
const movieTypes = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"];

// The audio render thread, not Unity's frame loop, owns the 80 ms clock.
// Publish levels only. The output stays silent.
const meterCode = `
class WinkMeter extends AudioWorkletProcessor {
  constructor() {
    super();
    this.count = this.sum = 0;
    this.window = Math.round(sampleRate * .08);
  }
  process(inputs) {
    const channel = inputs[0][0];
    if (channel) for (const value of channel) {
      this.sum += value * value;
      if (++this.count === this.window) {
        const db = 10 * Math.log10(Math.max(1e-10, this.sum / this.count));
        this.port.postMessage(Math.max(50, Math.min(1000, Math.trunc((db + 50) * 1000 / 45))));
        this.count = this.sum = 0;
      }
    }
    return true;
  }
}
registerProcessor("wink-meter", WinkMeter);`;

export function createMedia(_canvas, onPreviewClosed) {
  let active, viewer, canPadVoice;
  const Context = window.AudioContext || window.webkitAudioContext;
  const canSpeak = () =>
    !!(window.isSecureContext && navigator.mediaDevices?.getUserMedia && Context && window.AudioWorkletNode && recordableType(voiceTypes));
  const canFilm = () => !!(window.HTMLCanvasElement?.prototype.captureStream && recordableType(movieTypes));

  function release(job) {
    clearTimeout(job.timeout);
    clearTimeout(job.inputLimit);
    clearTimeout(job.flush);
    job.cancelProbe?.();
    closeMeter(job);
    if (job.clockChanged) job.context?.removeEventListener("statechange", job.clockChanged);
    job.context?.close().catch(() => {});
    job.context = null;
    releaseTracks(job.stream, job.mic);
    job.stream = job.mic = null;
  }

  function cancel(video) {
    if (active?.video !== video) return;
    const job = active;
    active = null;
    job.recording?.stop();
    release(job);
  }

  function fail(job) {
    if (active !== job || job.failed) return;
    job.failed = true;
    job.recording?.stop();
    release(job);
  }

  // Prepare the clock and the meter after the recording gesture, before a
  // microphone can start delivering samples. Both branches use the same clock.
  async function prepareVoice(job) {
    const context = (job.context = new Context({ sampleRate: 16000 }));
    const url = URL.createObjectURL(new Blob([meterCode], { type: "text/javascript" }));
    try {
      await Promise.all([resumeCapture(context), context.audioWorklet.addModule(url)]);
    } finally {
      URL.revokeObjectURL(url);
    }
    if (active !== job || job.failed) return;
    job.clockChanged = () => {
      if (context.state !== "running") fail(job);
    };
    context.addEventListener("statechange", job.clockChanged);
    requireClock(job);
    if (canPadVoice === undefined) {
      const supported = await checkEncoder(job);
      if (active !== job || job.failed) return;
      canPadVoice = supported;
    }
    requireClock(job);
    const meter = (job.meter = new AudioWorkletNode(context, "wink-meter"));
    meter.onprocessorerror = () => fail(job);
    meter.port.onmessage = ({ data }) => {
      if (active !== job || job.failed || job.finishing || job.inputEnded) return;
      job.latest = data;
      if (job.levels.length === 64) job.levels.shift();
      job.levels.push(data);
    };
  }

  function requireClock(job) {
    if (job.context.state !== "running") throw Error("No capture clock");
  }

  function recordVoice(job) {
    const { context, mic, meter } = job;
    const type = recordableType(voiceTypes);
    let source = context.createMediaStreamSource(mic);
    // A recorder outside the checked profile can still use its native track.
    job.stream = mic;
    if (context.sampleRate === 16000) {
      let output;
      try {
        output = context.createMediaStreamDestination();
        output.channelCount = 1;
        const [track] = output.stream.getAudioTracks();
        if (!track || track.readyState !== "live") throw Error("No resampled track");
        job.opus = !canPadVoice && type === voiceTypes[2];
        if (canPadVoice || job.opus) {
          // A busy main thread can miss the timer. Bound the actual samples
          // on the render thread, before both the delay and the meter.
          const gate = context.createGain();
          job.inputStart = context.currentTime;
          job.cutoff = scheduleVoiceCutoff(gate.gain, job.inputStart);
          source = source.connect(gate);
          if (job.opus) source.connect(output);
          else {
            const delay = context.createDelay(1);
            delay.delayTime.value = voiceLeadMs / 1000;
            source.connect(delay).connect(output);
            job.padded = true;
          }
          // Keep the destination clock ticking after the microphone is stopped.
          const silence = context.createConstantSource();
          silence.offset.value = 0;
          silence.connect(output);
          silence.start();
        } else source.connect(output);
        speechTracks.set(track, () => releaseTracks(mic));
        job.stream = output.stream;
      } catch (error) {
        releaseTracks(output?.stream);
        if (canPadVoice || job.opus) throw error;
      }
    }
    start(job, type);
    if (job.padded || job.opus) {
      // Match the source cutoff of StreamRecording, including its 150 ms stop margin.
      job.inputLimit = setTimeout(() => endVoice(job), voiceInputLimitMs);
    }
    source.connect(meter).connect(context.destination);
  }

  function endVoice(job) {
    if (active !== job || job.failed || job.inputEnded) return;
    clearTimeout(job.inputLimit);
    job.inputEnded = true;
    closeMeter(job);
    const now = job.context.currentTime;
    const end = Math.min(now, job.cutoff);
    job.inputMs = Math.round((end - job.inputStart) * 1000);
    releaseTracks(job.mic);
    job.mic = null;
    if (job.context.state !== "running" || (now < job.cutoff && performance.now() - job.recording.started > 60000)) return fail(job);
    // Timer latency after the gate counts towards the encoder drain. Check
    // the same clock before stopping so a slow render quantum cannot cut it short.
    // Opus only needs a short tail. Never rewrite its WebM container.
    const drain = job.opus ? opusFlushMs : voiceFlushMs + packetMs;
    const drained = end + drain / 1000;
    const deadline = performance.now() + drain + packetMs;
    function flush() {
      if (active !== job || job.failed || job.recording.ending) return;
      const left = Math.ceil((drained - job.context.currentTime) * 1000);
      if (left <= 0) job.recording.stop();
      else if (performance.now() >= deadline) fail(job);
      else job.flush = setTimeout(flush, Math.min(left, deadline - performance.now()));
    }
    flush();
  }

  async function listen(job) {
    if (!job.video) {
      await prepareVoice(job);
      if (active !== job || job.failed) return;
      requireClock(job);
    }
    const mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
    if (active !== job || job.failed) return releaseTracks(mic);
    job.mic = mic;
    if (!job.video) requireClock(job);
    const [track] = mic.getAudioTracks();
    if (!track || track.readyState !== "live") throw Error("No microphone input");
    track.addEventListener("ended", () => fail(job), { once: true });
    if (job.video) {
      // Canvas video runs on the browser clock. Keep its audio on the native
      // device clock too, as mixed-rate streams can truncate the soundtrack.
      job.stream.addTrack(track);
      job.ready = true;
    } else recordVoice(job);
  }

  function start(job, type = recordableType(movieTypes)) {
    clearTimeout(job.timeout);
    const maxBytes = job.video ? 8000000 : 1000000;
    job.recording = new StreamRecording(job.stream, {
      type,
      // Only local silence can run past the input limit. The exported movie
      // is independently bounded to one minute and one megabyte.
      // Allow two packets of clock skew for the local AAC encoder. WebM
      // gets only its tail, within the original stop margin.
      span: job.video ? 45000 : 60000 + (job.padded ? voiceFlushMs + 2 * packetMs : job.opus ? opusFlushMs : 0),
      slice: 500,
      maxBytes,
      complete(blob) {
        release(job);
        if (active !== job || job.failed) return;
        if (!blob?.size || blob.size > maxBytes || ((job.padded || job.opus) && !job.inputEnded)) return fail(job);
        job.ended = true;
        blob
          .arrayBuffer()
          .then(buffer => {
            if (active !== job || job.failed) return;
            const bytes = new Uint8Array(buffer);
            if (job.opus) {
              const seconds = liveWebMSeconds(bytes);
              check(seconds > 0 && seconds <= 60 && sealedSize(bytes.length) <= maxBytes);
            }
            job.result = job.padded ? exportVoice(bytes, job.inputMs) : bytes;
          })
          .catch(() => fail(job));
      },
    });
  }

  function begin(video, sound, width, height, fps) {
    if (active || (sound && !canSpeak()) || (video && !canFilm())) return 0;
    if (
      video &&
      (![width, height, fps].every(Number.isInteger) ||
        width < 32 ||
        height < 32 ||
        width > 4096 ||
        height > 4096 ||
        width * height > 4096 * 2160 ||
        fps < 1 ||
        fps > 60)
    )
      return 0;
    const job = (active = { video, width, height, levels: [], latest: 0, last: -1 });
    try {
      if (video) {
        const src = document.createElement("canvas");
        src.width = width;
        src.height = height;
        job.input = src.getContext("2d", { alpha: false });
        const output = document.createElement("canvas");
        const scale = Math.min(1, 1280 / Math.max(width, height));
        output.width = 2 * Math.floor((width * scale) / 2);
        output.height = 2 * Math.floor((height * scale) / 2);
        job.output = output.getContext("2d", { alpha: false });
        job.output.setTransform(1, 0, 0, -1, 0, output.height);
        job.stream = output.captureStream(fps);
      }
      if (sound) {
        job.timeout = setTimeout(() => fail(job), 10000);
        listen(job).catch(() => fail(job));
      } else job.ready = true;
      return 1;
    } catch {
      cancel(video);
      return 0;
    }
  }

  function frame(bytes, elapsed) {
    const job = active;
    if (
      !job?.video ||
      job.failed ||
      job.finishing ||
      !(bytes instanceof Uint8Array) ||
      bytes.length !== job.width * job.height * 4 ||
      elapsed < 0 ||
      elapsed > 45000
    )
      return -1;
    if (!job.ready || job.recording?.ending || job.ended || elapsed <= job.last) return 0;
    try {
      const data = new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      job.input.putImageData(new ImageData(data, job.width, job.height), 0, 0);
      const output = job.output;
      output.drawImage(job.input.canvas, 0, 0, output.canvas.width, output.canvas.height);
      // Start on the first rendered frame so permission latency and a blank canvas are never encoded.
      if (!job.recording) start(job);
      job.last = elapsed;
      return 1;
    } catch {
      fail(job);
      return -1;
    }
  }

  function finish(video) {
    const job = active;
    if (job?.video !== video || !job.recording || job.failed || job.finishing || (video && job.last < 0)) return 0;
    job.finishing = true;
    if (job.padded || job.opus) endVoice(job);
    else {
      job.recording.stop();
      release(job);
    }
    return 1;
  }

  function poll(video) {
    const job = active;
    if (job?.video !== video) return -1;
    if (!job.failed && !job.result) return 0;
    active = null;
    return job.failed ? -1 : job.result;
  }

  function level(next) {
    if (!active || active.video || active.failed) return -1;
    if (next && active.levels.length) return active.levels.shift();
    return active.inputEnded || active.ended || active.recording?.ending ? -2 : next ? 0 : active.latest;
  }

  function close() {
    if (!viewer) return;
    const { element, url } = viewer;
    viewer = null;
    try {
      element.pause();
      element.removeAttribute("src");
      element.load();
    } finally {
      URL.revokeObjectURL(url);
      onPreviewClosed?.();
    }
  }

  // Unity owns presentation and transport controls. Keep the decoder detached
  // so WebGL can read video frames without a second UI or changing focus.
  function preview(bytes, kind) {
    if (viewer || !bytes?.length || (kind !== 1 && kind !== 2)) return 0;
    const element = document.createElement(kind === 1 ? "audio" : "video");
    const type = (kind === 1 ? "audio/" : "video/") + (bytes[0] === 0x1a ? "webm" : "mp4");
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    try {
      element.preload = "auto";
      if (kind === 2) {
        element.playsInline = true;
        element.disablePictureInPicture = true;
      }
      element.src = url;
      element.load();
      viewer = { element, url };
      return 1;
    } catch {
      URL.revokeObjectURL(url);
      return 0;
    }
  }

  function dispose() {
    cancel(true);
    cancel(false);
    close();
  }
  window.addEventListener("pagehide", dispose);
  return {
    voice_available: () => +canSpeak(),
    voice_begin: () => begin(false, true),
    voice_level: () => level(false),
    voice_next_level: () => level(true),
    voice_finish: () => finish(false),
    voice_cancel: () => cancel(false),
    voice_poll: () => poll(false),
    video_available: () => +canFilm(),
    video_begin: (w, h, fps) => begin(true, false, w, h, fps),
    video_begin_with_voice: (w, h, fps) => begin(true, true, w, h, fps),
    video_frame: frame,
    video_finish: () => finish(true),
    video_poll: () => poll(true),
    video_cancel: () => cancel(true),
    preview,
    preview_element: () => viewer?.element ?? null,
    preview_close: close,
    dispose() {
      window.removeEventListener("pagehide", dispose);
      dispose();
    },
  };
}

function closeMeter(job) {
  if (!job.meter) return;
  job.meter.onprocessorerror = null;
  job.meter.port.close();
  job.meter.disconnect();
  job.meter = null;
}

// Probe this encoder once, on local silence after the gesture. An unknown
// recorder keeps its native path. Never export unvalidated padded output.
async function checkEncoder(job) {
  const { context } = job;
  if (context.sampleRate !== 16000 || recordableType(voiceTypes) !== voiceTypes[0]) return false;
  let destination, timer;
  try {
    destination = context.createMediaStreamDestination();
    destination.channelCount = 1;
    const silence = context.createConstantSource();
    silence.offset.value = 0;
    silence.connect(destination);
    silence.start();
    const recorder = new MediaRecorder(destination.stream, { mimeType: voiceTypes[0], audioBitsPerSecond: 16000 });
    const chunks = [];
    const blob = await new Promise(resolve => {
      job.cancelProbe = () => resolve(null);
      recorder.ondataavailable = ({ data }) => chunks.push(data);
      recorder.onerror = () => resolve(null);
      recorder.onstop = () => resolve(new Blob(chunks));
      recorder.start();
      timer = setTimeout(() => {
        try {
          recorder.stop();
        } catch {
          resolve(null);
        }
      }, voiceFlushMs - voiceLeadMs);
    });
    return !!blob?.size && blob.size <= 1000000 && supportsVoiceEdits(new Uint8Array(await blob.arrayBuffer()));
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    job.cancelProbe = null;
    releaseTracks(destination?.stream);
  }
}

// The recorder for this profile has one AAC-LC track at 16 kHz. A packet
// contains 1024 samples. Delay the input by three packets, then flush five
// more packets of silence after it. Never extend the microphone's lifetime.
const samples = 1024;
const rate = 16000;
const packetMs = (1000 * samples) / rate;
const leadPackets = 3;
const voiceInputLimitMs = 59850;
// Two 60 ms Opus packets fit inside the original 150 ms stop margin.
const opusFlushMs = 120;
const voiceLeadMs = leadPackets * packetMs;
const voiceFlushMs = voiceLeadMs + 5 * packetMs;

// The gate opens for exactly 59,850 ms of 16 kHz samples. Avoid rounding
// a sample boundary up to the next frame when the renderer takes a ceiling.
export function scheduleVoiceCutoff(gain, start) {
  const frame = Math.round(start * rate) + (voiceInputLimitMs * rate) / 1000;
  const cutoff = frame / rate;
  gain.setValueAtTime(0, cutoff * (1 - Number.EPSILON));
  return cutoff;
}

// Preserve two packets for encoder priming inside the existing stop margin.
// Only remove silence we deliberately put there. Do not guess codec latency.
const marginMs = 2 * packetMs;
const maxBytes = 1000000;
const maxPackets = Math.ceil((60000 + voiceFlushMs) / packetMs);
const view = data => new DataView(data.buffer, data.byteOffset, data.length);
const uint = (data, pos) => view(data).getUint32(pos);
const text = (data, pos) => String.fromCharCode(...data.subarray(pos, pos + 4));

function check(valid) {
  if (!valid) throw Error("Unexpected voice recording");
}

// Parse only the fragmented output we tested before opening this microphone.
// Enforce the shape at every level and reject extra tracks, edits or offsets.
function* boxes(data) {
  for (let pos = 0; pos < data.length; ) {
    const size = uint(data, pos);
    check(size >= 8 && size <= data.length - pos);
    yield [text(data, pos + 4), data.subarray(pos + 8, pos + size)];
    pos += size;
  }
}

function children(data, names) {
  const iterator = boxes(data);
  const items = names.split(" ").map(expected => {
    const part = iterator.next();
    check(!part.done && part.value[0] === expected);
    return part.value[1];
  });
  check(iterator.next().done);
  return items;
}

function readMovie(movie) {
  const [mvhd, track, extensions] = children(movie, "mvhd trak mvex");
  const [trex] = children(extensions, "trex");
  check(trex.length === 24 && uint(trex, 4) === 1 && uint(trex, 8) === 1);
  check(mvhd.length === 112 && uint(mvhd, 0) === 0x01000000 && uint(mvhd, 20) === 1000);
  const [tkhd, media] = children(track, "tkhd mdia");
  check(tkhd.length === 96 && uint(tkhd, 0) === 0x01000003 && uint(tkhd, 20) === 1);
  const [mdhd, handler, information] = children(media, "mdhd hdlr minf");
  check(mdhd.length === 36 && uint(mdhd, 0) === 0x01000000 && uint(mdhd, 20) === rate);
  check(handler.length >= 24 && text(handler, 8) === "soun");
  const [sound, reference, table] = children(information, "smhd dinf stbl");
  const [dref] = children(reference, "dref");
  check(sound.length === 8 && dref.length === 21 && uint(dref, 0) === 0 && uint(dref, 4) === 1);
  check(uint(dref, 8) === 13 && text(dref, 12) === "url " && uint(dref, 16) === 1 && dref[20] === 0);
  const [chunks, times, sizes, offsets, description] = children(table, "stsc stts stsz stco stsd");
  for (const empty of [chunks, times, offsets]) check(empty.length === 8 && uint(empty, 4) === 0);
  check(sizes.length === 12 && uint(sizes, 4) === 0 && uint(sizes, 8) === 0);
  check(uint(description, 0) === 0 && uint(description, 4) === 1);
  const [audio] = children(description.subarray(8), "mp4a");
  check(uint(audio, 4) === 1 && uint(audio, 16) === 0x00010010 && uint(audio, 24) === rate * 65536);
  const [bitrate, descriptor] = children(audio.subarray(28), "btrt esds");
  check(bitrate.length === 12 && descriptor.length === 37);
  // ES descriptor, AudioStream, DecoderSpecificInfo and AudioSpecificConfig.
  check(uint(descriptor, 0) === 0 && descriptor[4] === 3 && descriptor[8] === 28 && descriptor[12] === 4);
  check(descriptor[16] === 20 && descriptor[17] === 0x40 && descriptor[18] === 0x15);
  check(descriptor[30] === 5 && descriptor[34] === 2 && descriptor[35] === 0x14 && descriptor[36] === 8);
  for (const pos of [5, 13, 31]) check(descriptor[pos] === 128 && descriptor[pos + 1] === 128 && descriptor[pos + 2] === 128);
  return { mvhd, tkhd, mdhd, handler, sound, reference, description };
}

function readRun(fragment, data, sizes, sequence) {
  const [header, track] = children(fragment, "mfhd traf");
  check(header.length === 8 && uint(header, 0) === 0 && uint(header, 4) === sequence);
  const [flags, clock, run] = children(track, "tfhd tfdt trun");
  check(flags.length === 12 && uint(flags, 0) === 0x020020 && uint(flags, 4) === 1);
  check(clock.length === 12 && uint(clock, 0) === 0x01000000 && uint(clock, 4) === 0);
  check(Math.abs(uint(clock, 8) - sizes.length * samples) <= 2);
  const count = uint(run, 4);
  check(uint(run, 0) === 0x01000301 && count > 0 && sizes.length + count <= maxPackets);
  check(run.length === 12 + count * 8 && uint(run, 8) === fragment.length + 16);
  let length = 0;
  for (let i = 0; i < count; ++i) {
    // The browser rounds timestamps and adds up to 2 ms on the last packet.
    const duration = uint(run, 12 + 8 * i);
    const size = uint(run, 16 + 8 * i);
    check(Math.abs(duration - samples) <= (i === count - 1 ? 32 : 2));
    check(size > 0 && size <= data.length - length);
    length += size;
    sizes.push(size);
  }
  check(length === data.length);
}

function parse(bytes) {
  check(bytes instanceof Uint8Array && bytes.length <= maxBytes);
  const stream = boxes(bytes);
  const [type, brands] = stream.next().value;
  check(type === "ftyp" && brands.length === 28 && text(brands, 0) === "isom" && text(brands, 24) === "mp41");
  const [name, movie] = stream.next().value;
  check(name === "moov");
  const headers = readMovie(movie);
  const sizes = [];
  const chunks = [];
  for (const [kind, fragment] of stream) {
    const [label, data] = stream.next().value;
    check(kind === "moof" && label === "mdat");
    readRun(fragment, data, sizes, chunks.length + 1);
    chunks.push(data);
  }
  check(sizes.length);
  return { brands, headers, sizes, chunks };
}

// Called only on locally generated silence, before a microphone is requested.
export function supportsVoiceEdits(bytes) {
  try {
    parse(bytes);
    return true;
  } catch {
    return false;
  }
}

function words(...values) {
  const bytes = new Uint8Array(4 * values.length);
  const output = view(bytes);
  values.forEach((value, i) => output.setUint32(i * 4, value));
  return bytes;
}

function concat(parts) {
  const length = parts.reduce((n, item) => n + item.length, 0);
  check(length <= maxBytes);
  const joined = new Uint8Array(length);
  let pos = 0;
  for (const part of parts) {
    joined.set(part, pos);
    pos += part.length;
  }
  return joined;
}

function box(type, ...parts) {
  const bytes = concat([words(0, 0), ...parts]);
  view(bytes).setUint32(0, bytes.length);
  for (let i = 0; i < 4; ++i) bytes[4 + i] = type.charCodeAt(i);
  return bytes;
}

function timed(bytes, offset, duration) {
  const copy = new Uint8Array(bytes);
  view(copy).setBigUint64(offset, BigInt(duration));
  return copy;
}

// A plain MP4 index makes the presentation timeline authoritative for our
// duration reader. Keep every compressed packet byte-for-byte, in order.
export function exportVoice(bytes, usefulMs) {
  check(Number.isSafeInteger(usefulMs) && usefulMs > 0 && usefulMs + marginMs <= 60000);
  const { brands, headers, sizes, chunks } = parse(bytes);
  const { mvhd, tkhd, mdhd, handler, sound, reference, description } = headers;
  const count = sizes.length;
  const duration = usefulMs + marginMs;
  const offset = leadPackets * samples;
  check(count * samples >= offset + (duration * rate) / 1000);
  const expected = (usefulMs + voiceFlushMs) / packetMs;
  check(count >= Math.floor(expected) - 1 && count <= Math.ceil(expected) + 1);
  const type = box("ftyp", brands);
  const roll = 0x726f6c6c;
  const table = box(
    "stbl",
    box("stsd", description),
    box("stts", words(0, 1, count, samples)),
    box("stsc", words(0, 1, 1, count, 1)),
    box("stsz", words(0, 0, count, ...sizes)),
    box("stco", words(0, 1, type.length + 8)),
    // Roll recovery tells Apple readers to use our edit instead of discarding priming a second time.
    box("sgpd", words(0x01000000, roll, 2, 1), Uint8Array.of(255, 255)),
    box("sbgp", words(0, roll, 1, count, 1)),
  );
  const information = box("minf", box("smhd", sound), box("dinf", reference), table);
  const media = box("mdia", box("mdhd", timed(mdhd, 24, count * samples)), box("hdlr", handler), information);
  const edit = box("edts", box("elst", words(0, 1, duration, offset, 65536)));
  const track = box("trak", box("tkhd", timed(tkhd, 28, duration)), edit, media);
  return concat([type, box("mdat", ...chunks), box("moov", box("mvhd", timed(mvhd, 24, duration)), track)]);
}
