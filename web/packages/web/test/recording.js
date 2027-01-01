// Real overlay and local drafts. No microphone, screen capture or network.
(async () => {
  const lines = [],
    out = document.getElementById("out");
  const check = (ok, label) => {
    if (!ok) throw Error(label);
    lines.push("PASS " + label);
    out.textContent = lines.join("\n");
  };
  const wait = (ms = 40) => settle(ms);
  const until = async holds => {
    for (let i = 0; i < 100 && !holds(); i++) await wait(50);
    return !!holds();
  }; // on a busy computer it takes longer
  const desktop = location.hash === "#screen";
  const sent = [],
    tracks = [],
    recorders = [];
  let receive,
    says = {},
    now = 1000,
    mic = true,
    late,
    refusal,
    mode,
    broken,
    finish,
    current = "demo";
  let surface = { displaySurface: "browser" },
    limits = true,
    answer,
    named = ""; // what the browser shares, whether it can leave the screen out, when it answers, how it calls it
  const asks = [];
  performance.now = () => now;
  class Track extends EventTarget {
    constructor(kind) {
      super();
      this.kind = kind;
      this.readyState = "live";
      this.stops = 0;
      tracks.push(this);
    }
    stop() {
      this.stops++;
      this.readyState = "ended";
    }
    getSettings() {
      return surface;
    }
    get label() {
      return named;
    }
    get cropTo() {
      return surface.displaySurface === "browser" || found
        ? async target => {
            await cutting;
            if (another && target) throw Error("another tab");
          }
        : undefined;
    }
  }
  // Chrome cuts only the tab it is asked from: so Wink knows that it is this one. No picture comes from what is made up here.
  let another = false,
    found = false,
    cutting; // another tab chosen, this page found in what is no tab, and how long it takes
  window.CropTarget = { fromElement: async () => ({}) };
  Object.defineProperty(HTMLMediaElement.prototype, "srcObject", {
    set() {},
    get() {
      return null;
    },
    configurable: true,
  });
  HTMLMediaElement.prototype.play = async () => {
    throw Error("no picture");
  };
  // A microphone goes with its recording. What the browser shares stays for the next one.
  const screens = () => tracks.filter(t => t.kind === "video"),
    letGo = () => tracks.every(t => t.stops === (t === screens().at(-1) ? 0 : 1));
  window.MediaStream = class {
    constructor(tracks) {
      this.tracks = tracks;
    }
    getTracks() {
      return this.tracks;
    }
    getAudioTracks() {
      return this.tracks.filter(t => t.kind === "audio");
    }
    getVideoTracks() {
      return this.tracks.filter(t => t.kind === "video");
    }
  };
  window.MediaRecorder = class {
    static isTypeSupported(type) {
      return type.startsWith("audio/webm") || type.startsWith("video/webm");
    }
    constructor(stream, options) {
      if (broken === "constructor") throw new DOMException("no", "NotSupportedError");
      this.stream = stream;
      this.mimeType = options.mimeType;
      recorders.push(this);
    }
    start() {
      if (broken === "start") throw new DOMException("no", "InvalidStateError");
      this.state = "recording";
    }
    stop() {
      if (this.state === "inactive") throw Error("double stop");
      this.state = "inactive";
      const done = () => {
        if (mode !== "empty") this.ondataavailable({ data: new Blob(["final data"]) });
        this.onstop?.();
      };
      if (mode === "hold") finish = done;
      else if (mode !== "missing") setTimeout(done, 0);
    }
  };
  window.AudioContext = window.webkitAudioContext = null;
  let micCalls = 0;
  const devices = {
    async getUserMedia() {
      micCalls++;
      if (!mic) throw new DOMException("no", "NotAllowedError");
      if (mic === "none") throw new DOMException("no", "NotFoundError");
      if (mic === "late") await new Promise(resolve => (late = resolve));
      return new MediaStream([new Track("audio")]);
    },
  };
  if (desktop)
    devices.getDisplayMedia = async options => {
      asks.push(limits ? { ...options } : {}); // a browser reads only the options it knows
      await answer;
      if (mode === "denied") throw Error("screen denied");
      now += 12000; // time in the permission dialog
      return new MediaStream([new Track("video")]);
    };
  Object.defineProperty(navigator, "mediaDevices", { value: devices });
  window.__testTransport = channel => ({
    connect(fn) {
      receive = says[channel] = fn;
    },
    async refresh() {
      return true;
    },
    async send(manifest, files) {
      if (refusal?.cap) return refusal;
      if (refusal) return { refused: "tooLarge", code: refusal };
      sent.push({ manifest, files, channel });
      return "accepted";
    },
  });
  try {
    localStorage.clear();
    const discard = true;
    window.confirm = () => discard;
    Wink.fonts = false;
    Wink.channel = () => current;
    await Wink.start({ channels: { demo: {}, other: {} } });
    await wait();
    const root = document.getElementById("wink-root").shadowRoot;
    const $ = sel => root.querySelector(sel),
      opt = id => $('[data-option="' + id + '"]');
    const card = () => $(".compose.shown") && !opt("send").hidden && !opt("send").disabled && !opt("discard").hidden;
    function write(el, words) {
      el.value = words;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    async function record(tool = "record") {
      const before = micCalls;
      $(".record-error").hidden = true; // an earlier notice stays five seconds
      opt(tool).click();
      opt("zone-whole").click();
      check($(".zonepick").hidden, "a choice made starts it, with nothing more to choose");
      await wait();
      // What Chrome shares is left to settle before it is recorded: until then, neither a recording nor an error.
      for (let i = 0; desktop && i < 40 && !__state().recording && $(".record-error").hidden; i++) await wait();
      if (__state().recording) check(micCalls === before + 1, "the microphone is asked for once, by the browser");
    }
    async function advance(ms) {
      now += ms;
      await wait(340);
      if (ms === 999)
        check($(".pill").textContent === "0:45" && !$(".pill").classList.contains("off"), "elapsed limit visible before review");
      if (ms === 1) check($(".compose .time").textContent === "1:00" && !card(), "voice limit before review");
      if ([999, 1, 45000, 60000].includes(ms)) await wait(650);
    }

    __overlay.stroke([[12, 12, 37]]);
    opt("chat").click();
    opt("close-card").click();
    check(!opt("erase").disabled, "the close button keeps the drawing");
    opt("chat").click();
    opt("discard").click();
    check(opt("erase").disabled && !$("canvas.ink").classList.contains("on"), "explicit discard clears the drawing");
    for (const withMic of [true, false]) {
      mic = withMic;
      opt("chat").click();
      write($("textarea"), "some words");
      await record();
      check(
        $(".pill").textContent === "0:00" && opt("record").querySelector(".tip").textContent === "0:00",
        "both recording indicators start at zero after permissions, microphone " + withMic,
      );
      const pencil = opt("draw"),
        erase = opt("erase"),
        mark = opt("mark");
      const folded = () =>
        $(".dock.mini .bar .g2")?.contains(erase) &&
        !$(".dock.open") &&
        !$(".dock > button:not(.mark):not(.pill)") &&
        !$(".dock > :not(.bar):not(.mark) button") &&
        !$(".pill").classList.contains("off");
      check(folded(), "recording starts with the minimal pen and eraser toolbar");
      check(
        [$(".pill"), $(".overpill"), opt("record")].every(el => el.getAttribute("aria-description") === "Elapsed · 0 seconds"),
        "recording controls describe a duration without changing the stop action",
      );
      mark.click();
      check(
        $(".dock.open .bar").contains(pencil) && $(".bar").contains(erase) && erase.disabled,
        "tapping Wink reveals the original pen and eraser in the toolbar",
      );
      pencil.click();
      check(folded() && $("canvas.ink").classList.contains("on"), "pen folds the toolbar and enables annotation");
      // Synthetic pointer events do not register an active pointer with the browser.
      $("canvas.ink").setPointerCapture = () => {};
      for (const type of ["pointerdown", "pointermove", "pointerup"])
        $("canvas.ink").dispatchEvent(new PointerEvent(type, { clientX: type === "pointerdown" ? 20 : 80, clientY: 60 }));
      delete $("canvas.ink").setPointerCapture;
      check(!erase.disabled && $("canvas.ink").getContext("2d").lineWidth === 3, "three pixel stroke enables erase");
      check(folded(), "drawing does not open the toolbar");
      check($(".dock.mini .bar").contains(erase), "eraser stays available without expanding");
      erase.click();
      check(
        folded() && erase.disabled && !$("canvas.ink").classList.contains("on") && !card(),
        "erase returns to the page without stopping",
      );
      if (desktop) check(!!recorders.at(-1).stream.getAudioTracks().length === withMic, "selected audio tracks " + withMic);
      await advance(44001);
      check($(".pill").getAttribute("aria-description") === "Elapsed · 44 seconds", "elapsed seconds track the visible timer");
      check($(".pill").textContent === "0:44" && folded() && !card(), "elapsed time shows the last complete second");
      await advance(999);
      check(
        $(".pill").textContent === "0:45" && card() && $("textarea").value === "some words" && !sent.length,
        "the limit opens send and discard without submitting",
      );
      check(letGo(), "the microphone is released exactly once, and the screen left for the next recording");
      if (withMic) {
        opt("discard").click();
        await wait();
        check(!sent.length && !card(), "discard keeps the recording local");
      } else {
        opt("send").click();
        await wait(120);
        const { manifest, files } = sent[0];
        check(
          sent.length === 1 && manifest.recording.duration === 45 && manifest.text === "some words",
          "explicit send includes the original words and duration",
        );
        check(
          desktop
            ? files[0][0] === "video.webm" && files[0][1].size === 10
            : files[0][0] === "timeline.json" && files.length > 1 && files.slice(1).every(([name]) => name.startsWith("frame-")),
          "includes the final data or page timeline without audio",
        );
      }
    }

    mic = "none";
    await record();
    await until(() => __state().recording); // it is said before what is shared settles
    check(
      __state().recording && $(".record-error").textContent === "Microphone unavailable." && !$(".record-error").hidden,
      "with no microphone it records the screen, and says that it has no voice",
    );
    $(".pill").click();
    await wait();
    opt("discard").click();
    await wait();
    check(!card() && letGo(), "and it is let go");
    mic = true;
    for (broken of ["constructor", "start"])
      for (const what of ["recording", "voice note"]) {
        const before = tracks.length;
        $(".record-error").hidden = true;
        if (what === "recording") await record();
        else {
          opt("chat").click();
          opt("voice").click();
          await wait();
        }
        check(tracks.length > before && letGo(), `a ${what} whose recorder fails in its ${broken} releases the microphone`);
        check(
          !__state().recording &&
            !__state().voice &&
            $(".record-error").textContent === "Couldn’t start recording. Try again." &&
            !$(".record-error").hidden,
          `and says so, and nothing records, ${what} ${broken}`,
        );
        if (what === "voice note") opt("close-card").click();
      }
    broken = null;
    if (!desktop) {
      mic = "late";
      await record();
      check(!__state().recording, "page recording waits for the microphone grant");
      const before = recorders.length;
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      late();
      await wait();
      check(
        !__state().recording && sent.length === 1 && recorders.length === before && tracks.at(-1).stops === 1,
        "a cancelled microphone request cannot start a page recording",
      );
    } else {
      mic = true;
      await record();
      now += 1500;
      $(".pill").click();
      $(".pill").click();
      await wait();
      check(card() && sent.length === 1 && letGo(), "manual stop once, even on a double tap");
      opt("discard").click();
      check(asks.length === 1 && screens().length === 1, "the browser asked once for every recording of the page");
      check(
        asks[0].preferCurrentTab && asks[0].monitorTypeSurfaces === "exclude" && asks[0].surfaceSwitching === "exclude",
        "for this tab, without the whole screen or a way to change it",
      );
      const ended = () => {
        const track = screens().at(-1);
        if (track.readyState === "ended") return;
        track.stop();
        track.dispatchEvent(new Event("ended"));
      }; // the browser's own «Stop sharing»
      const told = () => !$(".record-error").hidden && $(".record-error").textContent;
      ended();
      await wait();
      check(!card() && !__state().recording && !told(), "nothing is said when the browser stops sharing between recordings");
      await record();
      check(__state().recording && asks.length === 2, "and the next recording asks again");
      now += 1500;
      ended();
      await wait();
      check(card() && !__state().recording, "stopped by the browser while it records, what was recorded is kept");
      opt("discard").click();
      // Safari and Firefox cannot leave the whole screen out of what they offer, and Firefox does not say what was chosen.
      limits = false;
      const which = "Choose this window, not the whole screen.",
        size = (w, h) => ({ width: w * 2, height: h * 2 });
      const real = ["outerWidth", "outerHeight", "devicePixelRatio", "screenX"].map(key => [key, window[key]]),
        at = (of, key, value) => Object.defineProperty(of, key, { value, configurable: true });
      // Firefox counts all of them in the page's own pixels, so its zoom changes them.
      const fits = (wide, high, zoom = 1) => {
        for (const [of, key, value] of [
          [screen, "width", 1440],
          [screen, "height", 900],
          [window, "outerWidth", wide],
          [window, "outerHeight", high],
        ])
          at(of, key, value / zoom);
        at(window, "devicePixelRatio", 2 * zoom);
      };
      // A screen of 1440 × 900. Firefox gives a window its title, and the system's own picker "Primary Monitor" to either.
      const either = "Primary Monitor";
      for (const [name, whole, chosen, label, wide = 1000, high = 800, zoom = 1] of [
        ["the whole screen in Safari", true, { displaySurface: "monitor" }, ""],
        ["a window of the screen's shape in Safari", false, { displaySurface: "window", ...size(1440, 900) }, ""],
        ["the whole screen in Firefox", true, size(1440, 900), either],
        ["the whole screen, with this window of its shape", true, size(1440, 900), either, 1200, 750],
        ["the whole screen, in a smaller picture", true, size(720, 450), either],
        ["another screen", true, size(1920, 1080), "DP-2"],
        ["this window in Firefox, by its name", false, size(1920, 1080), document.title + " — Mozilla Firefox"],
        ["this window, from the system's picker", false, size(1000, 800), either],
        ["the same, with the page at half its size", false, size(1000, 800), either, 1000, 800, 0.5],
        ["another window in Firefox", false, size(700, 500), "Terminal"],
        ["a window that fills the screen, borders and all", false, size(1440, 900), either, 1456, 916],
      ]) {
        const before = asks.length;
        fits(wide, high, zoom);
        let go;
        answer = new Promise(resolve => {
          go = resolve;
        });
        surface = chosen;
        named = label;
        opt("chat").click();
        write($("textarea"), "kept words");
        opt("record").click();
        opt("zone-whole").click();
        await wait(before === 2 ? 5200 : 40); // longer than any other notice stays
        check(asks.length === before + 1 && told() === which, name + ": what to choose is said for as long as the browser asks");
        go();
        await until(() => (whole ? card() : __state().recording));
        if (whole)
          check(
            card() && $("textarea").value === "kept words" && !__state().recording && screens().at(-1).stops === 1 && told() === which,
            name + ": it is let go, said, and the card is back",
          );
        else {
          check(__state().recording && !told(), name + ": it is recorded");
          now += 1500;
          $(".pill").click();
          await wait();
        }
        opt("discard").click();
        if (!whole) ended();
        await wait();
      }
      // It stays for the next recording only when it is sure to be this page. Another tab, chosen by mistake, would be
      // recorded for ever; and when this window fills the screen, Firefox may have been given either.
      limits = true;
      answer = null;
      surface = { displaySurface: "browser" };
      const again = " again";
      for (const [name, asked, kept, change] of [
        [
          "another tab",
          1,
          false,
          () => {
            another = true;
          },
        ],
        ["another tab" + again, 1, false],
        [
          "this tab",
          1,
          true,
          () => {
            another = false;
          },
        ],
        ["this tab" + again, 0, true],
        [
          "this window in Firefox",
          1,
          true,
          () => {
            ended();
            found = true;
            surface = size(1000, 800);
            named = either;
            fits(1000, 800);
          },
        ],
        ["this window" + again, 0, true],
        [
          "this window, moved",
          0,
          true,
          () => {
            at(window, "screenX", 300);
          },
        ],
        [
          "this window, after another tab in front",
          0,
          true,
          () => {
            document.dispatchEvent(new Event("visibilitychange"));
          },
        ],
        [
          "its tab in another window, that was elsewhere",
          1,
          false,
          () => {
            another = true;
            at(window, "screenX", 700);
          },
        ],
        [
          "this window, put right",
          1,
          true,
          () => {
            another = false;
          },
        ],
        [
          "its tab in a window of its own, in the same place",
          1,
          false,
          () => {
            another = true;
            dispatchEvent(new Event("resize"));
          },
        ],
        [
          "this window, put right" + again,
          1,
          true,
          () => {
            another = false;
          },
        ],
        [
          "its tab in another window, hidden on its way",
          1,
          false,
          () => {
            another = true;
            document.dispatchEvent(new Event("visibilitychange"));
          },
        ],
        [
          "this window, filling the screen",
          1,
          false,
          () => {
            another = false;
            surface = size(1440, 900);
            fits(1440, 900);
          },
        ],
        ["this window again, or the screen", 1, false],
        [
          "this window filling it, by its name",
          1,
          true,
          () => {
            named = document.title + " — Mozilla Firefox";
          },
        ],
        [
          "this window again, with the page's title changed since",
          0,
          true,
          () => {
            document.title = "another title";
          },
        ],
      ]) {
        change?.();
        const before = asks.length,
          last = screens().at(-1);
        await record();
        now += 1500;
        $(".pill").click();
        await wait();
        check(
          card() && asks.length === before + asked && (!asked || last.readyState === "ended"),
          name + ": recorded, and the browser asked " + (asked ? "for it" : "nothing"),
        );
        check(
          (screens().at(-1).readyState !== "ended") === kept,
          name + ": " + (kept ? "it stays for the next one" : "it is let go as it ends"),
        );
        opt("discard").click();
      }
      delete screen.width;
      delete screen.height;
      for (const [key, value] of real) at(window, key, value);
      surface = { displaySurface: "browser" };
      found = false;
      // Given up while the browser asks: what it gives late is let go without a word, were it the whole screen.
      let give;
      ended();
      const giveUp = async () => {
        answer = new Promise(resolve => {
          give = resolve;
        });
        opt("record").click();
        opt("zone-whole").click();
        await wait();
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        await wait();
      };
      limits = false;
      await giveUp();
      check(!told(), "dismissed picker removes its notice immediately");
      const stale = give;
      answer = new Promise(resolve => {
        give = resolve;
      });
      opt("record").click();
      opt("zone-whole").click();
      await wait();
      check(told() === which, "retry shows its picker notice");
      stale();
      await wait();
      check(told() === which && screens().at(-1).stops === 1, "late permission cannot hide a new picker notice or retain a track");
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      give();
      await wait();
      limits = true;
      await giveUp();
      surface = { displaySurface: "monitor" };
      give();
      answer = null;
      await wait();
      check(
        !told() && !__state().recording && screens().at(-1).stops === 1,
        "given up while the browser asks: the whole screen, given late, is let go and nothing is said",
      );
      surface = { displaySurface: "browser" };
      // Given up while this page is looked for: what was just chosen is let go, so it does not serve again.
      const giveUpLooking = async () => {
        let looked;
        cutting = new Promise(resolve => {
          looked = resolve;
        });
        opt("record").click();
        opt("zone-whole").click();
        await wait();
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        await wait();
        looked();
        cutting = null;
        await wait();
      };
      await giveUpLooking();
      let times = asks.length;
      await record();
      check(
        __state().recording && asks.length === times + 1 && screens().at(-2).stops === 1,
        "given up while Chrome cuts the tab: it is let go, and the next recording asks again",
      );
      now += 1500;
      $(".pill").click();
      await wait();
      opt("discard").click();
      // What served already stays, and nothing is asked after giving up.
      times = asks.length;
      dispatchEvent(new Event("resize"));
      another = true;
      await giveUpLooking();
      another = false;
      check(
        asks.length === times && !__state().recording && !screens().at(-1).stops,
        "given up while it is looked for again: the browser is not asked, and it stays shared",
      );
      await record();
      check(__state().recording && asks.length === times, "and it serves the next recording");
      now += 1500;
      $(".pill").click();
      await wait();
      opt("discard").click();
      ended();
      // Given up while the microphone is asked for: another tab is let go at once, whenever that is answered. This one stays.
      for (another of [true, false]) {
        mic = "late";
        late = null;
        opt("record").click();
        opt("zone-whole").click();
        await until(() => late);
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        await wait();
        check(
          !__state().recording && screens().at(-1).stops === +another,
          "given up while the microphone is asked for: " + (another ? "another tab is let go at once" : "this one stays"),
        );
        late();
        await wait();
        mic = true;
        check(!__state().recording && tracks.at(-1).stops === 1, "and the microphone that comes late is let go");
      }
      ended();
      // Asked again while the browser still asks: only what was asked for last is recorded.
      await giveUp();
      opt("record").click();
      opt("zone-whole").click();
      await wait();
      give();
      answer = null;
      await until(() => __state().recording);
      check(
        __state().recording &&
          screens()
            .slice(-2)
            .map(t => t.stops)
            .join() === "1,0",
        "given up while the browser asks, and recorded again: only the last one is shared",
      );
      now += 1500;
      $(".pill").click();
      await wait();
      opt("discard").click();
      for (const [what, end] of [
        ["left", () => dispatchEvent(new Event("pagehide"))],
        ["no longer paired", () => receive({ pairing: "revoked" })],
      ]) {
        await record();
        now += 1500;
        $(".pill").click();
        await wait();
        opt("discard").click();
        const kept = !screens().at(-1).stops;
        end();
        check(kept && screens().every(t => t.stops === 1), "a page that is " + what + " shares nothing");
      }
      receive({ pairing: "paired" });
      await wait();
    }

    mic = true;
    // With nothing recorded after all, the card it was asked from is there again.
    const isBack = words => $(".compose.shown") && $("textarea").value === words && !__state().recording;
    opt("chat").click();
    write($("textarea"), "before recording");
    opt("record").click();
    check(!$(".compose.shown"), "the card waits while what to record is chosen");
    opt("zone-cancel").click();
    await wait();
    check(isBack("before recording"), "cancelled, the card is back with its words");
    opt("record").click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await wait();
    check(isBack("before recording"), "and with Escape");
    if (desktop) {
      const was = mode;
      mode = "denied";
      await record();
      await wait();
      check(isBack("before recording") && !$(".record-error").hidden, "refused by the browser too, and it says so");
      mode = was;
    }
    opt("discard").click();
    const wide = [innerWidth, innerHeight];
    async function resize(w, h) {
      document.title = "resize " + w + " " + h;
      for (let i = 0; i < 100 && !(document.title === "resized" && innerWidth === w); i++) await wait(50);
    }
    if (!desktop) await resize(393, 780);
    // Under a panel that takes the bar's place, the time and the way to stop stay in sight.
    await record();
    opt("mark").click();
    opt("queue").click();
    await wait(300);
    check(opt("queue").getAttribute("aria-pressed") === String(opt("queue").classList.contains("on")), "Inbox selection is exposed");
    const over = $(".overpill"),
      sheet = $(".sheet.shown");
    check(!over.hidden && !!sheet, "Inbox replaces the toolbar and keeps Stop available");
    {
      const at = over.getBoundingClientRect(),
        under = sheet.getBoundingClientRect();
      check(
        at.height === 30 && at.top >= 0 && at.bottom <= under.top && root.elementFromPoint(at.x + at.width / 2, at.y + 15) === over,
        "the time is over the open panel, and can be tapped",
      );
      check(
        over.getAttribute("aria-label") === "Stop recording" && over.textContent === $(".pill").textContent,
        "it is the same time, and says what it does",
      );
      over.click();
      await wait();
      check(card() && !__state().recording && over.hidden, "a tap on it stops, and opens its card");
    }
    opt("discard").click();
    await wait();
    check(!opt("record").hasAttribute("aria-description"), "the elapsed description is removed after recording");
    if (!desktop) await resize(...wide);
    mic = true;
    opt("capture").click();
    opt("zone-whole").click();
    write($("textarea"), "keep the capture");
    opt("voice").click();
    await wait();
    check(
      $(".compose .time").textContent === "0:00" &&
        $(".compose .maximum").textContent === "Maximum 1:00" &&
        $(".compose .maximum").getBoundingClientRect().top >= $(".compose .time").getBoundingClientRect().bottom,
      "voice starts at zero with the maximum below the timer",
    );
    await advance(59999);
    check($(".compose .time").textContent === "0:59" && !card(), "voice counts up to 0:59");
    await advance(1);
    check(
      $(".compose .time").textContent === "1:00" && card() && sent.length === 1 && opt("voice").hidden,
      "voice at its limit stays attached for review",
    );
    check($(".compose h2").textContent === "Capture ready" && !$(".compose .hthumb.note").hidden, "review identifies both attachments");
    opt("send").click();
    await wait(120);
    const capture = sent.at(-1);
    check(
      sent.length === 2 &&
        capture.manifest.text === "keep the capture" &&
        capture.files.map(pair => pair[0]).join() === "page.html,strokes.svg,voice.webm",
      "send keeps the screenshot, voice and text",
    );

    const id = sent[0].manifest.id;
    receive({ receipts: [{ id, state: "working", at: new Date().toISOString() }] });
    opt("queue").click();
    await wait();
    $('.row[data-id="' + id + '"]').click();
    await wait();
    write($("textarea.say"), "reply text");
    opt("talk-voice").click();
    await wait();
    check(
      $(".tvoice .time").textContent === "0:00" && $(".tvoice .maximum").textContent === "Maximum 1:00",
      "a voice reply also shows elapsed time and the maximum",
    );
    for (const id of ["back-reply", "close-reply", "previous-reply", "next-reply"]) opt(id).click();
    check(__state().replying && __state().voice && sent.length === 2, "navigation never sends or loses a voice reply");
    await advance(60000);
    const waits = () =>
      !card() &&
      __state().replying &&
      !opt("talk-voice-preview").hidden &&
      !opt("talk-discard").hidden &&
      !opt("talk-send").hidden &&
      !opt("talk-send").disabled &&
      $("textarea.say").value === "reply text" &&
      sent.length === 2 &&
      ["talk-voice", "talk-capture", "talk-record", "talk-draw"].every(tool => opt(tool).hidden);
    await wait(450);
    check(waits(), "voice timeout in a conversation keeps the note and the words in its composer");
    opt("talk-discard").click();
    await wait();
    check(
      !$("textarea.say").value && opt("talk-voice-preview").hidden && !opt("talk-voice").hidden && sent.length === 2,
      "discard removes a conversation's audio and text",
    );
    write($("textarea.say"), "reply text");
    opt("talk-voice").click();
    await wait();
    now += 2000;
    check(!opt("talk-voice-stop").hidden && !opt("talk-voice-send").hidden, "explicit Stop and Send during a voice reply");
    opt("talk-voice-stop").click();
    await wait(140);
    check(waits(), "Stop leads to review in the conversation without sending");
    const otherID = capture.manifest.id;
    receive({ receipts: [{ id: otherID, state: "working", at: new Date().toISOString() }] });
    $(".scrim").click();
    await wait();
    opt("queue").click();
    await wait();
    $('.row[data-id="' + otherID + '"]').click();
    await wait();
    check(opt("talk-voice-preview").hidden && !$("textarea.say").value, "the note is not another conversation's");
    opt(opt("next-reply").disabled ? "previous-reply" : "next-reply").click();
    await wait(250);
    check(waits(), "stepping back to the conversation finds its audio and text");
    $(".scrim").click();
    await wait();
    opt("chat").click();
    await wait();
    check(
      __state().composing && !$("textarea").value && $(".compose .hthumb").hidden && $(".compose .chip").hidden,
      "Chat starts a new task without the conversation's note",
    );
    opt("discard").click();
    await wait();
    const reopen = async () => {
      opt("queue").click();
      await wait();
      $('.row[data-id="' + id + '"]').click();
      await wait();
    };
    await reopen();
    check(waits(), "outside tap retains the conversation's audio and text");
    __overlay.setHidden(true);
    __overlay.setHidden(false);
    await reopen();
    check(waits(), "hiding keeps the reviewed note in its conversation");
    opt("talk-discard").click();
    await wait();
    check(!$("textarea.say").value && !$("textarea").value && sent.length === 2, "discard leaves the conversation empty");
    write($("textarea.say"), "reply text");
    opt("talk-capture").click();
    opt("zone-whole").click();
    await wait();
    $(".scrim").click();
    await wait();
    check(card(), "a tap outside leaves a card for a conversation open");
    opt("chat").click();
    await wait();
    check(
      card() &&
        $(".compose h2").textContent === "Capture ready" &&
        !$(".compose .chip").hidden &&
        $("textarea").value === "reply text" &&
        sent.length === 2,
      "outside tap retains thread capture and text",
    );
    opt("discard").click();
    await wait();
    check(!$("textarea.say").value && sent.length === 2, "discard removes thread capture and text without sending");
    write($("textarea.say"), "reply text");
    await record("talk-record");
    if (!desktop) {
      // Trigger more snapshots than fit in an envelope. Speed up only the
      // page snapshot debounce, leaving the overlay's timers unchanged.
      const later = window.setTimeout;
      window.setTimeout = (fn, delay, ...args) => later(fn, delay === 350 ? 0 : delay, ...args);
      const marker = document.createElement("div");
      document.body.append(marker);
      for (let i = 0; i < 35; i++) {
        marker.textContent = "snapshot " + i;
        await wait(15);
      }
      window.setTimeout = later;
    }
    await advance(45000);
    check(card() && sent.length === 2 && !$(".compose .chip").hidden, "video timeout returns to the right thread");
    opt("send").click();
    await wait(120);
    await until(() => sent.length === 3);
    check(
      sent.length === 3 && sent.at(-1).manifest.thread === id && sent.at(-1).manifest.text === "reply text",
      "explicit send targets that thread",
    );
    if (!desktop) {
      const files = sent.at(-1).files,
        timeline = JSON.parse(await files[0][1].text());
      check(files.at(-1)[0] === "voice.webm", "page recording keeps the optional voice track");
      check(
        files.length <= 32 &&
          files.length === timeline.frames.length + 2 &&
          timeline.frames.length > 10 &&
          (await files.at(-2)[1].text()).includes("snapshot 34"),
        "page retains the latest snapshot within 32 attachments",
      );
    }

    opt("close-reply").click();
    const policy = {
      textCharacters: 280,
      textBytes: 5000,
      textWireBytes: 10000,
      video: 8000000,
      screenshot: 5000000,
      audio: 1000000,
      videoSeconds: 45,
      audioSeconds: 12,
    };
    receive({ policy });
    opt("chat").click();
    opt("voice").click();
    await wait();
    check($(".compose .maximum").textContent === "Maximum 0:12", "voice maximum comes from this channel's session");
    receive({ policy: { ...policy, audioSeconds: 60 } });
    now += 2000;
    opt("voice-send").click();
    await wait(120);
    await until(() => sent.length === 4);
    check(sent.length === 4 && sent.at(-1).files[0][0] === "voice.webm", "an explicit voice Send still sends immediately");
    for (const action of ["chat", "capture", "queue", "draw"]) {
      opt("chat").click();
      opt("voice").click();
      await wait();
      now += 2000;
      opt(action).click();
      await wait(140);
      await until(() => card() && $(".compose h2").textContent.includes("Voice note"));
      check(
        sent.length === 4 && card() && $(".compose h2").textContent.includes("Voice note"),
        action + " stops for review without sending",
      );
      opt("discard").click();
    }
    const { hourCycle } = new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).resolvedOptions();
    const opening = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hourCycle });
    for (const cap of ["day", "files"]) {
      const opens = new Date(Date.now() + 86400000);
      refusal = { refused: "overCap", cap, retryAt: opens.toISOString() };
      opt("capture").click();
      opt("zone-whole").click();
      opt("send").click();
      await wait(120);
      check(
        $(".compose .limit").textContent.endsWith(opening.format(opens)),
        "the card says when the limit opens in this device's time, " + cap,
      );
      opt("discard").click();
    }
    for (const code of ["file_too_large", "media_too_long", "invalid_media"]) {
      refusal = code;
      opt("capture").click();
      opt("zone-whole").click();
      opt("send").click();
      await wait(120);
      check(
        !$(".compose .limit").hidden && $(".compose .limit").textContent && opt("send").disabled && !opt("discard").hidden,
        "refused attachment remains visible with an explanation for " + code,
      );
      if (code === "media_too_long")
        check(
          $(".compose .limit").textContent === "Recordings can last up to 45 seconds and voice notes up to 60 seconds.",
          "with what the plan allows, as iOS says it",
        );
      opt("discard").click();
    }
    refusal = null;
    const before = sent.length;
    mic = "late";
    opt("chat").click();
    opt("voice").click();
    await wait();
    opt("discard").click();
    opt("capture").click();
    opt("zone-whole").click();
    write($("textarea"), "new card");
    late();
    await wait();
    check(
      card() && !__state().voice && tracks.at(-1).stops === 1 && $("textarea").value === "new card",
      "a late voice permission for a discarded card cannot start the microphone in another card",
    );
    opt("discard").click();
    mic = true;
    mode = "hold";
    opt("chat").click();
    write($("textarea"), "first");
    opt("voice").click();
    await wait();
    now += 1000;
    opt("voice-send").click();
    check(
      $(".voicebig .ask").textContent === "Saving recording…" && tracks.at(-1).stops === 1,
      "finalizing a voice note is explicit and releases the microphone immediately",
    );
    opt("discard").click();
    opt("capture").click();
    opt("zone-whole").click();
    write($("textarea"), "second");
    finish();
    await wait();
    check(
      card() && $("textarea").value === "second" && sent.length === before,
      "discard while onstop is pending cannot submit the next card or its files",
    );
    opt("discard").click();
    opt("chat").click();
    opt("voice").click();
    await wait();
    await advance(60000);
    opt("queue").click();
    finish();
    await wait(450);
    check(
      card() && sent.length === before && !__state().showingQueue,
      "a note awaiting its last chunk at expiry remains in its own composer",
    );
    opt("discard").click();

    mode = null;
    if (desktop) {
      mic = "late";
      await record();
      __overlay.setHidden(true);
      check(
        screens().every(t => t.stops === 1),
        "hide immediately releases the screen during a microphone prompt",
      );
      __overlay.setHidden(false);
      late();
      await wait();
      check(!__state().recording && tracks.at(-1).stops === 1, "a late screen microphone cannot resume after reopening");
      mic = true;
      for (mode of ["denied", "empty"]) {
        opt("queue").click();
        await wait();
        $('.row[data-id="' + id + '"]').click();
        await wait();
        await record("talk-record");
        if (mode === "empty") await advance(45000);
        opt("capture").click();
        opt("zone-whole").click();
        opt("send").click();
        await wait(100);
        check(!sent.at(-1).manifest.thread && !$(".record-error").hidden, "no stale conversation after " + mode + " screen recording");
      }
      mode = "missing";
      await record();
      await advance(45000);
      check(
        letGo() && $(".pill").title === "Saving recording…" && $(".pill").textContent === "0:45",
        "saving keeps the elapsed time and onstop is not required for releasing the microphone",
      );
      await wait(2200);
      check(!__state().recording && !$(".record-error").hidden && !card(), "a missing onstop reports failure and frees the controls");
      mode = null;
      await record();
      recorders.at(-1).ondataavailable({ data: new Blob(["early"]) });
      const count = sent.length;
      await advance(74900);
      opt("send").click();
      await wait(100);
      check(
        sent.length === count && !card() && !$(".record-error").hidden,
        "a throttled tab cannot send a long movie or an incomplete prefix",
      );
    } else {
      mic = false;
      __overlay.stroke([[12, 12, 37]]);
      await record();
      now += 5000;
      $(".pill").click();
      await wait();
      opt("send").click();
      await wait(100);
      const short = JSON.parse(await sent.at(-1).files[0][1].text());
      check(short.duration === 5 && short.strokes[0][0][2] === 0, "a drawing left from a discarded timeline starts at zero");
      await record();
      now += 74900;
      document.dispatchEvent(new PointerEvent("pointerdown"));
      await wait(990);
      opt("send").click();
      await wait(100);
      const timeline = JSON.parse(await sent.at(-1).files[0][1].text());
      check(timeline.duration === 45 && !timeline.taps.length, "late page events are excluded and the timeline ends at 45 seconds");
    }
    mic = true;
    opt("chat").click();
    opt("voice").click();
    await wait();
    await advance(97000);
    check(!__state().voice && !card() && !$(".record-error").hidden, "a lone overdue audio chunk cannot be sent");
    opt("discard").click();
    Wink.screen({ section: "A" });
    document.title = "origin";
    opt("chat").click();
    write($("textarea"), "private A");
    opt("voice").click();
    await wait();
    current = "other";
    Wink.screen({ section: "B" });
    document.title = "new app";
    await advance(60000);
    opt("send").click();
    await wait(120);
    const last = sent.at(-1);
    check(
      last.channel === "demo" &&
        last.manifest.metadata.section === "A" &&
        last.manifest.app.name === "origin" &&
        last.manifest.text === "private A",
      "voice retains the original app, screen and channel when the application changes",
    );
    current = "demo";
    opt("queue").click();
    await wait();
    $('.row[data-id="' + id + '"]').click();
    await wait();
    write($("textarea.say"), "stay in A");
    await record("talk-record");
    now += 5000;
    __overlay.setHidden(true);
    await wait(120);
    __overlay.setHidden(false);
    current = "other";
    opt("chat").click();
    await wait();
    check($("textarea").value !== "stay in A" && $(".compose .hthumb").hidden, "hidden clip stays private to its channel");
    opt("close-card").click();
    current = "demo";
    opt("chat").click();
    await wait();
    current = "other";
    opt("send").click();
    await wait(120);
    check(
      sent.at(-1).channel === "demo" && sent.at(-1).manifest.thread === id && sent.at(-1).manifest.text === "stay in A",
      "a hidden recording returns with its text, conversation and channel",
    );
    current = "demo";
    mic = true;
    await record();
    now += 2000;
    says.other({ pairing: "revoked" });
    await wait();
    check(__state().recording && tracks.at(-1).stops === 0, "a recording goes on when another channel is no longer paired");
    says.demo({ pairing: "revoked" });
    await wait(120);
    check(
      card() && !__state().recording && tracks.every(t => t.stops === 1),
      "when its own is not, what was recorded is kept, and neither the screen nor the microphone stays open",
    );
    opt("discard").click();
    if (desktop) {
      let go;
      answer = new Promise(resolve => {
        go = resolve;
      });
      const before = micCalls;
      opt("chat").click();
      write($("textarea"), "kept words");
      opt("record").click();
      opt("zone-whole").click();
      await wait();
      says.demo({ pairing: "revoked" });
      await wait();
      go();
      await wait(120);
      check(
        !__state().recording && micCalls === before && tracks.every(t => t.stops === 1),
        "and what the browser gives after that is let go, unrecorded",
      );
      answer = null;
      if (!$(".compose.shown")) opt("chat").click();
      check($("textarea").value === "kept words", "with the words that were in the card");
      opt("discard").click();
    }
    says.other({ pairing: "paired" });
    says.demo({ pairing: "paired" });
    await wait();
    // The field is hidden while the note records: it is back, and ready to type, when the note stops.
    current = "demo";
    mic = true;
    opt("chat").click();
    write($("textarea"), "before");
    opt("voice").click();
    await wait();
    now += 2000;
    check(__state().voice && root.activeElement !== $("textarea"), "a voice note takes the field's place");
    opt("voice-stop").click();
    await wait(140);
    check(
      card() && root.activeElement === $("textarea") && $("textarea").selectionStart === 6,
      "stopping it gives the field back with the focus, after its words",
    );
    opt("discard").click();
    await wait();
    // The ✕ of a new instruction sets a stopped note aside, with its words and its capture, until Chat opens.
    const count = sent.length,
      noted = async how => {
        opt("capture").click();
        opt("zone-whole").click();
        write($("textarea"), "kept");
        opt("voice").click();
        await wait();
        now += 2000;
        opt("voice-stop").click();
        if (how !== "at once") await wait(140);
      };
    const pressEscape = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    for (const how of ["the ✕", "Escape", "at once"]) {
      await noted(how);
      if (how === "Escape") pressEscape();
      else opt("close-card").click();
      await wait(140);
      check(!__state().composing && sent.length === count, how + " closes the card and sends nothing");
      opt("chat").click();
      await wait();
      check(
        card() && $("textarea").value === "kept" && $(".compose h2").textContent === "Capture ready" && !$(".compose .hthumb.note").hidden,
        "Chat brings back the words, the capture and the note after " + how,
      );
      if (how === "the ✕") {
        opt("close-card").click();
        await wait();
        opt("chat").click();
        await wait();
        opt("send").click();
        await wait(120);
        check(
          sent.length === count + 1 &&
            sent.at(-1).manifest.text === "kept" &&
            sent
              .at(-1)
              .files.map(([name]) => name)
              .join() === "page.html,strokes.svg,voice.webm",
          "and they go in one send",
        );
        sent.length = count;
      } else {
        opt("discard").click();
        await wait();
      }
      opt("chat").click();
      await wait();
      check(!$("textarea").value && $(".compose h2").textContent === "New instruction", "nothing is left after sending or discarding it");
      opt("close-card").click();
      await wait();
    }
    // Escape on a new card is no ✕: as after a tap outside, what it has waits for Chat.
    // On a phone the card is over the page; on a computer, beside its bar, the page is used as ever.
    const real = matchMedia,
      side = Math.min(screen.width, screen.height);
    const onPhone = on => {
      window.matchMedia = on
        ? q => (q === "(pointer: coarse)" ? { matches: true, addEventListener() {}, removeEventListener() {} } : real.call(window, q))
        : real;
      Object.defineProperty(screen, "height", { value: on ? 500 : side, configurable: true });
    };
    // What a finger or a pointer finds there: the page, or what is over it.
    const press = (x, y) => {
      let el = document.elementFromPoint(x, y);
      if (el?.shadowRoot || el === root.host) el = root.elementFromPoint(x, y);
      el.click();
    };
    const buy = document.createElement("button");
    let bought = 0;
    buy.textContent = "Buy";
    buy.style.cssText = "position:fixed;left:0;top:0;width:60px;height:40px";
    buy.onclick = () => bought++;
    document.body.append(buy);
    opt("chat").click();
    await wait();
    check(
      opt("chat").getAttribute("aria-pressed") === "true" && opt("queue").getAttribute("aria-pressed") === "false",
      "a card beside the bar selects Chat alone",
    );
    write($("textarea"), "about what is seen");
    await wait();
    press(20, 20);
    buy.dispatchEvent(new WheelEvent("wheel", { bubbles: true, composed: true, deltaY: 60 }));
    dispatchEvent(new Event("scroll"));
    await wait();
    check(
      bought === 1 && card() && $("textarea").value === "about what is seen",
      "beside its bar, a card stays while the page behind is clicked and scrolled",
    );
    opt("voice").click();
    await wait();
    now += 2000;
    press(20, 20);
    await wait();
    check(bought === 2 && __state().voice, "and so does a note being said");
    pressEscape();
    await wait(140);
    opt("discard").click();
    await wait();
    opt("queue").click();
    await wait(300);
    press(20, 20);
    await wait();
    check(opt("queue").getAttribute("aria-pressed") === "false", "closing the Inbox clears its selection");
    check(bought === 2 && !__state().queue, "the Inbox still closes with a click outside, which the page does not get");
    onPhone(true);
    opt("chat").click();
    await wait();
    write($("textarea"), "said on a phone");
    opt("voice").click();
    await wait();
    now += 2000;
    press(20, 20);
    await wait(140);
    check(
      bought === 2 &&
        card() &&
        !__state().voice &&
        $("textarea").value === "said on a phone" &&
        !opt("send").disabled &&
        sent.length === count,
      "over the page, a tap outside stops a note being said, and the card stays with the words and the note",
    );
    press(20, 20);
    await wait();
    check(bought === 2 && !card(), "and the next one sets the card aside");
    opt("chat").click();
    await wait();
    opt("discard").click();
    await wait();
    for (const how of ["Escape", "a tap outside"])
      for (const capture of [false, true]) {
        if (capture) {
          opt("capture").click();
          opt("zone-whole").click();
        } else opt("chat").click();
        await wait();
        const title = $(".compose h2").textContent;
        write($("textarea"), "written");
        await wait();
        if (how === "Escape") pressEscape();
        else press(20, 20);
        await wait();
        check(
          !__state().composing && sent.length === count,
          how + " closes a new card and sends nothing" + (capture ? ", with a capture" : ""),
        );
        opt("chat").click();
        await wait();
        check(
          $("textarea").value === "written" && $(".compose h2").textContent === title && (title !== "New instruction") === capture,
          "and Chat brings back the words" + (capture ? " and the capture" : "") + " after " + how,
        );
        opt("discard").click();
        await wait();
      }
    onPhone(false);
    buy.remove();
    opt("chat").click();
    await wait();
    write($("textarea"), "while it is said");
    opt("voice").click();
    await wait();
    now += 2000;
    pressEscape();
    await wait(140);
    check(
      card() &&
        !__state().voice &&
        $("textarea").value === "while it is said" &&
        $(".compose h2").textContent !== "New instruction" &&
        sent.length === count,
      "Escape while a note is said stops it, and the card stays with the words and the note",
    );
    opt("discard").click();
    await wait();
    opt("capture").click();
    opt("zone-whole").click();
    write($("textarea"), "no note");
    opt("close-card").click();
    await wait();
    opt("chat").click();
    await wait();
    check(!$("textarea").value && $(".compose h2").textContent === "New instruction", "without a note the ✕ throws the card away");
    write($("textarea"), "still recording");
    opt("voice").click();
    await wait();
    now += 2000;
    opt("close-card").click();
    await wait(140);
    check(
      card() &&
        !__state().voice &&
        $("textarea").value === "still recording" &&
        $(".compose h2").textContent !== "New instruction" &&
        sent.length === count,
      "while a note is said the ✕ stops it, and the card stays with the words and the note",
    );
    opt("discard").click();
    await wait();
    opt("close-card").click();
    await wait();
    // React writes what is typed in a controlled field into its value attribute, a password's too.
    current = "demo";
    const form = document.createElement("form");
    form.innerHTML = '<input name="user" value="typed-name"><input type="PassWord" name="secret" value="typed-secret">';
    document.body.append(form);
    opt("capture").click();
    opt("zone-whole").click();
    opt("send").click();
    await wait(120);
    const copies = [sent.at(-1).files.find(([name]) => name === "page.html")[1]];
    if (!desktop) {
      mic = false;
      await record();
      now += 2000;
      opt("record").click();
      await wait();
      opt("send").click();
      await wait(120);
      copies.push(
        ...sent
          .at(-1)
          .files.filter(([name]) => name.startsWith("frame-"))
          .map(([, blob]) => blob),
      );
    }
    for (const copy of copies) {
      const html = await copy.text();
      check(
        html.includes("typed-name") && html.includes('name="secret"') && !html.includes("typed-secret"),
        "a page's copy leaves out what a password field holds",
      );
    }
    check(
      form.elements.secret.value === "typed-secret" && form.elements.secret.getAttribute("value") === "typed-secret",
      "the page keeps its password",
    );
    form.remove();
    if (!desktop) {
      const marker = document.createElement("div");
      document.body.append(marker);
      const last = async () => {
        const { files } = sent.at(-1),
          timeline = JSON.parse(await files[0][1].text());
        return { timeline, html: await files.find(([name]) => name === timeline.frames.at(-1).file)[1].text() };
      };
      // A counter that never rests: every change comes before the wait after the last one is over.
      await record();
      for (let i = 0; i < 40; ++i) {
        now += 100;
        marker.textContent = "tick " + i + ".";
        await wait(100);
      }
      marker.textContent = "the end.";
      opt("record").click();
      await wait();
      opt("send").click();
      await wait(120);
      let { timeline, html } = await last();
      check(timeline.frames.length >= 5 && timeline.frames.length <= 30, "a page that never stops changing is recorded as it goes");
      check(html.includes("the end.") && timeline.frames.at(-1).t <= timeline.duration, "stopping keeps how the page was at the end");
      await record();
      now += 44990;
      marker.textContent = "at the limit.";
      await wait(5);
      now += 60;
      await wait(1500);
      opt("send").click();
      await wait(120);
      ({ timeline, html } = await last());
      check(timeline.duration === 45 && html.includes("at the limit.") && timeline.frames.at(-1).t === 45, "and so does the time limit");
      marker.remove();
    }
    lines.push("ALL PASSED (" + lines.length + " checks)");
  } catch (error) {
    lines.push("FAIL " + error.stack);
  }
  out.textContent = lines.join("\n");
  document.title = "done";
})();
