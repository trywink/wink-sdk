// An area where the browser shares a window or a screen, as Safari and Firefox do: more than the page comes in the
// picture, at a scale of its own. The page is Chrome's own capture of this tab, placed in a larger picture with a bar
// above it and things moving beside it. The area is marked once (#found), or asked for again when it cannot be told for
// certain (#refused). What is shared stays for the next recording only when this page has been seen in it (#again).
(async () => {
  const out = document.getElementById("out"),
    lines = [];
  const check = (ok, label) => {
    if (!ok) throw Error(label);
    lines.push("PASS " + label);
  };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async (predicate, label) => {
    for (let i = 0; i < 200; i++) {
      if (predicate()) return;
      await wait(50);
    }
    throw Error(label + " " + JSON.stringify(__state()));
  };
  // Red all over; the area, blue with a green corner at each end.
  const area = { x: 90, y: 70, width: 300, height: 180 };
  document.body.style.cssText = "margin:0;background:red";
  const box = document.createElement("div");
  box.style.cssText = `position:fixed;left:${area.x}px;top:${area.y}px;width:${area.width}px;height:${area.height}px;background:blue`;
  for (const at of ["left:0;top:0", "right:0;top:0", "left:0;bottom:0", "right:0;bottom:0"])
    box.insertAdjacentHTML("beforeend", `<i style="position:absolute;${at};width:30px;height:30px;background:lime"></i>`);
  document.body.append(box);
  // Something always moves: a page at rest gives its capture nothing to send.
  const tick = document.createElement("p");
  let ticks = 0;
  tick.style.cssText = "position:fixed;right:20px;top:0;margin:0;color:#800";
  document.body.append(tick);
  const ticking = setInterval(() => {
    tick.textContent = "tick " + ticks++;
  }, 50);
  const finish = () => {
    out.textContent = lines.join("\n") + "\nALL PASSED (" + lines.length + " window area checks)";
  };
  window.CropTarget = undefined; // Chrome's alone
  let sent,
    how,
    feed,
    last,
    asked = 0;
  const real = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getDisplayMedia = async options => {
    asked++;
    if (how.moved) how.elsewhere = null; // chosen again: the window where the page is now
    if (how.silent) {
      void options.monitorTypeSurfaces; // Chrome reads it
      const stream = document.createElement("canvas").captureStream(0);
      stream.getVideoTracks()[0].getSettings = () => ({ displaySurface: how.surface });
      return (last = stream);
    }
    const tab = await real(options),
      page = document.createElement("video"),
      canvas = document.createElement("canvas");
    page.muted = true;
    page.srcObject = tab;
    await page.play();
    await wait(600);
    const ctx = canvas.getContext("2d"),
      w = Math.round(page.videoWidth * how.scale),
      h = Math.round(page.videoHeight * how.scale);
    how.wide = canvas.width = w + how.left + 160;
    how.high = canvas.height = h + how.top + 40;
    let n = 0;
    const late = [],
      from = performance.now();
    feed = setInterval(async () => {
      if (how.grows && performance.now() - from > how.grows) {
        how.grows = 0;
        how.grew = true;
        canvas.width = how.wide += 60;
        canvas.height = how.high += 30;
      }
      if (how.late) {
        late.push([performance.now(), await createImageBitmap(page)]);
        while (late[1]?.[0] <= performance.now() - how.late) late.shift()[1].close();
      }
      ctx.fillStyle = "#888";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      // Beside the page, black and white that comes and goes, taller than half the area.
      ctx.fillStyle = n++ % 8 < 4 ? "#000" : "#fff";
      ctx.fillRect(w + how.left + 40, 20, 80, 110);
      if (how.elsewhere) return how.elsewhere(ctx, performance.now());
      ctx.drawImage(how.late ? late[0][1] : page, how.left, how.top, w, h);
      how.beside?.(ctx, w + how.left + 10, n);
      if (how.covered) {
        ctx.fillStyle = "#c80";
        ctx.fillRect(how.left + ((area.x + 100) * w) / innerWidth, how.top, w, h);
      }
      ctx.fillStyle = "#777";
      ctx.fillRect(
        how.left + ((area.x + area.width / 2) * w) / innerWidth,
        how.top + ((area.y + area.height * 0.45) * h) / innerHeight,
        12,
        18,
      ); // the pointer
    }, 33);
    const stream = canvas.captureStream(30),
      track = stream.getVideoTracks()[0],
      stop = track.stop.bind(track);
    track.getSettings = () => ({ displaySurface: how.surface });
    track.stop = () => {
      clearInterval(feed);
      tab.getTracks().forEach(t => {
        t.stop();
      });
      stop();
    };
    return (last = stream);
  };
  // Wait for this capture's first encoded chunk before testing that a stop preserves it.
  // Leave the native recorder's timeslice and frame production unchanged.
  const NativeRecorder = window.MediaRecorder;
  const encoded = new WeakSet();
  window.MediaRecorder = class extends NativeRecorder {
    constructor(...args) {
      super(...args);
      const capture = how;
      this.addEventListener("dataavailable", event => {
        if (capture && event.data.size && this.stream.getVideoTracks().length) encoded.add(capture);
      });
    }
  };
  const waitForVideo = () => until(() => encoded.has(how), how.name + ": no video data before stopping");
  try {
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
    const enlarge = async scale => {
      document.title = "scale " + scale;
      await until(() => document.title === "scaled" && Math.abs(window.visualViewport.scale - scale) < 0.01, "the page was not enlarged");
      await wait(200);
    };
    const begin = async options => {
      // What is shared stays from one recording to the next: here the browser ends it, unless it is the same one again.
      if (!options.again)
        for (const track of last?.getTracks() ?? []) {
          track.stop();
          track.dispatchEvent(new Event("ended"));
        }
      how = { ...(options.again ? how : { scale: 1, left: 0, top: 80, surface: "window" }), ...options };
      sent = null;
      await wait(300);
      tap("record");
      const picker = $(".zonepick");
      picker.setPointerCapture = () => {};
      if (how.whole) {
        await wait(500);
        tap("zone-whole");
      } // Wink's bar is seen meanwhile, by the person and by what is shared
      else
        for (const [type, x, y] of [
          ["pointerdown", area.x, area.y],
          ["pointermove", area.x + area.width, area.y + area.height],
          ["pointerup", area.x + area.width, area.y + area.height],
        ])
          picker.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, clientX: x, clientY: y }));
      await until(() => __state().recording || !$(".record-error").hidden || $(".crop-picker"), how.name + ": nothing happened");
    };
    if (location.hash === "#found") {
      for (const options of [
        { name: "a window" },
        { name: "the same window again", again: true },
        { name: "a browser that does not say what it shares, twice the size", scale: 2, left: 70, top: 130, surface: undefined },
      ]) {
        const before = asked;
        await begin(options);
        check(__state().recording && !$(".crop-picker"), how.name + ": the area is marked once");
        check(
          asked === before + !options.again && last.active,
          how.name + (options.again ? ": and the browser is not asked again" : ": and the browser asked"),
        );
        await wait(1200);
        $(".pill").click();
        await until(() => __state().composing, how.name + ": no card after stopping");
        tap("send");
        await until(() => sent, how.name + ": nothing was sent");
        const movie = document.createElement("video"),
          sample = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        movie.muted = movie.playsInline = true;
        movie.src = URL.createObjectURL(sent.files[0][1]);
        let frames = 0,
          blink = 0,
          outside = 0,
          corners = 0;
        const look = () => {
          const w = (sample.canvas.width = movie.videoWidth),
            h = (sample.canvas.height = movie.videoHeight);
          sample.drawImage(movie, 0, 0);
          const at = (x, y) => sample.getImageData(Math.round(x), Math.round(y), 1, 1).data,
            [r, g, b] = at(w / 2, h / 4);
          frames++;
          if (r > 90 || g > 90 || b < 150) blink++;
          const all = sample.getImageData(0, 0, w, h).data;
          for (let i = 0; i < all.length; i += 4) if (all[i] > 170 && all[i + 1] < 90 && all[i + 2] < 90) outside++;
          if (
            [
              [8, 8],
              [w - 9, 8],
              [8, h - 9],
              [w - 9, h - 9],
            ].every(([x, y]) => {
              const c = at(x, y);
              return c[1] > 150 && c[2] < 130;
            })
          )
            corners++;
          if (!movie.ended) movie.requestVideoFrameCallback(look);
        };
        movie.requestVideoFrameCallback(look);
        movie.play().catch(() => {});
        await until(() => movie.ended || movie.error, how.name + ": the movie did not reach its end");
        check(
          !movie.error && frames > 3,
          how.name + ": the movie plays to its end (" + movie.videoWidth + "×" + movie.videoHeight + ", " + frames + " frames)",
        );
        check(!blink, how.name + ": the blink is not in it");
        check(corners === frames, how.name + ": the area whole, corner to corner");
        check(!outside, how.name + ": and nothing from outside it");
        check(!sent.manifest.recording.zone, how.name + ": already cut");
      }
      // All of the window: the squares are drawn once, in the middle of the page, and neither they nor Wink's own bar, which
      // was there an instant before, are in the movie.
      for (const [first, options] of [
        [true, { name: "all of a window" }],
        [false, { name: "all of it again, its picture late", again: true, late: 250 }],
      ]) {
        const before = asked;
        let drawnAt;
        const drawing = setInterval(() => {
          drawnAt ||= [...$(".stage").children].find(node => node.style.zIndex === "2147483647")?.getBoundingClientRect();
        }, 20);
        await begin({ ...options, whole: true });
        clearInterval(drawing);
        check(
          __state().recording && asked === before + first,
          how.name + ": it is recorded, and the browser " + (first ? "asked" : "did not ask"),
        );
        check(
          first
            ? Math.abs(drawnAt.x + drawnAt.width / 2 - innerWidth / 2) <= 1 &&
                Math.abs(drawnAt.y + drawnAt.height / 2 - innerHeight / 2) <= 1
            : !drawnAt,
          how.name + (first ? ": this page is looked for, in its middle" : ": and nothing is looked for"),
        );
        await wait(1000);
        $(".pill").click();
        await until(() => __state().composing, how.name + ": no card");
        tap("send");
        await until(() => sent, how.name + ": nothing was sent");
        const movie = document.createElement("video"),
          sample = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        movie.muted = movie.playsInline = true;
        movie.src = URL.createObjectURL(sent.files[0][1]);
        let frames = 0;
        const odd = [];
        const look = () => {
          sample.canvas.width = movie.videoWidth;
          sample.canvas.height = movie.videoHeight;
          sample.drawImage(movie, 0, 0);
          for (const [x, y] of [
            [innerWidth / 2 + 40, innerHeight / 2],
            [30, innerHeight / 2],
          ]) {
            // among the squares, and far from them
            const [r, g, b] = sample.getImageData(Math.round(how.left + x), Math.round(how.top + y), 1, 1).data;
            if (r < 215 || g > 60 || b > 60) odd.push(frames + ": " + [r, g, b]);
          }
          frames++;
          if (!movie.ended) movie.requestVideoFrameCallback(look);
        };
        movie.requestVideoFrameCallback(look);
        movie.play().catch(() => {});
        await until(() => movie.ended || movie.error, how.name + ": the movie did not reach its end");
        check(
          frames > 3 && movie.videoWidth === 2 * Math.floor(how.wide / 2) && !odd.length,
          how.name +
            ": all of it, and only the page from its first picture (" +
            movie.videoWidth +
            "×" +
            movie.videoHeight +
            ", " +
            frames +
            " frames) " +
            odd.slice(0, 3).join(" · "),
        );
      }
      // This window fills the screen, and the browser does not say which of the two it was given: an area is found all the same,
      // and it asks again for the next one.
      const outer = ["outerWidth", "outerHeight"].map(key => [key, Object.getOwnPropertyDescriptor(window, key)]);
      for (const [of, key, value] of [
        [screen, "width", how.wide],
        [screen, "height", how.high],
        [window, "outerWidth", how.wide],
        [window, "outerHeight", how.high],
      ])
        Object.defineProperty(of, key, { value, configurable: true });
      for (const again of [false, true]) {
        const before = asked;
        await begin({
          name: "an area of this window, or of the whole screen" + (again ? ", again" : ""),
          surface: undefined,
          whole: false,
          late: 0,
          again,
        });
        check(__state().recording && !$(".crop-picker") && asked === before + 1, how.name + ": marked once, and the browser asked");
        await waitForVideo();
        $(".pill").click();
        await until(() => __state().composing, how.name + ": no card");
        tap("discard");
      }
      delete screen.width;
      delete screen.height;
      for (const [key, was] of outer) Object.defineProperty(window, key, was);
      // Marked once too, whatever is round the page or however late its picture comes.
      const terminal = (ctx, x, n) => {
        // a line more each time, white on black
        ctx.fillStyle = "#000";
        ctx.fillRect(x, 0, 150, how.high);
        ctx.fillStyle = "#fff";
        ctx.font = "13px monospace";
        for (let y = 14, i = Math.floor(n / 4); y < how.high; y += 16, i++)
          ctx.fillText(
            String((i * 7919) % 99991)
              .repeat(4)
              .slice(0, 8 + ((i * 5) % 11)),
            x + 4,
            y,
          );
      };
      const whole = { ...area };
      for (const options of [
        { name: "a window partly off the screen", surface: undefined, left: -80 },
        { name: "a terminal that scrolls beside", surface: undefined, beside: terminal },
        { name: "a small area with the pointer on it", area: { width: 60, height: 60 } },
        { name: "a small area at the edge of the page", area: { x: 0, width: 60, height: 60 } },
        { name: "a window that changes size as it is looked for", grows: 900 },
        { name: "a picture that comes 400 ms late", late: 400 },
        { name: "a page already enlarged", enlarged: 1.5 },
      ]) {
        Object.assign(area, whole, options.area);
        Object.assign(box.style, { left: area.x + "px", top: area.y + "px", width: area.width + "px", height: area.height + "px" });
        if (options.enlarged) {
          // marked inside what is seen, as a person does: where that starts is up to the browser
          await enlarge(options.enlarged);
          const seen = window.visualViewport;
          Object.assign(area, { x: seen.offsetLeft + 60, y: seen.offsetTop + 40, width: 200, height: 120 });
        }
        let drawnAs;
        const drawing = setInterval(() => {
          drawnAs ||= [...$(".stage").children].find(node => node.style.zIndex === "2147483647")?.children.length;
        }, 20);
        await begin(options);
        clearInterval(drawing);
        check(drawnAs === 16, how.name + ": sixteen squares, whatever the area's size");
        const once = __state().recording && !$(".crop-picker"),
          scale = window.visualViewport.scale;
        if (options.enlarged) {
          check(Math.abs(scale - options.enlarged) < 0.01, "the page is enlarged (" + scale + ")");
        }
        check(once, how.name + ": marked once");
        if (options.grows) check(how.grew, how.name + ": and it did change");
        await waitForVideo();
        $(".pill").click();
        await until(() => __state().composing, how.name + ": no card");
        if (options.area) {
          // only the area, not the larger square drawn round it
          tap("send");
          await until(() => sent, how.name + ": nothing was sent");
          const movie = document.createElement("video"),
            sample = document.createElement("canvas").getContext("2d");
          movie.muted = true;
          movie.src = URL.createObjectURL(sent.files[0][1]);
          await movie.play();
          await wait(100);
          const w = (sample.canvas.width = movie.videoWidth),
            h = (sample.canvas.height = movie.videoHeight);
          sample.drawImage(movie, 0, 0);
          const all = sample.getImageData(0, 0, w, h).data;
          let red = 0;
          for (let i = 0; i < all.length; i += 4) if (all[i] > 170 && all[i + 1] < 90 && all[i + 2] < 90) red++;
          check(
            w <= area.width && h <= area.height && w >= area.width - 6 && h >= area.height - 6 && !red,
            how.name + ": only the area is in the movie (" + w + "×" + h + ", " + red + " of what is round it)",
          );
        } else tap("discard");
        if (options.enlarged) await enlarge(1);
      }
      Object.assign(area, whole);
      return finish();
    }
    if (location.hash === "#again") {
      // Another window chosen by mistake is recorded, and can be put right in the next one.
      // A tab can go to another window, too: what is shared would show the old one.
      const resized = () => dispatchEvent(new Event("resize")),
        other = () => {};
      for (const [name, asks, kept, options, change] of [
        ["another window, all of it", 1, false, { elsewhere: other }],
        ["another again", 1, false, { elsewhere: other }],
        ["this one, all of it", 1, true, {}],
        ["this one again", 0, true, {}],
        ["this one, resized", 0, true, {}, resized],
        ["the tab in a window of its own", 1, true, { elsewhere: other, moved: true }, resized],
        ["an area, the tab in another window again", 1, true, { elsewhere: other, moved: true, whole: false }, resized],
      ]) {
        const before = asked,
          stream = last;
        change?.();
        await begin({ name, whole: true, again: before > 0, elsewhere: undefined, moved: false, ...options });
        check(
          __state().recording && !$(".crop-picker") && asked === before + asks && (!asks || !stream?.active),
          name + ": recorded, and the browser " + (asks ? "asked for it" : "did not ask"),
        );
        await wait(500);
        $(".pill").click();
        await until(() => __state().composing, name + ": no card");
        tap("discard");
        check(last.active === kept, name + ": " + (kept ? "it stays for the next one" : "it is let go as it ends"));
      }
      // An area that is not found in what stays may be another window by now: it goes when its still picture is closed.
      await begin({
        name: "an area of this one, half covered",
        again: true,
        elsewhere: undefined,
        moved: false,
        whole: false,
        covered: true,
      });
      check($(".crop-picker") && last.active, how.name + ": it is marked on what stays");
      $(".crop-picker .x").click();
      await until(() => !$(".crop-picker"), "the picker stayed");
      check(!last.active, how.name + ": and closing it lets it go");
      // What stays and gives no more pictures.
      await begin({ name: "this one, once more", whole: true });
      await wait(500);
      $(".pill").click();
      await until(() => __state().composing, how.name + ": no card");
      tap("discard");
      check(last.active, how.name + ": it stays");
      const { play } = HTMLMediaElement.prototype;
      HTMLMediaElement.prototype.play = () => new Promise(() => {});
      await begin({ name: "an area, with no more pictures", again: true, whole: false });
      HTMLMediaElement.prototype.play = play;
      check(
        !__state().recording && $(".record-error").textContent.includes("start recording") && !$(".crop-picker") && !last.active,
        how.name + ": it says so, and lets it go",
      );
      $(".record-error").hidden = true;
      // Given up while the squares are looked for: nothing is recorded or left on the page. With its tab hidden they cannot be
      // seen, and the area is asked for again.
      const drawn = () => [...$(".stage").children].some(node => node.style.zIndex === "2147483647");
      const giveUp = {
        Escape: () => dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })),
        "a hidden tab": () => {
          Object.defineProperty(document, "hidden", { value: true, configurable: true });
          document.dispatchEvent(new Event("visibilitychange"));
        },
      };
      for (const [what, stop] of Object.entries(giveUp)) {
        const started = begin({ name: what + " while it looks" }).catch(() => {});
        await until(drawn, what + ": no squares");
        await wait(200);
        stop();
        await wait(2500);
        check(
          !__state().recording && !drawn() && !$(".crop-picker") === (what === "Escape") && last.active === (what !== "Escape"),
          what + " while it looks: nothing is left" + (what === "Escape" ? "" : ", and the area is asked for again"),
        );
        delete document.hidden;
        document.dispatchEvent(new Event("visibilitychange"));
        $(".record-error").hidden = false;
        await started;
        $(".record-error").hidden = true;
        $(".crop-picker .x")?.click();
      }
      return finish();
    }
    // Every change of tone, the page's own before and after it included. A flash is two of them: three a second is six.
    const tones = [];
    new MutationObserver(all => {
      for (const { target, addedNodes, removedNodes } of all) {
        const blinks = node => node.style?.zIndex === "2147483647";
        if (blinks(target) || [...addedNodes, ...removedNodes].some(blinks)) {
          tones.push(performance.now());
          break;
        }
      }
    }).observe($(".stage"), { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
    const match = window.matchMedia.bind(window);
    // Other windows that go from black to white too: a terminal's cursor, and a film of the area's shape cut in squares.
    const cursor = (ctx, now) => {
      ctx.fillStyle = "#1e1e1e";
      ctx.fillRect(0, 0, how.wide, how.high);
      if ((now + how.phase) % 1000 < 500) {
        ctx.fillStyle = "#fff";
        ctx.fillRect(40, 90, 20, 12);
      }
    };
    let cut = 0,
      squares = [];
    const film = (ctx, now) => {
      if (now > cut) {
        cut = now + 200 + 400 * Math.random();
        squares = squares.length && Math.random() < 0.5 ? squares.map(w => !w) : Array.from({ length: 16 }, () => Math.random() < 0.5);
      }
      squares.forEach((w, i) => {
        ctx.fillStyle = w ? "#fff" : "#000";
        ctx.fillRect(area.x + (i % 4) * 75, 80 + area.y + Math.floor(i / 4) * 45, 75, 45);
      });
    };
    for (const options of [
      { name: "another window", elsewhere: () => {} },
      ...[0, 250, 500, 750].map(phase => ({ name: "a terminal, its cursor " + phase + " ms on", elsewhere: cursor, phase })),
      ...[1, 2, 3, 4].map(n => ({ name: "a film, " + n, elsewhere: film })),
      { name: "the area half covered", covered: true },
      { name: "another window, less motion", elsewhere: () => {}, less: true },
    ]) {
      tones.length = 0;
      window.matchMedia = q =>
        q.includes("reduced-motion") ? { matches: Boolean(options.less), addEventListener() {}, removeEventListener() {} } : match(q);
      await begin(options);
      const most = Math.max(...tones.map(from => tones.filter(t => t >= from && t < from + 1000).length));
      check(
        tones.length === (how.less ? 3 : 5) && most <= 3,
        how.name +
          ": " +
          (how.less ? "one blink" : "two blinks") +
          ", at most " +
          most +
          " changes in a second (" +
          tones.map(t => Math.round(t - tones[0])).join(", ") +
          " ms)",
      );
      check($(".crop-picker") && !__state().recording, how.name + ": the area is asked for, never guessed");
      $(".crop-picker .x").click();
      await until(() => !$(".crop-picker"), "the picker stayed");
    }
    window.matchMedia = match;
    // The worst that another window can do over a small area: two halves that turn round at the very moment Wink's squares
    // do, and go when they go. As the squares are drawn at random, here they are given the simplest pattern there is.
    const kept = { ...area },
      random = crypto.getRandomValues.bind(crypto);
    const halves = ctx => {
      const own = [...$(".stage").children].find(node => node.style.zIndex === "2147483647");
      if (!own) return;
      const turned = own.style.filter !== "none";
      const { width: w, height: h } = area,
        x = area.x + 6,
        y = how.top + area.y + 6; // about where the area would be
      ctx.fillStyle = turned ? "#000" : "#fff";
      ctx.fillRect(x, y, w, h / 2);
      ctx.fillStyle = turned ? "#fff" : "#000";
      ctx.fillRect(x, y + h / 2, w, h / 2);
    };
    crypto.getRandomValues = list =>
      list.forEach((_, i) => {
        list[i] = i % 4 < 2;
      }) || list;
    for (const [where, x, y] of [
      ["in the page", 120, 90],
      ["in its corner", 0, 0],
    ])
      for (const size of [24, 32, 48]) {
        Object.assign(area, { x, y, width: size, height: size });
        await begin({ name: "two halves that turn in another window, an area of " + size + " " + where, elsewhere: halves });
        check($(".crop-picker") && !__state().recording, how.name + ": asked for, never guessed");
        $(".crop-picker .x").click();
        await until(() => !$(".crop-picker"), "the picker stayed");
      }
    crypto.getRandomValues = random;
    Object.assign(area, kept);
    await begin({ name: "a picture that never comes", silent: true });
    check(
      !__state().recording &&
        !$(".record-error").hidden &&
        $(".record-error").textContent.includes("start recording") &&
        !$(".crop-picker") &&
        !last.active,
      how.name + ": it says so, lets it go, and frees the controls",
    );
    $(".record-error").hidden = true;
    // Were it a screen, which not every browser says, the page can move away from the area: what was recorded so far is kept.
    await begin({ name: "a screen", surface: undefined });
    await until(() => __state().recording, "a screen: it never started");
    await waitForVideo();
    Object.defineProperty(window, "screenX", { value: window.screenX + 40, configurable: true });
    await until(() => __state().composing, "a screen: it went on after its window moved");
    check(true, "a screen whose window moves: recording stops, and what was recorded is kept");
    tap("discard");
    // It moves with the browser still asking for the microphone: nothing had begun, and that is said, with the card back.
    const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let answer,
      tracks = [];
    navigator.mediaDevices.getUserMedia = async () => {
      await new Promise(go => {
        answer = go;
      });
      const mic = new AudioContext().createMediaStreamDestination().stream;
      tracks = mic.getTracks();
      return mic;
    };
    tap("chat");
    await until(() => __state().composing, "no card");
    $(".compose textarea").value = "kept words";
    $(".compose textarea").dispatchEvent(new Event("input", { bubbles: true }));
    const asking = begin({ name: "a screen that moves under the microphone's question", surface: undefined });
    await until(() => answer, "the microphone was not asked for");
    Object.defineProperty(window, "screenX", { value: window.screenX + 40, configurable: true });
    await asking;
    check(
      !__state().recording && !$(".record-error").hidden && $(".record-error").textContent.includes("start recording"),
      how.name + ": it says that it did not start",
    );
    await until(() => __state().composing && $(".compose textarea").value === "kept words", how.name + ": the card did not come back");
    answer();
    await wait(300);
    check(
      !__state().recording && tracks.length && tracks.every(track => track.readyState === "ended"),
      how.name + ": and nothing stays on",
    );
    navigator.mediaDevices.getUserMedia = ask;
    $(".record-error").hidden = true;
    tap("discard");
    // Closer with two fingers, or a page of another size: something else would be under the area.
    for (const [what, of, key, value] of [
      ["a pinch", window.visualViewport, "scale", 1.25],
      ["a page of another size", window, "innerWidth", innerWidth - 40],
    ]) {
      await begin({ name: what });
      await until(() => __state().recording, what + ": it never started");
      await waitForVideo();
      const own = Object.getOwnPropertyDescriptor(of, key);
      Object.defineProperty(of, key, { value, configurable: true });
      try {
        await until(() => __state().composing, what + ": it went on");
      } finally {
        own ? Object.defineProperty(of, key, own) : delete of[key];
      }
      check(true, what + " stops it, and what was recorded is kept");
      // The browser tells a pinch as a wheel with Control: it is not the page being used.
      dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY: -20 }));
      await wait(300);
      check(__state().composing, what + ": the card stays open");
      tap("discard");
    }
    // Let go past the page's edge: as far as the page goes, and still marked once.
    const past = area.width;
    area.width = innerWidth - area.x + 60;
    await begin({ name: "an area let go past the edge" });
    check(__state().recording && !$(".crop-picker"), how.name + ": marked once");
    area.width = past;
    await waitForVideo();
    $(".pill").click();
    await until(() => __state().composing, how.name + ": no card");
    tap("discard");
    await begin({ name: "a window" });
    await waitForVideo();
    Object.defineProperty(window, "screenX", { value: window.screenX + 40, configurable: true });
    await wait(300);
    check(__state().recording, "a window that moves takes its picture with it: recording goes on");
    finish();
  } catch (e) {
    out.textContent = lines.join("\n") + "\nFAIL " + e.stack;
  } finally {
    clearInterval(feed);
    window.MediaRecorder = NativeRecorder;
    clearInterval(ticking);
    document.title = "done";
  }
})();
