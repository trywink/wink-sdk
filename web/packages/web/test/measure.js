// Exercise browser metadata on a real live WebM and a generated audio file.
// The canvas is synthetic. These checks do not request device permissions.
(async () => {
  const lines = [],
    out = document.getElementById("out");
  const check = (ok, label) => {
    if (!ok) throw Error(label);
    lines.push("PASS " + label);
  };
  let stream, drawing;
  try {
    const { measure, declarations } = await window.testMedia;
    const canvas = document.createElement("canvas"),
      ctx = canvas.getContext("2d");
    stream = canvas.captureStream(20);
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8" });
    const chunks = [];
    recorder.ondataavailable = e => chunks.push(e.data);
    const stopped = new Promise(resolve => (recorder.onstop = resolve));
    recorder.start(100);
    drawing = setInterval(() => {
      ctx.fillStyle = "hsl(" + (Date.now() % 360) + "deg 50% 50%)";
      ctx.fillRect(0, 0, 100, 100);
    }, 50);
    await new Promise(resolve => setTimeout(resolve, 750));
    recorder.stop();
    await stopped;
    const video = await measure(new Blob(chunks, { type: "video/webm" }));
    check(
      video.mediaType === "video" && video.seconds > 0 && video.seconds < 10,
      "MediaRecorder live WebM has a finite measured video duration",
    );

    function wav(samples) {
      const header = new DataView(new ArrayBuffer(44));
      const tag = (offset, text) =>
        [...text].forEach((ch, i) => {
          header.setUint8(offset + i, ch.charCodeAt(0));
        });
      tag(0, "RIFF");
      header.setUint32(4, samples + 36, true);
      tag(8, "WAVEfmt ");
      header.setUint32(16, 16, true);
      header.setUint16(20, 1, true);
      header.setUint16(22, 1, true);
      header.setUint32(24, 8000, true);
      header.setUint32(28, 8000, true);
      header.setUint16(32, 1, true);
      header.setUint16(34, 8, true);
      tag(36, "data");
      header.setUint32(40, samples, true);
      return new Blob([header, new Uint8Array(samples)], { type: "audio/wav" });
    }
    const audio = blob =>
      declarations({ attachments: [{ name: "voice.wav", contentType: blob.type }], recording: { duration: 1 } }, [["voice.wav", blob]]);
    const [atLimit] = await audio(wav(60 * 8000));
    check(
      atLimit.durationMs === 60000 && !atLimit.recording && atLimit.mediaType === "audio",
      "exactly 60s uses the audio bytes, not the manifest duration",
    );
    const over = await audio(wav(60 * 8000 + 8)).catch(e => e);
    check(over.status === 413 && over.code === "media_too_long", "60.001s is rejected");
    const bad = await audio(new Blob(["unreadable"], { type: "audio/wav" })).catch(e => e);
    check(bad.status === 400 && bad.code === "invalid_media", "unreadable media cannot use a caller's duration");
    lines.push("ALL PASSED (" + lines.length + " checks)");
  } catch (error) {
    lines.push("FAIL " + (error.stack || JSON.stringify(error)));
  } finally {
    clearInterval(drawing);
    stream?.getTracks().forEach(t => {
      t.stop();
    });
  }
  out.textContent = lines.join("\n");
  document.title = "done";
})();
