// A phone's browser cannot share its screen, so it records the page (docs/PROTOCOL.md#attachments). An area marked there is
// recorded too: the manifest carries it and the host cuts the movie. Marked, chosen, and never refused.
(async () => {
  const out = document.getElementById("out"),
    lines = [];
  const check = (ok, label) => {
    if (!ok) throw Error(label);
    lines.push("PASS " + label);
  };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async (predicate, label) => {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await wait(50);
    }
    throw Error(label);
  };
  try {
    // A microphone that says nothing: headless Chrome keeps an AudioContext suspended, so its recorder would be empty.
    window.MediaRecorder = class {
      static isTypeSupported(type) {
        return type.startsWith("audio/webm");
      }
      constructor(_stream, options) {
        this.mimeType = options.mimeType;
      }
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        setTimeout(() => {
          this.ondataavailable({ data: new Blob(["voice"]) });
          this.onstop();
        });
      }
    };
    let refused = false;
    const mic = () => new MediaStream([new AudioContext().createMediaStreamDestination().stream.getAudioTracks()[0]]);
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getUserMedia: async () => {
          if (refused) throw new DOMException("", "NotAllowedError");
          return mic();
        },
      },
    });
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
    const opt = id => $('[data-option="' + id + '"]'),
      tap = id => opt(id).click();
    await wait(100);
    // As Capture asks it: letting go of an area records it, a tap the whole page, and a line is marked again.
    const drag = (...points) =>
      points.forEach(([x, y], i) => {
        $(".zonepick").dispatchEvent(
          new PointerEvent(i === 0 ? "pointerdown" : i === points.length - 1 ? "pointerup" : "pointermove", {
            bubbles: true,
            isPrimary: true,
            clientX: x,
            clientY: y,
          }),
        );
      });
    const asking = () => !$(".zonepick").hidden,
      box = () => $(".zonepick .rect");
    $(".zonepick").setPointerCapture = () => {};
    const ignored = mode => {
      const fire = (type, options = {}) =>
        $(".zonepick").dispatchEvent(
          new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 7, clientX: 80, clientY: 90, ...options }),
        );
      for (const options of [
        { pointerType: "mouse", button: 2 },
        { pointerType: "mouse", button: 1 },
        { pointerType: "pen", button: 2 },
        { pointerType: "touch", isPrimary: false },
      ]) {
        fire("pointerdown", options);
        fire("pointerup", options);
        check(asking() && box().hidden && !__state().recording && !__state().composing, mode + " ignores auxiliary input");
      }
      for (const type of ["pointercancel", "lostpointercapture", "pointerdown", "pointermove"]) {
        fire("pointerdown");
        if (type === "pointerdown") fire(type, { pointerType: "touch", isPrimary: false, pointerId: 8 });
        else if (type === "pointermove") fire(type, { buttons: 3 });
        else fire(type);
        fire("pointerup");
        check(asking() && box().hidden && !__state().recording && !__state().composing, mode + " cancels " + type);
      }
    };
    tap("record");
    ignored("Record");
    const said = $(".zonepick .lab").textContent;
    check(
      asking() && box().hidden && getComputedStyle($(".dock")).visibility === "hidden",
      "Record asks what to take, with nothing else in sight",
    );
    for (const [type, x, y] of [
      ["pointerdown", 20, 30],
      ["pointermove", 120, 130],
    ])
      $(".zonepick").dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, clientX: x, clientY: y }));
    check(!box().hidden && !__state().recording, "the area is seen as it is marked");
    drag([20, 30], [30, 34], [30, 34]);
    check(asking() && box().hidden && !__state().recording, "a line records nothing: it is marked again");
    drag([20, 30], [180, 190], [20, 30]);
    check(asking() && box().hidden && !__state().recording, "a drag back to the start never records the whole page");
    tap("zone-cancel");
    check(!asking() && getComputedStyle($(".dock")).visibility === "visible", "cancelled, the bar is back");
    if (!$(".dock.open")) tap("mark");
    tap("capture");
    ignored("Capture");
    check(getComputedStyle($(".dock")).opacity === "0", "nor is the bar in sight for Capture, open as it was");
    check($(".zonepick .lab").textContent === said && !opt("zone-whole").hidden, "Capture asks it with the same words and buttons");
    tap("zone-cancel");
    for (const mode of ["silent", "voice", null]) {
      const name = mode === null ? "the whole page" : "an area, " + (mode === "silent" ? "the microphone refused" : "with the microphone");
      sent = null;
      refused = mode === "silent";
      tap("record");
      const picker = $(".zonepick");
      picker.setPointerCapture = () => {};
      if (mode) {
        for (const [type, x, y] of [
          ["pointerdown", 40, 60],
          ["pointermove", 240, 210],
          ["pointerup", 240, 210],
        ])
          picker.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, clientX: x, clientY: y }));
      } else drag([90, 90], [90, 90]);
      await until(
        () => __state().recording,
        name + ": it never started. " + ($(".record-error").hidden ? "" : $(".record-error").textContent),
      );
      const frame = $(".recframe");
      check(
        frame.hidden === !mode && (!mode || frame.getBoundingClientRect().width >= 200),
        name + ": the page shows what is being recorded",
      );
      await wait(700);
      $(".pill").click();
      await until(() => __state().composing, name + ": no card after stopping");
      tap("send");
      await until(() => sent, name + ": nothing was sent");
      const { recording } = sent.manifest,
        names = sent.files.map(([file]) => file);
      check(
        recording.kind === "page" && names.includes("timeline.json") && names.includes("frame-0001.html"),
        name + ": it goes as a page",
      );
      check(
        JSON.stringify(recording.zone) === (mode ? '{"x":40,"y":60,"width":200,"height":150}' : undefined),
        name + ": with the area marked, or none",
      );
      check(names.some(file => file.startsWith("voice.")) === (mode !== "silent"), name + ": with its voice unless it was refused");
    }
    // Chrome on Android keeps 100vh at its largest size while the address bar takes part of the screen.
    const ink = $("canvas.ink"),
      height = Object.getOwnPropertyDescriptor(window, "innerHeight");
    try {
      Object.defineProperty(window, "innerHeight", { configurable: true, value: innerHeight - 56 });
      window.dispatchEvent(new Event("resize"));
      check(
        ink.height === Math.round(innerHeight * devicePixelRatio) && ink.getBoundingClientRect().height === innerHeight,
        "drawing stays under the pointer with the address bar visible",
      );
    } finally {
      Object.defineProperty(window, "innerHeight", height);
      window.dispatchEvent(new Event("resize"));
    }
    check(ink.getBoundingClientRect().height === innerHeight, "drawing grows with the page when the address bar hides");
    // The page as it is: its direction and its theme on its own html and body, and a scrollbar that takes room.
    document.head.insertAdjacentHTML("beforeend", "<style>::-webkit-scrollbar{width:15px}body{height:3000px}</style>");
    document.documentElement.dir = "rtl";
    document.documentElement.className = "dark";
    document.body.dataset.theme = "night";
    await until(() => document.documentElement.clientWidth === innerWidth - 15, "the scrollbar takes no room");
    check($("canvas.ink").getBoundingClientRect().left === 0, "what is drawn goes under the finger");
    if (!$(".dock.open")) tap("mark");
    tap("capture");
    tap("zone-whole");
    await until(() => __state().composing, "no card for the capture");
    $(".compose .hthumb").click();
    await until(() => $(".viewer iframe"), "the capture does not open");
    const crop = $(".viewer .crop").getBoundingClientRect(),
      frame = $(".viewer iframe"),
      seen = frame.getBoundingClientRect();
    const page = new DOMParser().parseFromString(frame.srcdoc, "text/html"),
      html = page.documentElement;
    check(Math.abs(seen.left - crop.left) < 1 && Math.abs(seen.right - crop.right) < 1, "its capture is seen whole");
    check(
      html.dir === "rtl" && html.className === "dark" && page.body.dataset.theme === "night" && page.body.hasAttribute("inert"),
      "in its own direction and theme",
    );
    out.textContent = lines.join("\n") + "\nALL PASSED (" + lines.length + " page area checks)";
  } catch (e) {
    out.textContent = lines.join("\n") + "\nFAIL " + e.stack;
  } finally {
    document.title = "done";
  }
})();
