// The real recorder with a synthetic microphone: voice leaves at the iPhone's rate, not at the browser's own.
(async () => {
  const lines = [],
    out = document.getElementById("out");
  const check = (ok, label) => {
    if (!ok) throw Error(label);
    lines.push("PASS " + label);
    out.textContent = lines.join("\n");
  };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async (test, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (test()) return true;
    return false;
  };
  const Real = window.AudioContext,
    sent = [],
    mics = [],
    contexts = [];
  let native = false,
    stalled = false;
  window.AudioContext = class extends Real {
    constructor(options) {
      if (native && options?.sampleRate) throw new DOMException("unsupported", "NotSupportedError");
      super(options);
      if (stalled && options?.sampleRate) {
        Object.defineProperty(this, "currentTime", { value: 0.008 });
        this.setSinkId = () => new Promise(() => {});
      }
      contexts.push(this);
    }
  };
  // Noise through a moving filter fills the encoder as speech does. A plain tone would compress to nothing.
  Object.defineProperty(navigator, "mediaDevices", {
    value: {
      async getUserMedia() {
        const context = new Real({ sampleRate: 48000 }),
          to = context.createMediaStreamDestination();
        const noise = context.createBufferSource(),
          filter = context.createBiquadFilter(),
          turn = context.createOscillator(),
          depth = context.createGain();
        noise.buffer = context.createBuffer(1, 48000, 48000);
        noise.loop = true;
        const data = noise.buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() - 0.5;
        filter.type = "bandpass";
        filter.frequency.value = 900;
        turn.frequency.value = 3;
        depth.gain.value = 600;
        turn.connect(depth).connect(filter.frequency);
        noise.connect(filter).connect(to);
        noise.start();
        turn.start();
        await context.resume();
        mics.push(to.stream);
        return to.stream;
      },
    },
  });
  window.__testTransport = () => ({
    connect() {},
    async refresh() {
      return true;
    },
    async send(manifest, files) {
      sent.push({ manifest, files });
      return "accepted";
    },
  });
  async function note() {
    const root = document.getElementById("wink-root").shadowRoot,
      $ = sel => root.querySelector(sel),
      before = sent.length;
    $('[data-option="chat"]').click();
    await wait(100);
    $('[data-option="voice"]').click();
    if (!(await until(() => __state().voice))) throw Error("the voice note did not start");
    await wait(4000);
    $('[data-option="voice-send"]').click();
    if (!(await until(() => sent.length > before))) throw Error("the voice note was not sent");
    const { manifest, files } = sent.at(-1),
      blob = files.find(([name]) => name.startsWith("voice."))[1];
    const real = new Real(),
      length = await real.decodeAudioData(await blob.arrayBuffer());
    await real.close();
    let peak = 0;
    for (const x of length.getChannelData(0)) peak = Math.max(peak, Math.abs(x));
    return { rate: (blob.size * 8) / length.duration, seconds: length.duration, peak, manifest };
  }
  try {
    localStorage.clear();
    Wink.fonts = false;
    Wink.channel = () => "demo";
    await Wink.start({ channels: { demo: {} } });
    await wait(100);
    const voice = await note();
    lines.push(`# ${Math.round(voice.rate / 1000)} kbit/s for ${voice.seconds.toFixed(1)} s`);
    check(voice.rate < 26000, "a voice note leaves near 16 kbit/s");
    check(voice.seconds > 3 && voice.peak > 0.01, "the whole note is there and is not silence");
    check(
      mics.every(m => m.getTracks().every(t => t.readyState === "ended")),
      "the microphone is released",
    );
    check(await until(() => contexts.every(c => c.state === "closed")), "no audio context stays open");
    stalled = true;
    const fallback = await note();
    check(fallback.rate > 40000 && fallback.peak > 0.01, "a stuck output switch falls back to the original microphone");
    check(await until(() => contexts.every(c => c.state === "closed")), "the stalled audio context is closed");
    stalled = false;
    native = true;
    const plain = await note();
    lines.push(`# ${Math.round(plain.rate / 1000)} kbit/s without resampling`);
    check(plain.rate > 40000 && plain.rate < 90000 && plain.peak > 0.01, "a browser that cannot resample still records, at 64 kbit/s");
    check(
      mics.every(m => m.getTracks().every(t => t.readyState === "ended")),
      "its microphone is released too",
    );
    lines.push("ALL PASSED (" + lines.filter(l => l.startsWith("PASS")).length + " checks)");
  } catch (error) {
    lines.push("FAIL " + (error.stack || error));
  }
  out.textContent = lines.join("\n");
  document.title = "done";
})();
