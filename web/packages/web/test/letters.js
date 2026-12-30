// The letters follow the size chosen in the browser, up to a point, and never the page's own; every button still holds
// its words, on a phone too.
(async () => {
  const out = document.getElementById("out"),
    lines = [];
  const check = (ok, label) => {
    if (!ok) throw Error(label);
    lines.push("PASS " + label);
  };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const said = async (title, answer) => {
    document.title = title;
    for (let i = 0; i < 200 && document.title !== answer; i++) await wait(50);
    check(document.title === answer, title);
  };
  try {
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
    // Keep these test faces out of text layout and control when their promises settle.
    const faces = [400, 600].map(weight => {
      const face = new FontFace("Wink Inter", "local(Arial)", { weight: String(weight), unicodeRange: "U+E000" });
      let finish;
      Object.defineProperty(face, "status", { value: "loading" });
      Object.defineProperty(face, "loaded", { value: new Promise(resolve => (finish = resolve)) });
      document.fonts.add(face);
      return finish;
    });
    await said("letters 16", "chosen");
    await Wink.start({ channels: { demo: {} } });
    const root = document.getElementById("wink-root").shadowRoot;
    const $ = sel => root.querySelector(sel),
      opt = id => $('[data-option="' + id + '"]');
    const id = await Wink.task("A task with quite a long name to talk about");
    receive({ receipts: [{ id, state: "working", at: new Date().toISOString() }] });
    const px = sel => Math.round(parseFloat(getComputedStyle($(sel)).fontSize) * 10) / 10;
    const panel = async () => {
      for (let i = 0; i < 20 && !$(".sheet.shown"); i++) {
        opt("queue").click();
        await wait(300);
      }
    };
    const wholeTabs = () => {
      const tabs = $(".seg");
      const labels = [...tabs.querySelectorAll(".lab")];
      const end = tabs.lastElementChild.getBoundingClientRect().right;
      return (
        end <= tabs.getBoundingClientRect().right - 3.5 &&
        labels.every(label => label.scrollWidth <= label.clientWidth && label.scrollHeight <= label.clientHeight)
      );
    };
    await said("resize 390 700", "resized");
    await panel();
    const [all, toSend, working] = [...root.querySelectorAll(".seg button")].map(button => button.offsetWidth);
    check(
      wholeTabs() && getComputedStyle($(".seg")).columnGap === "4px" && Math.abs(all - toSend) <= 1 && working > all,
      "the longest tab gets the width it needs before the others share the rest: " + [all, toSend, working],
    );
    // Emulate the wider glyphs of a late font without depending on download timing.
    const labels = [...root.querySelectorAll(".seg .lab")];
    for (const label of labels) label.style.letterSpacing = "3px";
    faces[0]();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    check(wholeTabs() && $(".seg").dataset.fit !== "", "a late font refits the open tabs without resizing");
    for (const label of labels) label.style.letterSpacing = "";
    faces[1]();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    check(wholeTabs() && $(".seg").dataset.fit === "", "a narrower font restores the roomy tabs");
    await said("resize 320 700", "resized");
    await wait(200);
    check(wholeTabs(), "all three tabs fit a narrow phone");
    await said("resize 402 700", "resized");
    await panel();
    check(px(".row b") === 15 && px(".row small") === 13, "as drawn, with the usual size");
    document.documentElement.style.fontSize = "62.5%";
    dispatchEvent(new Event("resize"));
    check(px(".row b") === 15, "a page's own size changes nothing");
    for (const [chosen, title, small] of [
      [18, 16.9, 14.6],
      [20, 18.8, 16.3],
      [32, 18.8, 16.3],
      [9, 12.3, 10.7],
    ]) {
      await said("letters " + chosen, "chosen");
      document.dispatchEvent(new Event("visibilitychange"));
      await wait(100);
      check(
        Math.abs(px(".row b") - title) < 0.15 && Math.abs(px(".row small") - small) < 0.15,
        chosen + ": the letters follow (" + px(".row b") + ", " + px(".row small") + ")",
      );
    }
    await said("letters 24", "chosen");
    const cut = box =>
      [...box.querySelectorAll("button,h2")]
        .filter(
          b =>
            b.checkVisibility({ visibilityProperty: true }) &&
            b.innerText?.trim() &&
            (b.scrollWidth > b.clientWidth + 5 || b.scrollHeight > b.clientHeight + 9),
        )
        .map(b => b.innerText.trim());
    for (const w of [402, 390, 375, 320]) {
      await said("resize " + w + " 700", "resized");
      await wait(200);
      const name = w + " wide with the largest letters: ";
      await panel();
      await wait(200);
      check(wholeTabs(), name + "all three tabs keep their names and counts");
      check(!cut($(".sheet")).length, name + "the Inbox is whole" + cut($(".sheet")).join());
      $(".row b").click();
      await wait(400);
      check($(".replycard.shown") && !cut($(".replycard")).length, name + "so is a conversation" + cut($(".replycard")).join());
      opt("close-reply").click();
      await wait(300);
      if (!$(".dock.open")) {
        opt("mark").click();
        await wait(300);
      }
      opt("chat").click();
      await wait(400);
      check($(".compose.shown") && !cut($(".compose")).length, name + "and the card" + cut($(".compose")).join());
      opt("close-card").click();
      await wait(300);
    }
    lines.push("ALL PASSED (" + lines.length + " letter checks)");
  } catch (error) {
    lines.push("FAIL " + (error.stack || JSON.stringify(error)));
  }
  out.textContent = lines.join("\n");
  document.title = "done";
})();
