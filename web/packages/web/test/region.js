// Feed a known 640x360 surface into the real canvas and MediaRecorder path.
// Only the central green region may reach the recording.
(async () => {
  const out = document.getElementById("out");
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async predicate => {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await wait(50);
    }
    throw Error("region capture timed out");
  };
  const src = document.createElement("canvas");
  src.width = 640;
  src.height = 360;
  const ctx = src.getContext("2d");
  const timer = setInterval(() => {
    ctx.fillStyle = "red";
    ctx.fillRect(0, 0, 640, 360);
    ctx.fillStyle = "lime";
    ctx.fillRect(130, 70, 380, 220);
  }, 33);
  try {
    let source,
      sent,
      asked = 0;
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getDisplayMedia: async () => {
          asked++;
          source = src.captureStream(24);
          source.getVideoTracks()[0].getSettings = () => ({ displaySurface: "window" });
          return source;
        },
      },
    });
    window.__testTransport = () => ({
      connect() {},
      async refresh() {
        return true;
      },
      async send(manifest, files) {
        sent = { manifest, files };
        return "accepted";
      },
    });
    Wink.fonts = false;
    await Wink.start({ channels: { demo: {} } });
    const root = document.getElementById("wink-root").shadowRoot;
    const $ = sel => root.querySelector(sel);
    const tap = id => $('[data-option="' + id + '"]').click();
    function drag(el) {
      const b = el.getBoundingClientRect();
      el.setPointerCapture = () => {};
      for (const [name, n] of [
        ["pointerdown", 0.25],
        ["pointermove", 0.75],
        ["pointerup", 0.75],
      ])
        el.dispatchEvent(
          new PointerEvent(name, { bubbles: true, isPrimary: true, clientX: b.left + n * b.width, clientY: b.top + n * b.height }),
        );
    }
    await wait(100);
    for (const time of ["first", "second"]) {
      sent = null;
      tap("record");
      drag($(".zonepick"));
      await until(() => $(".crop-picker canvas"));
      const still = $(".crop-picker canvas");
      const confirm = $(".crop-picker .primary");
      const frame = still.nextElementSibling;
      const b = still.getBoundingClientRect();
      still.setPointerCapture = () => {};
      const fire = (type, n, options = {}) =>
        still.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            isPrimary: true,
            pointerId: 7,
            clientX: b.left + n * b.width,
            clientY: b.top + n * b.height,
            ...options,
          }),
        );
      for (const type of ["pointercancel", "lostpointercapture", "pointerdown", "pointerup"]) {
        fire("pointerdown", 0.25);
        fire("pointerup", 0.75);
        if (confirm.disabled) throw Error("a release with no move must mark a valid area");
        fire("pointerdown", 0.25);
        fire("pointermove", 0.75);
        if (!confirm.disabled || frame.hidden) throw Error("a preview cannot be confirmed before release");
        if (type === "pointerdown") fire(type, 0.5, { isPrimary: false, pointerId: 8 });
        else fire(type, 0.25);
        fire("pointerup", 0.75);
        if (!confirm.disabled || !frame.hidden) throw Error("stale region after " + type);
      }
      fire("pointerdown", 0.25, { button: 2 });
      fire("pointerup", 0.75);
      if (!confirm.disabled) throw Error("auxiliary selection");
      fire("pointerdown", 0.25);
      fire("pointermove", 0.5);
      fire("pointerup", 0.9, { pointerId: 8 });
      if (!confirm.disabled) throw Error("another pointer committed a region");
      fire("pointerup", 0.75);
      fire("lostpointercapture", 0.75);
      if (confirm.disabled || frame.hidden || Math.abs(parseFloat(frame.style.width) - 50) > 0.1)
        throw Error("the release determines the final region");
      $(".crop-picker .primary").click();
      await until(() => __state().recording);
      await wait(900);
      $(".pill").click();
      await until(() => __state().composing);
      tap("send");
      await until(() => sent);
      if (sent.manifest.recording.zone || sent.files.length !== 1) throw Error("uncropped source or double crop");
      // This page is not in it: it may be another window, so it ends with its recording.
      if (asked !== (time === "first" ? 1 : 2) || source.active)
        throw Error("the " + time + " recording: asked " + asked + " times, and " + (source.active ? "kept" : "let go"));
    }
    const movie = document.createElement("video");
    movie.src = URL.createObjectURL(sent.files[0][1]);
    movie.muted = movie.playsInline = true;
    await movie.play();
    if (Math.abs(movie.videoWidth - 320) > 4 || Math.abs(movie.videoHeight - 180) > 4) throw Error("wrong output dimensions");
    const sample = document.createElement("canvas").getContext("2d");
    sample.drawImage(movie, 0, 0, 16, 16);
    const pixels = sample.getImageData(0, 0, 16, 16).data;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 40 || pixels[i + 1] < 200) throw Error("outside pixels in recording");
    URL.revokeObjectURL(movie.src);
    // Closing what shows it lets it go too, and the next recording asks again.
    tap("record");
    drag($(".zonepick"));
    await until(() => $(".crop-picker canvas"));
    $(".crop-picker .x").click();
    await wait(100);
    if (asked !== 3 || source.active || __state().recording) throw Error("a window that is not the one stayed shared");
    tap("record");
    drag($(".zonepick"));
    await until(() => $(".crop-picker canvas"));
    if (asked !== 4) throw Error("it did not ask again");
    $(".crop-picker .x").click();
    out.textContent = "ALL PASSED (1 region capture check)";
  } catch (e) {
    out.textContent = "FAIL " + e.stack;
  } finally {
    clearInterval(timer);
    document.title = "done";
  }
})();
