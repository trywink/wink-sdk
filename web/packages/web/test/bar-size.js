// The open bar is whole on the screen, every button to be tapped, in any window from 320 × 270: standing, closer together
// in a low one, lying down in a lower one; wherever Wink was left, on either side. Closed, it is back where it was.
(async () => {
  const out = document.getElementById("out"),
    lines = [];
  const check = (ok, label) => {
    if (!ok) throw Error(label);
    lines.push("PASS " + label);
  };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  try {
    localStorage.removeItem("wink-place");
    let receive;
    window.__testTransport = () => ({
      connect(f) {
        receive = f;
      },
      async refresh() {
        return true;
      },
      async send() {
        return "accepted";
      },
    });
    Wink.fonts = false;
    await Wink.start({ channels: { demo: {} } });
    const root = document.getElementById("wink-root").shadowRoot;
    const $ = sel => root.querySelector(sel),
      opt = id => $('[data-option="' + id + '"]');
    // Until the bar has finished opening or closing: a busy computer takes longer than the animation.
    const still = async () => {
      for (let i = 0; i < 200; i++) {
        await new Promise(requestAnimationFrame);
        await wait(20);
        if (
          getComputedStyle($(".bar")).opacity === ($(".dock").classList.contains("open") ? "1" : "0") &&
          !root.getAnimations().some(a => a.playState === "running" && $(".dock").contains(a.effect.target))
        )
          return;
      }
      throw Error("the bar never stops moving");
    };
    // The first time, clear of what a page keeps in its corner.
    const first = opt("mark").getBoundingClientRect();
    check(
      Math.abs((first.top + first.bottom) / 2 - Math.min(innerHeight * 0.8, innerHeight - 48)) < 2,
      "the first time, Wink is at four fifths of the height",
    );
    // A frame that is not shown yet has no height: Wink takes its place when it has one.
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;left:0;top:0;width:400px;height:0;border:0";
    document.body.append(frame);
    const inner = frame.contentWindow,
      script = inner.document.createElement("script");
    inner.__testTransport = () => ({
      connect() {},
      async refresh() {
        return true;
      },
    });
    script.textContent = [...document.scripts].find(s => s.textContent.includes("window.__testTransport(ch)")).textContent;
    inner.document.body.append(script);
    inner.Wink.fonts = false;
    await inner.Wink.start({ channels: { demo: {} } });
    await wait(100);
    frame.style.height = "600px";
    await wait(300);
    const shown = inner.document.getElementById("wink-root").shadowRoot.querySelector('[data-option="mark"]').getBoundingClientRect();
    check(
      Math.abs((shown.top + shown.bottom) / 2 - 480) < 2,
      "and in a frame that had no height at first (" + (shown.top + shown.bottom) / 2 + ")",
    );
    frame.remove();
    // One whose keyboard is up already as Wink starts.
    const typing = document.createElement("iframe");
    typing.style.cssText = "position:fixed;left:0;top:0;width:400px;height:600px;border:0";
    document.body.append(typing);
    const other = typing.contentWindow,
      again = other.document.createElement("script");
    Object.defineProperty(other.visualViewport, "height", { configurable: true, value: 300 });
    other.__testTransport = inner.__testTransport;
    again.textContent = script.textContent;
    other.document.body.append(again);
    other.Wink.fonts = false;
    await other.Wink.start({ channels: { demo: {} } });
    const over = other.document.getElementById("wink-root").shadowRoot.querySelector('[data-option="mark"]').getBoundingClientRect();
    check(Math.abs(over.bottom - 292) < 1, "with the keyboard up from the start, it is over it (" + over.bottom + ")");
    typing.remove();
    const names = ["capture", "record", "draw", "erase", "chat", "queue", "mark"];
    const inside = b => b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight;
    let dragged = []; // the bar at each step of a drag
    const drag = (x, y) => {
      dragged = [];
      const mark = opt("mark"),
        b = mark.getBoundingClientRect(),
        at = [b.left + b.width / 2, b.top + b.height / 2];
      mark.setPointerCapture = () => {};
      for (const [type, cx, cy] of [
        ["pointerdown", ...at],
        ["pointermove", (at[0] + x) / 2, (at[1] + y) / 2],
        ...[0, 0.25, 0.5, 0.75, 1].map(k => ["pointermove", at[0] + (x - at[0]) * k, at[1] + (y - at[1]) * k]),
        ["pointerup", x, y],
      ]) {
        mark.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            isPrimary: true,
            pointerId: 1,
            button: 0,
            buttons: type === "pointerup" ? 0 : 1,
            clientX: cx,
            clientY: cy,
          }),
        );
        if (type === "pointermove") dragged.push($(".bar").getBoundingClientRect());
      }
      mark.click(); // a drag's own click, which is not a tap
    };
    for (const [w, h, shape] of [
      [1280, 720, "standing"],
      [390, 700, "standing"],
      [375, 667, "standing"],
      [320, 568, "standing"],
      [640, 360, "lying"],
      [1000, 400, "compact"],
      [844, 340, "lying"],
      [667, 375, "compact"],
      [568, 320, "lying"],
      [480, 270, "lying"],
      [320, 270, "lying"],
    ])
      for (const dir of ["ltr", "rtl"]) {
        document.documentElement.dir = dir;
        document.title = "resize " + w + " " + h;
        for (let i = 0; i < 100 && !(document.title === "resized" && innerWidth === w && innerHeight === h); i++) await wait(50);
        check(innerWidth === w && innerHeight === h, w + "×" + h + " " + dir + ": the window has that size");
        for (const [where, x, y] of [
          ["bottom right", w - 60, h - 48],
          ["middle left", 48, h / 2],
          ["top right", w - 60, 48],
        ]) {
          drag(x, y);
          await still();
          const before = opt("mark").getBoundingClientRect().top,
            name = w + "×" + h + " " + dir + ", " + where;
          opt("mark").click();
          await still();
          check($(".dock").classList.contains("open"), name + ": it opens");
          const bar = $(".bar").getBoundingClientRect();
          check(
            inside(bar) &&
              (shape === "lying" ? bar.width > bar.height : bar.height > bar.width) &&
              (shape !== "compact" || bar.height < 360),
            name + ": the bar is whole, " + shape + " (" + Math.round(bar.width) + "×" + Math.round(bar.height) + ")",
          );
          const missed = names.filter(id => {
            const b = opt(id).getBoundingClientRect(),
              hit = root.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
            return !inside(b) || b.width < 32 || b.height < 44 || !opt(id).contains(hit);
          });
          check(!missed.length, name + ": every button is there to tap" + (missed.length ? ", but " + missed : ""));
          if (shape === "lying") {
            check(
              ![...root.querySelectorAll(".dock .tip")].some(t => t.getClientRects().length && +getComputedStyle(t).opacity),
              name + ": no label over the bar",
            );
            // Across, to the other side and back: whole at every step.
            for (const to of [x > w / 2 ? 60 : w - 60, x > w / 2 ? w - 60 : 60]) {
              drag(to, y);
              const out = dragged.filter(b => !inside(b)).map(b => Math.round(b.left) + "-" + Math.round(b.right));
              await still();
              check(
                !out.length && dragged.length === 6 && $(".dock").classList.contains("open"),
                name + ": dragged to " + to + " it is whole all the way" + (out.length ? ", but " + out : ""),
              );
            }
            // Closing, it goes as it was.
            opt("mark").click();
            for (let i = 0; i < 3; i++) {
              await new Promise(requestAnimationFrame);
              const b = $(".bar").getBoundingClientRect();
              if (+getComputedStyle($(".bar")).opacity)
                check(
                  b.width > b.height,
                  name + ": it still lies down as it goes (" + Math.round(b.width) + "×" + Math.round(b.height) + ")",
                );
            }
            await still();
            await wait(30);
            check(
              !$(".dock").classList.contains("flat"),
              name +
                ": and nothing of it stays once it has gone (" +
                $(".dock").className +
                ", " +
                getComputedStyle($(".bar")).opacity +
                ", " +
                root.getAnimations().map(a => a.transitionProperty + " " + a.playState + " " + a.effect.target.className) +
                ")",
            );
          } else {
            opt("mark").click();
            await still();
          }
          check(Math.abs(opt("mark").getBoundingClientRect().top - before) < 1, name + ": closed, Wink is where it was");
        }
      }
    // The on-screen keyboard leaves less to be seen, and Safari moves what is seen within the page: the mark and the
    // open bar are always in it, whole, and back at their place when the keyboard goes. A pinch is no keyboard.
    const viewport = window.visualViewport,
      seen = ["offsetLeft", "offsetTop", "width", "height", "scale"];
    const keyboard = async (left, top, width, height, scale = 1) => {
      [left, top, width, height, scale].forEach((value, i) => {
        Object.defineProperty(viewport, seen[i], { configurable: true, value });
      });
      viewport.dispatchEvent(new Event("scroll"));
      viewport.dispatchEvent(new Event("resize"));
      await still();
    };
    const gone = async () => {
      for (const name of seen) delete viewport[name];
      viewport.dispatchEvent(new Event("resize"));
      await still();
    };
    document.documentElement.dir = "ltr";
    document.title = "resize 390 700";
    for (let i = 0; i < 100 && !(document.title === "resized" && innerWidth === 390 && innerHeight === 700); i++) await wait(50);
    for (const [where, x, y] of [
      ["bottom right", 330, 652],
      ["top left", 48, 60],
    ]) {
      drag(x, y);
      await still();
      const at = () => opt("mark").getBoundingClientRect(),
        before = at(),
        saved = localStorage.getItem("wink-place");
      for (const [how, shape, ...part] of [
        ["", "lying", 0, 0, 390, 300],
        [", lower in the page", "compact", 0, 250, 390, 400],
        [", with the page enlarged", "lying", 80, 200, 300, 280, 1.3],
      ]) {
        await keyboard(...part);
        const [left, top, width, height] = part,
          name = "over the keyboard, " + where + how;
        const sees = b => b.left >= left && b.top >= top && b.right <= left + width && b.bottom <= top + height - 7.5;
        check(
          sees(at()) && Math.abs(at().top - top - Math.min(before.top, height - 72)) < 1,
          name +
            ": the mark is where it was on the screen, or right over the keyboard (" +
            Math.round(at().top) +
            "-" +
            Math.round(at().bottom) +
            ")",
        );
        opt("mark").click();
        await still();
        const bar = $(".bar").getBoundingClientRect(),
          missed = names.filter(id => {
            const b = opt(id).getBoundingClientRect();
            return !sees(b) || !opt(id).contains(root.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
          });
        check(
          sees(bar) && (shape === "lying") === bar.width > bar.height && !missed.length,
          name +
            ": the bar is whole, " +
            shape +
            " (" +
            Math.round(bar.top) +
            "-" +
            Math.round(bar.bottom) +
            ")" +
            (missed.length ? ", but " + missed : ""),
        );
        opt("mark").click();
        await still();
        await gone();
        check(
          Math.abs(at().top - before.top) < 1 && Math.abs(at().left - before.left) < 1 && localStorage.getItem("wink-place") === saved,
          name + ": and back at its place",
        );
      }
      await keyboard(100, 100, 195, 350, 2);
      check(Math.abs(at().top - before.top) < 1 && Math.abs(at().left - before.left) < 1, "a pinch does not move it, " + where);
      await gone();
    }
    // Dragged over the keyboard, that is its place on the screen from then on.
    await keyboard(0, 250, 390, 400);
    drag(330, 450);
    await still();
    await gone();
    check(Math.abs(opt("mark").getBoundingClientRect().top + 32 - 200) < 1, "dragged with the keyboard up, it stays there on the screen");
    // On a tablet the card stays beside the bar: both go over the keyboard, or the card alone where the bar has no room.
    document.title = "resize 1000 700";
    for (let i = 0; i < 100 && !(document.title === "resized" && innerWidth === 1000); i++) await wait(50);
    opt("mark").click();
    opt("chat").click();
    await still();
    await wait(300);
    const rects = () => [".bar", ".compose"].map(sel => $(sel).getBoundingClientRect()),
      [stood] = rects();
    for (const height of [500, 300]) {
      await keyboard(0, 0, 1000, height);
      await wait(300);
      const [bar, beside] = rects();
      check(
        height === 500 ? bar.top >= 0 && bar.bottom <= height - 7.5 : Math.abs(bar.top - stood.top) < 1,
        height + " left over the keyboard, beside a card: the bar " + (height === 500 ? "goes over it" : "stays"),
      );
      check(
        beside.top >= 0 && beside.bottom <= height && beside.right <= bar.left,
        height + " left over the keyboard: the card is over it, beside the bar",
      );
    }
    await gone();
    check(Math.abs(rects()[0].top - stood.top) < 1, "and the bar goes back");
    opt("close-card").click();
    opt("mark").click();
    await still();
    document.title = "resize 568 320";
    for (let i = 0; i < 100 && !(document.title === "resized" && innerHeight === 320); i++) await wait(50);
    // Lying down there is no room beside it: a panel takes its place, as on a phone.
    opt("mark").click();
    await wait(100);
    opt("chat").click();
    await wait(300);
    check(inside($(".compose").getBoundingClientRect()), "the card fits in the lowest window");
    document.documentElement.dir = "ltr";
    opt("close-card").click();
    await wait(250);
    // A panel on the bar, and the window becomes low, and tall again: over everything while there is no room beside it.
    const size = async (w, h) => {
      document.title = "resize " + w + " " + h;
      for (let i = 0; i < 100 && !(document.title === "resized" && innerWidth === w && innerHeight === h); i++) await wait(50);
      check(innerWidth === w && innerHeight === h, w + "×" + h + ": the window has that size, with a panel open");
      await wait(300);
    };
    for (const id of ["queue", "chat"]) {
      const panel = id === "queue" ? ".sheet.shown" : ".compose.shown",
        covered = () => {
          const p = $(panel).getBoundingClientRect(),
            b = $(".bar").getBoundingClientRect();
          return $(".bar").getClientRects().length > 0 && p.left < b.right && p.right > b.left && p.top < b.bottom && p.bottom > b.top;
        };
      const checkWide = () => {
        if (id === "queue") {
          check($(panel) && !$(".bar").getClientRects().length && !$(".mark").getClientRects().length, "Inbox replaces the dock");
        } else {
          check($(panel) && $(".dock.panel") && $(".bar").getClientRects().length > 0 && !covered(), "Chat sits beside the bar");
        }
      };
      await size(1280, 720);
      if (!$(".dock.open")) {
        opt("mark").click();
        await still();
      }
      opt(id).click();
      await wait(300);
      checkWide();
      await size(480, 270);
      check(
        $(panel) && $(".dock").classList.contains("away") && !covered(),
        id + ": in a low one it does not cover the bar's buttons: they are away",
      );
      await size(1280, 720);
      checkWide();
      opt(id === "queue" ? "close-queue" : "close-card").click();
      await wait(300);
    }
    // In a conversation «Send» keeps its word while it fits beside the tools, and the title is whole.
    const talk = await Wink.task("Something to talk about");
    receive({ receipts: [{ id: talk, state: "working", at: new Date().toISOString() }] });
    await wait(100);
    for (const [w, word] of [
      [402, true],
      [375, true],
      [320, false],
    ]) {
      document.title = "resize " + w + " 700";
      for (let i = 0; i < 100 && !(document.title === "resized" && innerWidth === w); i++) await wait(50);
      check(innerWidth === w, w + "×700: the window has that size (" + innerWidth + ", " + document.title + ")");
      for (let i = 0; i < 10 && !$(".replycard.shown"); i++) {
        if (!$(".sheet.shown")) opt("queue").click();
        await wait(250);
        $('.row[data-id="' + talk + '"]')?.click();
        await wait(250);
      }
      check($(".replycard.shown"), w + ": the conversation opens");
      await Promise.all(
        $(".replycard")
          .getAnimations()
          .map(a => a.finished),
      ); // it grows as it opens: measured when it has
      const foot = $(".composer .foot").getBoundingClientRect(),
        send = opt("talk-send").getBoundingClientRect(),
        title = $(".replycard h2");
      check(
        opt("talk-send").querySelector("span").offsetWidth > 20 === word && send.right <= foot.right + 1 && send.width >= 36,
        w +
          ": «Send» " +
          (word ? "with" : "without") +
          " its word, inside the card (" +
          [
            opt("talk-send").querySelector("span").offsetWidth,
            Math.round(send.width),
            Math.round(send.right),
            Math.round(foot.right),
            innerWidth,
            $(".replycard").className,
          ] +
          ")",
      );
      check(title.scrollWidth <= title.clientWidth + 1, w + ": the title is whole");
      opt("close-reply").click();
      await wait(250);
    }
    document.title = "resize 568 320";
    for (let i = 0; i < 100 && !(document.title === "resized" && innerHeight === 320); i++) await wait(50);
    if (!$(".dock.open")) opt("mark").click();
    await wait(100);
    opt("chat").click();
    await wait(300);
    // The keyboard takes the lower part of what is seen, not of the window: the card goes above it.
    await keyboard(0, 0, 568, 150);
    await wait(300);
    const above = $(".compose").getBoundingClientRect();
    check(above.top >= 0 && above.bottom <= 150, "with the keyboard up, the card is above it");
    await gone();
    opt("close-card").click();
    await wait(300);
    opt("mark").click();
    opt("record").click();
    await wait(100);
    check(
      inside($(".zbar").getBoundingClientRect()) && inside(opt("zone-whole").getBoundingClientRect()),
      "in a low window what to record fits",
    );
    // The recording's time goes over the lying bar, or under it at the top of the window.
    opt("zone-whole").click();
    const until = async (f, label) => {
      for (let i = 0; i < 200; i++) {
        if (f()) return;
        await wait(50);
      }
      throw Error(label);
    };
    await until(() => $(".bar .tip.rec"), "it never recorded");
    for (const [where, y] of [
      ["top", 48],
      ["bottom", innerHeight - 48],
    ]) {
      // folded, it still shows its Stop: no waiting for it to go
      if ($(".dock").classList.contains("open")) {
        opt("mark").click();
        await wait(500);
      }
      drag(innerWidth - 60, y);
      await wait(500);
      if (!$(".dock").classList.contains("open")) opt("mark").click();
      await still();
      const time = $(".bar .tip.rec").getBoundingClientRect(),
        bar = $(".bar").getBoundingClientRect();
      check(
        $(".dock").classList.contains("flat") && inside(time) && (where === "top" ? time.top >= bar.bottom : time.bottom <= bar.top),
        "recording, the bar lying at the " +
          where +
          ": its time is whole, " +
          (where === "top" ? "under" : "over") +
          " it (" +
          Math.round(time.top) +
          "-" +
          Math.round(time.bottom) +
          ", bar " +
          Math.round(bar.top) +
          "-" +
          Math.round(bar.bottom) +
          ", " +
          $(".dock").className +
          ")",
      );
    }
    out.textContent = lines.join("\n") + "\nALL PASSED (" + lines.length + " bar size checks)";
  } catch (e) {
    out.textContent = lines.join("\n") + "\nFAIL " + e.stack;
  } finally {
    document.documentElement.dir = "ltr";
    document.title = "done";
  }
})();
