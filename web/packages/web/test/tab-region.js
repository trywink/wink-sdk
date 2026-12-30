// An area recorded from the tab as Chrome really captures it: nothing of the capture is faked (run.mjs accepts the
// prompt). Chrome sharpens a cropped tab just after the crop, so its size changes, and H.264 in an MP4 keeps one size:
// everything after the change would be broken. The movie has to play to its end and hold the area alone. Chrome asks once:
// what it shares serves every recording after it, another area or the whole tab, and which was first does not matter.
(async () => {
  const out = document.getElementById("out"),
    lines = [];
  const check = (ok, label) => {
    if (!ok) throw Error(label);
    lines.push("PASS " + label);
  };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async (predicate, label, times = 160) => {
    for (let i = 0; i < times; i++) {
      if (predicate()) return;
      await wait(50);
    }
    throw Error(label + " " + JSON.stringify({ ...__state(), active: navigator.userActivation?.isActive, seen: document.visibilityState }));
  };
  document.body.style.cssText = "margin:0;background:red";
  const green = document.createElement("div"),
    count = document.createElement("p");
  green.style.cssText = "position:fixed;left:40px;top:40px;width:420px;height:320px;background:lime;color:blue;font:24px sans-serif";
  green.append(count);
  document.body.append(green);
  let n = 0;
  const moving = setInterval(() => {
    count.textContent = "moving " + n++;
  }, 100);
  try {
    let sent;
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
    const share = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
    let asked = 0,
      times = 1,
      shared,
      squares = false;
    navigator.mediaDevices.getDisplayMedia = async options => {
      asked++;
      return (shared = await share(options));
    };
    const drawing = setInterval(() => {
      squares ||= [...$(".stage").children].some(node => node.style.zIndex === "2147483647");
    }, 20);
    await wait(300);
    for (const [name, area, ended] of [
      ["this same tab", [80, 60, 380, 260]],
      ["another area", [60, 120, 220, 320]],
      ["the whole tab", null],
      ["an area after it", [80, 60, 380, 260]],
      ["the whole tab first", null, "ended"],
      ["an area after that", [80, 60, 380, 260]],
      ["the whole tab again", null],
    ]) {
      sent = null;
      if (ended) {
        for (const track of shared.getTracks()) {
          track.stop();
          track.dispatchEvent(new Event("ended"));
        }
        times++;
      }
      tap("record");
      const picker = $(".zonepick");
      picker.setPointerCapture = () => {};
      if (area)
        for (const [type, x, y] of [
          ["pointerdown", area[0], area[1]],
          ["pointermove", area[2], area[3]],
          ["pointerup", area[2], area[3]],
        ])
          picker.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, clientX: x, clientY: y }));
      else tap("zone-whole");
      await until(() => __state().recording || !$(".record-error").hidden || $(".crop-picker"), name + ": it never started");
      check(__state().recording && !$(".crop-picker"), name + ": what was marked is recorded, and not asked for again");
      check(asked === times, name + ": Chrome has asked once" + (times > 1 ? " more" : ""));
      if (area) {
        const ring = $(".recframe").getBoundingClientRect(),
          line = parseFloat(getComputedStyle($(".recframe")).borderTopWidth);
        const gap = Math.min(
          area[0] - ring.left - line,
          area[1] - ring.top - line,
          ring.right - line - area[2],
          ring.bottom - line - area[3],
        );
        check(!$(".recframe").hidden && gap >= 2, name + ": Wink's frame keeps off it (" + gap + " px), however the picture is scaled");
      }
      await wait(2000);
      $(".pill").click();
      await until(() => __state().composing, name + ": no card after stopping");
      tap("send");
      await until(() => sent, name + ": nothing was sent");
      const movie = document.createElement("video");
      movie.muted = movie.playsInline = true;
      movie.src = URL.createObjectURL(sent.files[0][1]);
      movie.style.cssText = "position:fixed;left:0;bottom:0;width:60px";
      document.body.append(movie);
      movie.play().catch(() => {});
      await until(() => movie.ended || movie.error, name + ": the movie did not reach its end");
      check(!movie.error, name + ": the movie plays to its end" + (movie.error ? ": " + movie.error.message : ""));
      const shape = movie.videoWidth / movie.videoHeight;
      if (area)
        check(
          Math.abs(shape - (area[2] - area[0]) / (area[3] - area[1])) < 0.05,
          name + ": with its shape (" + movie.videoWidth + "×" + movie.videoHeight + ")",
        );
      const sample = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      sample.drawImage(movie, 0, 0, 40, 40);
      const pixels = sample.getImageData(0, 0, 40, 40).data;
      let red = 0;
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 150 && pixels[i + 1] < 100) red++;
      check(
        area ? red === 0 : red > 400,
        name + (area ? ": and nothing from outside it" : ": all of it, and not the last area (" + red + " of 1600)"),
      );
      check(!sent.manifest.recording.zone, name + ": already cut: the host is not told to cut it again");
      movie.remove();
    }
    clearInterval(drawing);
    check(!squares, "it is known by what Chrome cuts, with nothing drawn on the page");
    // Another tab chosen by mistake: Chrome refuses to cut it, and goes to it. It is recorded, and the browser asks again for
    // the next one. An area is marked again on it.
    const front = async () => {
      document.title = "beside";
      await until(() => document.title === "opened" && !document.hidden, "this tab is not in front", 400);
    };
    navigator.mediaDevices.getDisplayMedia = async () => {
      asked++;
      return (shared = await share({ video: true }));
    };
    for (const track of shared.getTracks()) {
      track.stop();
      track.dispatchEvent(new Event("ended"));
    }
    for (const name of ["another tab", "another tab again"]) {
      const before = asked;
      let chosen;
      sent = null;
      await front();
      shared = null;
      tap("record");
      tap("zone-whole");
      await until(() => shared, name + ": Chrome gave nothing", 400);
      chosen = performance.now();
      await until(() => __state().recording, name + ": it never started", 400);
      const took = Math.round(performance.now() - chosen);
      check(asked === before + 1 && took < 4000, name + ": it is recorded " + took + " ms after it was chosen, and Chrome asked");
      await wait(1500);
      await front();
      $(".pill").click();
      await until(() => __state().composing, name + ": no card after stopping");
      tap("send");
      await until(() => sent, name + ": nothing was sent");
      const movie = document.createElement("video"),
        sample = document.createElement("canvas").getContext("2d");
      movie.muted = true;
      movie.src = URL.createObjectURL(sent.files[0][1]);
      await movie.play();
      await until(() => movie.ended, name + ": the movie did not reach its end");
      sample.drawImage(movie, 0, 0, 10, 10);
      const [r, g, b] = sample.getImageData(5, 5, 1, 1).data;
      check(b > 150 && r < 80, name + ": and it is what was chosen (" + [r, g, b] + ")");
    }
    shared = null;
    tap("record");
    $(".zonepick").setPointerCapture = () => {};
    for (const [type, x, y] of [
      ["pointerdown", 80, 60],
      ["pointermove", 380, 260],
      ["pointerup", 380, 260],
    ])
      $(".zonepick").dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, clientX: x, clientY: y }));
    await until(() => shared, "an area of another tab: Chrome gave nothing", 400);
    const chosen = performance.now();
    await until(() => $(".crop-picker") || __state().recording, "an area of another tab: nothing happened", 400);
    const took = Math.round(performance.now() - chosen);
    check($(".crop-picker") && took < 6000, "an area of another tab is marked again on it, " + took + " ms after");
    $(".crop-picker .x").click();
    out.textContent = lines.join("\n") + "\nALL PASSED (" + lines.length + " tab area checks)";
  } catch (e) {
    out.textContent = lines.join("\n") + "\nFAIL " + e.stack;
  } finally {
    clearInterval(moving);
    document.title = "done";
  }
})();
