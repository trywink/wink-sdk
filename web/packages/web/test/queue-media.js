// Exercise the real sealed-channel queue against an in-memory transport.
// No key pair, remote relay, device permission or network connection.
(async () => {
  const lines = [],
    out = document.getElementById("out");
  const check = (ok, label) => {
    if (!ok) throw Error(label);
    lines.push("PASS " + label);
    out.textContent = lines.join("\n");
  };
  const wait = (ms = 70) => settle(ms);
  // The list alone, with no change of a row under a key of its own.
  const leaveList = rows => {
    localStorage.setItem("wink-sent", JSON.stringify(rows));
    for (const key of Object.keys(localStorage).filter(key => key.startsWith("wink-sent:"))) {
      localStorage.removeItem(key);
      dispatchEvent(new StorageEvent("storage", { key }));
    }
  };
  const invalid = { refused: "invalidMedia", code: "invalid_media" };
  const sent = [],
    edits = [],
    withdrawals = [],
    releases = [],
    prompts = [];
  let rounds = 0;
  let rests = 0;
  let withdraw = () => "accepted";
  let receive,
    next = () => "accepted",
    edit = () => "accepted",
    confirm = false,
    reach = false;
  window.__testTransport = channel => ({
    connect(fn) {
      receive = fn;
    },
    idle() {
      rests++;
    },
    async refresh() {
      rounds++;
      return reach;
    },
    async send(manifest, files) {
      sent.push({ channel, manifest, files });
      return next(manifest);
    },
    async edit(manifest, files) {
      edits.push({ channel, manifest, files });
      return edit(manifest, files);
    },
    async withdraw(id) {
      withdrawals.push(id);
      return withdraw(id);
    },
    async release(id) {
      releases.push(id);
    },
  });
  window.confirm = () => {
    throw Error("the browser's own question");
  };
  let asked = true; // whether what Wink asks is answered here, with «confirm»
  setInterval(() => {
    const box = document.getElementById("wink-root")?.shadowRoot.querySelector(".asking");
    if (!asked || !box || box.hidden) return;
    prompts.push(box.innerText);
    box.querySelector('[data-option="ask-' + (confirm ? "yes" : "no") + '"]').click();
  }, 5);
  const clip = value => ({ kind: "video", files: [["video.webm", new Blob([value], { type: "video/webm" })]] });
  const bad = { files: [new File([Uint8Array.of(26, 69, 223, 163)], "voice.webm", { type: "audio/webm" })] };
  try {
    localStorage.clear();
    Wink.fonts = false;
    Wink.loadSealed = async () => ({ sealedTransport: window.__testTransport });
    await Wink.start({ channels: { demo: { channel: "11".repeat(16), relay: "https://demo.invalid" } } });
    await wait(550);
    receive({ presence: { handles: { voice: true, recordings: true, captures: true } }, pairing: "paired" });
    const root = document.getElementById("wink-root").shadowRoot;
    const $ = sel => root.querySelector(sel),
      opt = id => $('[data-option="' + id + '"]');
    const { send, flushUnsent, store, rows } = __overlay;
    const item = id => rows().find(x => x.id === id);
    const row = id => $('.row[data-id="' + id + '"]');
    const discard = id => row(id)?.querySelector('[data-option="discard"]');
    const menuOn = id =>
      row(id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 300 }));
    const flush = async () => {
      for (let i = 0; i < 5; i++) await flushUnsent();
    };
    const write = words => {
      const el = $("textarea");
      el.value = words;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };

    const last = await send({ text: "last delivery", attachment: clip("last") });
    receive({ receipts: [{ id: last.id, state: "done", at: new Date(Date.now() - 2 * 86400000).toISOString() }] });
    const beforeRest = { rounds, rests };
    await __overlay.refresh();
    await wait();
    check(rounds === beforeRest.rounds && rests > beforeRest.rests, "the last receipt lets the channel rest locally");
    check(releases.includes(last.id) && !(await store.get(last.id)), "the last completed task loses its keys and expired files at rest");
    leaveList([]);
    sent.length = releases.length = 0;

    const full = "👩‍🚀".repeat(278) + "e\u0301🇪🇸",
      excess = full + "x";
    opt("chat").click();
    check($(".sheet h2").textContent === "Inbox", "compact Inbox title");
    const ring = $("#card-remaining");
    check(
      ring.closest(".draft-field") &&
        ring.previousElementSibling === $("textarea") &&
        opt("discard").nextElementSibling === opt("send") &&
        !ring.textContent &&
        ring.getAttribute("aria-label").includes("280"),
      "the accessible ring is inside the draft field",
    );
    const draft = $("textarea");
    if (!$(".compose").classList.contains("compact")) {
      write("a\nb\nc\nd\ne");
      const style = getComputedStyle(draft);
      check(
        style.borderStyle === "solid" &&
          style.borderWidth === "1px" &&
          style.backgroundColor !== getComputedStyle($(".compose")).backgroundColor &&
          style.backgroundColor !== "rgba(0, 0, 0, 0)",
        "draft has a filled surface and a complete outline",
      );
      check(
        [style.paddingTop, style.paddingLeft, style.paddingBottom].every(v => v === "8px") &&
          parseFloat(style.paddingRight) >= ring.offsetWidth + 10,
        "draft insets keep the caret clear of the border and counter",
      );
      check(
        draft.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) >= 5 * parseFloat(style.lineHeight) &&
          draft.scrollHeight <= draft.clientHeight + 1,
        "five whole lines fit without scrolling",
      );
      const fiveLines = draft.clientHeight;
      write("a\nb\nc\nd\ne\nf");
      draft.scrollTop = draft.scrollHeight;
      check(
        draft.clientHeight === fiveLines && draft.scrollTop >= parseFloat(style.lineHeight) - 1,
        "sixth line scrolls inside the five-line editor",
      );
    }
    write("x".repeat(259));
    const arc = ring.querySelector(".arc");
    const [drawn, circumference] = arc.getAttribute("stroke-dasharray").split(" ").map(Number);
    check(
      !ring.textContent && Math.abs(drawn / circumference - 259 / 280) < 0.001 && getComputedStyle(arc).vectorEffect === "none",
      "21 remaining shows partial progress only",
    );
    for (const n of [20, 1]) {
      write("x".repeat(280 - n));
      check(
        ring.classList.contains("near") && !ring.classList.contains("full") && ring.textContent === String(n),
        "amber countdown at " + n,
      );
    }
    for (const over of [99, 100, 1000, 10000]) {
      write("a".repeat(280 + over));
      const label = ring.querySelector("span");
      check(
        ring.textContent === "-" + over &&
          label.offsetWidth <= 28 &&
          label.offsetHeight <= 14 &&
          ring.querySelector("svg").getBoundingClientRect().width > 0,
        "negative count fits inside ring at -" + over,
      );
    }
    const byteLimit = "ab" + "\u0301".repeat(2499);
    write(byteLimit + "x");
    check(
      opt("send").disabled &&
        ring.getAttribute("aria-label").includes("Bytes remaining") &&
        !$("#card-remaining-error").hidden &&
        $("#card-remaining-error").textContent.includes("byte limit"),
      "5,001 UTF-8 bytes block a short draft",
    );
    write(byteLimit);
    check(!opt("send").disabled && $("#card-remaining-error").hidden && ring.textContent === "0 B", "5,000 UTF-8 bytes fit a short draft");
    write(excess);
    check(
      ring.classList.contains("full") && ring.textContent === "-1" && opt("send").disabled && $("textarea").value === excess,
      "an overlong paste is preserved and blocks submission",
    );
    check(getComputedStyle(ring.querySelector("svg")).width === "34px", "negative balance uses the larger ring");
    write(full);
    check(
      ring.classList.contains("full") && ring.textContent === "0" && !opt("send").disabled,
      "deleting one grapheme restores submission, including ZWJ emoji, accents and flags",
    );
    opt("discard").click();
    check(!prompts.length && !draft.value && !__state().composing, "discard clears the draft without confirmation");
    opt("capture").click();
    opt("zone-whole").click();
    write("Preview draft");
    $(".compose .hthumb").click();
    for (let i = 0; i < 80 && !$(".viewer iframe"); i++) await wait(25); // it opens once its files are read
    const frame = $(".viewer iframe");
    check(
      !$(".viewer").hidden &&
        frame?.getAttribute("sandbox") === "" &&
        frame.srcdoc.includes("default-src 'none'") &&
        !/<(script|base|iframe)\b/i.test(frame.srcdoc),
      "a page draft opens in an inert sandbox without external resources",
    );
    write("Preview still open");
    check(!$(".viewer").hidden, "refreshing the draft keeps the attachment open");
    $(".viewer").click();
    check(
      $(".viewer").hidden && !$(".viewer iframe") && $("textarea").value === "Preview still open",
      "backdrop dismisses the viewer without discarding the draft",
    );
    confirm = false;
    opt("discard").click();
    await wait(450);
    check(!prompts.length, "discarding a capture does not prompt");
    const scope = ":" + JSON.stringify(["https://demo.invalid", "11".repeat(16)]);
    check(
      !draft.value && !(await store.get("draft" + scope)) && !(await store.get("draft-text" + scope)),
      "discard deletes persisted capture and delayed text only for this channel",
    );
    const validID = await Wink.task(full);
    const calls = sent.length;
    check(
      validID && (await Wink.task(excess)) === null && (await Wink.reply(validID, excess)) === null && sent.length === calls,
      "task and reply APIs enforce the grapheme limit before transport",
    );
    for (const result of [invalid, "accepted"]) {
      let release;
      next = () =>
        new Promise(resolve => {
          release = resolve;
        });
      opt("capture").click();
      opt("zone-whole").click();
      write("first");
      opt("send").click();
      for (let i = 0; i < 80 && !release; i++) await wait(25);
      const beforeDiscard = prompts.length,
        id = sent.at(-1).manifest.id;
      opt("discard").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      check(
        !__state().composing &&
          !__state().open &&
          prompts.length === beforeDiscard &&
          item(id)?.unsent &&
          item(id).handed &&
          (await store.get(id))?.manifest.text === "first",
        "the folded composer cannot discard the durable in-flight task",
      );
      opt("chat").click();
      write("second");
      release(result);
      await wait();
      if (result === invalid)
        check(
          item(id)?.mediaError === "invalid_media" && !!(await store.get(id)),
          "a late media refusal leaves the task and files in the Inbox",
        );
      check(
        __state().composing && $("textarea").value === "second" && !opt("send").disabled && $(".compose .limit").hidden,
        "an old " + (result === invalid ? "refusal" : "acceptance") + " cannot close or block a new draft",
      );
      opt("discard").click();
    }

    next = () => "unreachable";
    const original = await send({ text: "same", attachment: clip("first") });
    await send({ id: original.id, text: "same", attachment: clip("other") });
    next = m => ({ accepted: { ...m, attachments: m.attachments.map(a => ({ ...a, file: { id: "original" } })) } });
    await flush();
    check(
      (await sent.at(-1).files[0][1].text()) === "first" &&
        edits.length === 1 &&
        (await edits[0].files[0][1].text()) === "other" &&
        !edits[0].manifest.attachments[0].file &&
        (await (await store.get(original.id)).files[0][1].text()) === "other",
      "a lost POST replays A before the file edit sends B, even with identical file metadata",
    );

    let releaseFirst;
    next = () =>
      new Promise(resolve => {
        releaseFirst = resolve;
      });
    const first = send({ text: "in flight", attachment: clip("first") });
    await wait();
    const id = sent.at(-1).manifest.id;
    await send({ id, text: "in flight", attachment: clip("other") });
    releaseFirst("accepted");
    await first;
    await wait();
    check(
      edits.at(-1).manifest.id === id &&
        (await edits.at(-1).files[0][1].text()) === "other" &&
        (await (await store.get(id)).files[0][1].text()) === "other",
      "an outstanding POST cannot overwrite a newer local attachment",
    );

    let releaseEdit;
    edit = () =>
      new Promise(resolve => {
        releaseEdit = resolve;
      });
    const replacement = send({ id, text: "replace", attachment: clip("third") });
    await wait();
    await send({ id, text: "replace", attachment: clip("final") });
    edit = () => "accepted";
    releaseEdit("accepted");
    await replacement;
    await wait();
    check(
      edits.at(-1).manifest.id === id &&
        (await edits.at(-1).files[0][1].text()) === "final" &&
        (await (await store.get(id)).files[0][1].text()) === "final",
      "an outstanding PUT cannot overwrite another attachment with the same metadata",
    );

    {
      // Cancelled when the computer has it already, though its receipt has not come: it is told to stop, once.
      next = () => "accepted";
      const late = (await send({ text: "too late" })).id,
        cancellations = () => sent.filter(x => x.manifest.refersTo === late);
      withdraw = () => "taken";
      opt("queue").click();
      await wait();
      row(late).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      await wait();
      row(late).querySelector("[data-option=row-cancel]").click();
      await wait(200);
      await flush();
      check(
        withdrawals.filter(id => id === late).length === 1 &&
          cancellations().length === 1 &&
          cancellations()[0].manifest.kind === "cancellation",
        "cancelled too late to be taken back, a cancellation goes after it",
      );
      check(item(late) && !item(late).withdrawn && row(late), "and it stays in the Inbox, for what the computer answers");
      // The relay slow to take the cancellation, and a round meanwhile: it still goes once.
      let answer;
      const slow = (await send({ text: "slowly" })).id;
      next = m =>
        m.refersTo === slow
          ? new Promise(go => {
              answer = () => go("accepted");
            })
          : "accepted";
      for (let i = 0; i < 6 && !$(".sheet.shown"); i++) {
        opt("queue").click();
        await wait();
      }
      row(slow).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      await wait();
      row(slow).querySelector("[data-option=row-cancel]").click();
      for (let i = 0; i < 80 && !answer; i++) await wait(25);
      flush();
      await wait(150);
      flush();
      await wait(150);
      answer();
      await wait(200);
      flush();
      await wait(200); // a second one would have waited for the first
      check(
        sent.filter(x => x.manifest.refersTo === slow).length === 1 && !item(slow).withdrawn,
        "a cancellation slow to be taken goes once",
      );
      next = () => "accepted";
      // One left marked and never cancelled is told at the next round.
      const stuck = (await send({ text: "left behind" })).id;
      const kept = JSON.parse(localStorage.getItem("wink-sent"));
      Object.assign(
        kept.find(x => x.id === stuck),
        { withdrawn: true },
      );
      leaveList(kept);
      reach = true;
      document.dispatchEvent(new Event("visibilitychange"));
      await wait(300);
      reach = false;
      check(
        sent.some(x => x.manifest.refersTo === stuck && x.manifest.kind === "cancellation") && !item(stuck).withdrawn,
        "one left marked is cancelled too",
      );
      withdraw = () => "accepted";
      const made = [late, slow, stuck];
      if ($(".sheet.shown")) {
        opt("close-queue").click();
        await wait();
      }

      // A new capture takes the place of the old one, not of the voice note said with it.
      const page = value => ["page.html", new Blob([value], { type: "text/html" })],
        spoken = ["voice.m4a", new Blob(["said"], { type: "audio/mp4" })];
      async function recaptured(attachment) {
        const { id } = await send({ text: "waiting", queueOnly: true, attachment });
        opt("queue").click();
        await wait();
        row(id).click();
        await wait();
        opt("capture").click();
        opt("zone-whole").click();
        await wait();
        next = () => "unreachable";
        opt("send").click();
        for (let i = 0; i < 80 && !(await store.get(id)).files.some(([name]) => name === "strokes.svg"); i++) await wait(25);
        await wait(200);
        const now = await store.get(id);
        made.push(id);
        return {
          names: now.files.map(([name]) => name),
          last: now.files.at(-1)[1],
          named: now.manifest.attachments.map(a => a.name),
          row: item(id),
          first: await now.files[0][1].text(),
        };
      }
      const voiced = await recaptured({ kind: "capture", files: [page("old"), spoken], voiceDur: 3 });
      check(
        voiced.names.join() === "page.html,strokes.svg,voice.m4a" &&
          voiced.named.join() === voiced.names.join() &&
          voiced.first !== "old" &&
          (await voiced.last.text()) === "said" &&
          voiced.row.voiceDur === 3,
        "a new capture leaves the voice note there was (" + voiced.names + ")",
      );
      const alone = await recaptured({ kind: "voice", files: [spoken], dur: 2 });
      check(
        alone.names.at(-1) === "voice.m4a" && alone.row.media === "capture" && alone.row.voiceDur === 2,
        "also one that was all there was",
      );
      const filmed = await recaptured({ kind: "page", files: [["timeline.json", new Blob(["{}"])], spoken], dur: 4 });
      check(!filmed.names.includes("voice.m4a") && !filmed.row.voiceDur, "the sound of a recording goes with it");
      next = () => "accepted";
      await flush();
      await wait();
      withdrawals.length = 0;
      receive({ receipts: made.map(id => ({ id, state: "done", at: new Date().toISOString() })) });
      await wait(); // open ones take room
    }

    next = () => "accepted";
    const task = await send({ text: "original" });
    edit = () => "unreachable";
    await send({ id: task.id, text: "correction", attachment: clip("invalid") });
    edit = () => "taken";
    next = () => invalid;
    const before = [sent.length, edits.length];
    await flush();
    check(
      sent.length === before[0] + 1 &&
        edits.length === before[1] + 1 &&
        !item(task.id).changed &&
        item(task.id).editFailed &&
        item(task.id).text === "original",
      "a definitive correction failure restores the original and stops the polling loop",
    );

    next = () => "unreachable";
    const failed = await Wink.task("invalid media", bad);
    next = () => invalid;
    await flush();
    opt("queue").click();
    await wait();
    $(".sheet").dispatchEvent(new WheelEvent("wheel", { bubbles: true, composed: true, deltaY: 60 }));
    check($(".sheet.shown"), "scrolling inside Inbox keeps it open");
    $(".scrim").dispatchEvent(new WheelEvent("wheel", { bubbles: true, composed: true, deltaY: 60 }));
    check(!$(".sheet.shown") && !$(".dock.open"), "scrolling over the backdrop folds Inbox and toolbar");
    opt("queue").click();
    await wait();
    document.dispatchEvent(new Event("scroll"));
    check(!$(".sheet.shown") && !$(".dock.open"), "page scroll folds Inbox without a click");
    opt("queue").click();
    await wait();
    check(
      discard(failed) && !row(failed).querySelector('[data-option="retry"]') && row(failed).textContent.includes("could not read"),
      "a definitive media refusal has a reason and a discard action instead of retry",
    );
    row(failed).querySelector('[data-option="view-attachment"]').click();
    await wait();
    check(
      !$(".viewer").hidden && $(".viewer audio")?.controls && !$(".viewer video"),
      "queue voice.webm opens as audio without entering the conversation",
    );
    opt("close-attachment").click();
    prompts.length = 0;
    confirm = false;
    discard(failed).click();
    await wait();
    check(prompts.length === 1 && item(failed) && (await store.get(failed)), "declining confirmation keeps the row and its files");
    // Wink's own question: what would go, «Cancel» under the keys, and Tab and Escape stay in it.
    asked = false;
    discard(failed).focus();
    discard(failed).click();
    await wait();
    const question = $(".asking"),
      press = (key, more) =>
        (root.activeElement || document.body).dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true, ...more }),
        );
    check(
      !question.hidden &&
        question.querySelector("h2").textContent === "Discard" &&
        question.querySelector(".what").textContent.length > 0 &&
        question.querySelector('[role="alertdialog"][aria-modal="true"]') &&
        root.activeElement === opt("ask-no"),
      "it asks what would go, on «Cancel»",
    );
    press("Tab", { shiftKey: true });
    check(root.activeElement === opt("ask-yes"), "Tab goes round the question");
    press("ArrowRight");
    press("Escape");
    await wait();
    check(
      question.hidden && item(failed) && $(".sheet.shown") && root.activeElement?.dataset.option === "discard",
      "Escape is «Cancel», and only closes the question",
    );
    discard(failed).click();
    await wait();
    question.click();
    await wait();
    check(question.hidden && item(failed) && $(".sheet.shown"), "so is a tap outside");
    discard(failed).click();
    await wait();
    const away = () => dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW", altKey: true, shiftKey: true, cancelable: true }));
    away();
    await wait();
    away();
    await wait();
    check(question.hidden && item(failed), "and Wink going away");
    if (!$(".sheet.shown")) {
      opt("queue").click();
      await wait();
    }
    asked = true;
    confirm = true;
    discard(failed).click();
    await wait();
    check(
      !item(failed) && !(await store.get(failed)) && !withdrawals.length && releases.includes(failed),
      "confirmed local discard removes only this row and local files without sending a cancellation",
    );

    receive({ receipts: [{ id: task.id, state: "working", at: new Date().toISOString() }] });
    row(task.id).click();
    await wait();
    const talk = $("textarea.say");
    talk.value = excess;
    talk.dispatchEvent(new Event("input"));
    check(
      $("#reply-remaining").nextElementSibling === opt("talk-discard") &&
        opt("talk-discard").hidden &&
        opt("talk-discard").nextElementSibling === opt("talk-send") &&
        $("#reply-remaining").textContent === "-1" &&
        opt("talk-send").disabled &&
        talk.value === excess,
      "an overlong thread draft stays editable",
    );
    talk.value = full;
    talk.dispatchEvent(new Event("input"));
    check($("#reply-remaining").textContent === "0" && !opt("talk-send").disabled, "thread counter recovers after deletion");
    talk.value = "";
    talk.dispatchEvent(new Event("input"));
    next = () => "unreachable";
    const message = await Wink.reply(task.id, "invalid voice", bad);
    next = () => invalid;
    await flush();
    const remove = $('.tl [data-media-id="' + message + '"]');
    check(
      remove && $(".tl").textContent.includes("could not read"),
      "a failed reply shows the specific reason and a local action in its thread",
    );
    $('.tl [data-preview="' + message + '"]').click();
    await wait();
    check(!$(".viewer").hidden && $(".viewer audio")?.controls, "a reply attachment opens from the conversation");
    opt("close-attachment").click();
    remove.click();
    await wait();
    check(!item(message) && item(task.id) && !withdrawals.length, "discarding the failed reply keeps its delivered parent");

    const beforeQuestions = sent.length;
    const step = { id: "29991231T000000Z-bbbb", thread: task.id, at: new Date().toISOString(), kind: "step", text: "Reading" };
    receive({ link: { reached: true }, host: { connected: true }, entries: [step] });
    await wait();
    check($(".tl .stp .spin") && $(".tl .stp").textContent === "Reading", "the current step spins in place");
    receive({ link: { reached: false } });
    await wait();
    talk.value = "One more thing";
    talk.dispatchEvent(new Event("input"));
    check(!opt("talk-send").disabled && !opt("talk-send").hidden && !$(".tl .spin"), "a cut leaves the composer ready to queue");
    opt("talk-send").click();
    await wait();
    const queued = rows().find(row => row.text === "One more thing");
    check(
      queued?.thread === task.id && queued.unsent && !queued.handed && !talk.value && $(".tl").textContent.includes("Queued"),
      "the words wait in their own conversation",
    );
    check((await store.get(queued.id)).manifest.thread === task.id, "the saved message has the same thread");
    receive({
      entries: [false, true].map((multiple, index) => ({
        id: "29991231T00001" + index + "Z-aaaa",
        thread: task.id,
        at: new Date().toISOString(),
        kind: "question",
        text: "Choose",
        by: "Agent",
        options: ["Yes", "No"],
        multiple,
      })),
    });
    await wait();
    $(".tl .opt:not([role])").click();
    await wait();
    check(!$(".connections").open && $(".tl .opt:not([role])").disabled, "an offline choice is queued once");
    $('.tl .opt[role="checkbox"]').click();
    opt("talk-answer").click();
    await wait();
    check(!$(".connections").open && sent.length === beforeQuestions, "offline multiple choice waits too");
    const sentAt = [];
    next = () => {
      sentAt.push(Date.now());
      if (sentAt.length === 1) return { refused: "other", code: "rate_limited", retryAt: new Date(sentAt[0] + 1500).toISOString() };
      return "accepted";
    };
    receive({ link: { reached: true } });
    await flush();
    check(sent.length === beforeQuestions, "after a cut, sync alone cannot reuse the previous host");
    receive({ host: { connected: false } });
    await flush();
    check(sent.length === beforeQuestions, "the computer is still away");
    receive({ host: { connected: true } });
    for (let attempt = 0; attempt < 100 && !sentAt.length; attempt++) await wait(40);
    check(sentAt.length === 1, "the first attempt reached the relay");
    // The timer for the next reply outlives this connection. The light is kept for display only.
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    try {
      receive({ resting: true });
      await wait(1650);
      await flush();
      check(sentAt.length === 1, "a retry deadline cannot wake a hidden page");
    } finally {
      delete document.hidden;
    }
    await flush();
    check(sentAt.length === 1, "a resting page cannot drain replies using the previous connection");
    receive({ resting: false, link: { reached: true } });
    await flush();
    check(sentAt.length === 1, "reaching the relay still waits for the computer to confirm it is back");
    receive({ host: { connected: true } });
    for (let attempt = 0; attempt < 300 && sent.length < beforeQuestions + 4; attempt++) await wait(40);
    next = () => "accepted";
    check(
      sentAt.every((time, index) => !index || time - sentAt[index - 1] >= 1000),
      "the queue respects the relay send interval",
    );
    check(
      sentAt[1] - sentAt[0] >= 1500 && sent[beforeQuestions].manifest.id === queued.id,
      "only the refused reply retries, after the deadline",
    );
    const followUps = sent.slice(beforeQuestions + 1).filter(({ manifest }) => manifest.thread === task.id);
    check(
      followUps.length === 3 &&
        followUps[0].manifest.id === queued.id &&
        followUps[1].manifest.option === 0 &&
        followUps[2].manifest.answers === "29991231T000011Z-aaaa",
      "reconnecting sends each reply once, in order, including both answers",
    );
    receive({ resting: true });
    const afterRest = sent.length;
    const renewed = await send({ text: "another question", queueOnly: true, thread: task.id });
    await flush();
    check(renewed.queuedDuringCut && sent.length === afterRest, "an online browser at rest still queues a new reply");
    receive({ resting: false, link: { reached: true } });
    await flush();
    check(sent.length === afterRest, "sync alone cannot release a reply made at rest");
    receive({ host: { connected: false } });
    await flush();
    check(sent.length === afterRest, "the new connection confirms that the computer is still away");
    receive({ host: { connected: true } });
    for (let attempt = 0; attempt < 100 && sent.length === afterRest; attempt++) await wait(40);
    check(sent.length === afterRest + 1 && sent.at(-1).manifest.id === renewed.id, "the new host releases that reply once");
    receive({ receipts: [{ id: task.id, state: "done", at: new Date().toISOString() }] });
    await wait();
    check(!$(".tl .spin"), "a completed step stops spinning");
    opt("close-reply").click();
    next = () => "unreachable";
    const parent = await Wink.task("unsent parent", bad);
    const child = await Wink.reply(parent, "local child");
    const count = sent.length;
    next = () => invalid;
    await flush();
    opt("queue").click();
    await wait();
    check(
      sent.length === count + 1 && !item(child).handed && !!discard(parent),
      "a rejected parent never releases a local reply to the network",
    );
    discard(parent).click();
    await wait();
    check(
      !item(parent) && !item(child) && prompts.at(-1).includes("(2)") && prompts.at(-1).includes("local child") && !withdrawals.length,
      "discarding a wholly local chain confirms the count and names without leaving an orphan",
    );

    next = () => "unreachable";
    const uncertain = await Wink.task("in doubt", bad);
    next = () => ({ refused: "uncertain", code: "invalid_media" });
    await flush();
    check(
      item(uncertain).closed === "uncertain" && !discard(uncertain) && (await store.get(uncertain)),
      "uncertain media delivery remains intact and cannot be deleted as a definitive local refusal",
    );
    receive({ pairing: "unpaired" });
    const alone = await Wink.task("not linked", bad);
    const childLocal = await Wink.reply(alone, "never posted");
    await wait();
    check(
      !item(alone).handed && !discard(alone) && row(alone).querySelector('[data-option="connections"]'),
      "an unpaired upload offers connection help",
    );
    prompts.length = 0;
    menuOn(alone);
    check(
      $(".menu").hidden && row(alone).querySelector(".rowacts")?.textContent === "EditCancel",
      "a secondary click reveals Edit and Cancel in that row",
    );
    row(alone).querySelector("[data-option=row-cancel]").click();
    await wait();
    check(
      item(alone).closed === "withdrawn" &&
        item(childLocal).closed === "withdrawn" &&
        !prompts.length &&
        !withdrawals.length &&
        releases.includes(alone),
      "«Cancel» takes back an unpaired chain here, without asking",
    );
    const race = await Wink.task("linking while discarding");
    await wait();
    let finishRace;
    next = () =>
      new Promise(resolve => {
        finishRace = resolve;
      });
    receive({ pairing: "paired" });
    const postingRace = flushUnsent();
    for (let i = 0; i < 50 && !finishRace; ++i) await wait(10);
    check(finishRace && item(race).handed, "a queued retry claims its row before transport");
    discard(race)?.click();
    await wait();
    check(item(race) && (await store.get(race)), "discard cannot remove a send during a retry");
    finishRace("accepted");
    await postingRace;
    await wait();
    check(!item(race).unsent && !discard(race), "accepted sends do not offer local discard before a receipt");
    // On its way, a row is in progress and has no Send: the one going, and the one whose turn comes after it.
    {
      const finish = [],
        sends = id => sent.filter(p => p.manifest.id === id).length,
        named = words => rows().find(x => x.text === words)?.id;
      const until = async f => {
        for (let i = 0; i < 80 && !f(); i++) await wait(25);
        return !!f();
      };
      const sending = id =>
        row(id)?.classList.contains("working") &&
        row(id).querySelector(".spin") &&
        !row(id).querySelector(".go") &&
        !discard(id) &&
        row(id).textContent.includes("Sending");
      const shown = async () => {
        for (let i = 0; i < 6 && !$(".sheet.shown"); i++) {
          opt("queue").click();
          await wait();
        }
      };
      next = () => new Promise(resolve => finish.push(resolve));
      await shown();
      const words = Wink.task("words going");
      check(await until(() => finish.length && sending(named("words going"))), "a task is in progress while it goes, with no Send");
      finish.shift()("accepted");
      const text = await words;
      await wait();
      check(
        row(text).querySelector(".spin") && !row(text).querySelector(".go") && row(text).textContent.includes("Waiting for your computer"),
        "the relay has it: in progress, waiting for the computer",
      );
      next = () => "unreachable";
      const front = await Wink.task("first upload", bad),
        behind = await Wink.task("second upload", bad);
      await shown();
      check(await until(() => [front, behind].every(id => row(id)?.querySelector(".go"))), "neither went: each keeps its Send");
      next = () => new Promise(resolve => finish.push(resolve));
      const round = flushUnsent();
      check(
        (await until(() => finish.length)) && sending(front) && sending(behind) && sends(behind) === 1 && sends(front) === 2,
        "the one whose turn has not come is in progress too",
      );
      row(behind).insertAdjacentHTML("beforeend", '<button data-option="send-now"></button>');
      row(behind).lastElementChild.click();
      await wait();
      check(sends(behind) === 1, "and a press on it sends nothing more");
      finish.shift()("accepted");
      await until(() => finish.length);
      finish.shift()("unreachable");
      await round;
      await wait();
      check(
        row(behind).querySelector(".go") && !row(front).querySelector(".go") && item(behind).unsent,
        "one that could not go has its Send again",
      );
      next = () => "accepted";
      await flush();
      await wait();
      check(
        !item(behind).unsent && !row(behind).querySelector(".go") && sends(behind) === 3,
        "and goes on the next round, under the same id",
      );
      // The card: two presses, one task.
      for (let i = 0; i < 6 && !__state().composing; i++) {
        opt("chat").click();
        await wait();
      }
      const field = $(".compose textarea") || $("textarea"),
        total = rows().length;
      field.value = "from the card";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      opt("send").click();
      opt("send").click();
      await wait(200);
      check(
        rows().length === total + 1 && sent.filter(p => p.manifest.text === "from the card").length === 1,
        "the card's Send pressed twice makes one task",
      );
      receive({ receipts: [text, front, behind, named("from the card")].map(id => ({ id, state: "done", at: new Date().toISOString() })) });
      await shown();
    }
    next = () => "unreachable";
    const ambiguous = await Wink.task("unknown result");
    await wait();
    check(!discard(ambiguous), "an unanswered handoff cannot be discarded locally");
    next = () => ({ refused: "invalid", code: "invalid_text" });
    await flush();
    await wait();
    check(item(ambiguous).error && discard(ambiguous), "a definitive refusal offers local discard");
    discard(ambiguous).click();
    await wait();
    check(!item(ambiguous), "discard removes a rejected text");
    for (const retry of [false, true]) {
      let release, started;
      const ready = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("the original POST did not start")), 5000);
        started = id => {
          clearTimeout(timer);
          resolve(id);
        };
      });
      const blocked = manifest =>
        new Promise(resolve => {
          release = resolve;
          started(manifest.id);
        });
      next = retry ? () => "unreachable" : blocked;
      const posting = send({ text: "original", attachment: clip("first") });
      if (retry) await posting;
      next = blocked;
      const pending = retry ? flushUnsent() : posting;
      const rootID = await ready;
      const replyID = await Wink.reply(rootID, "stay local");
      await send({ id: rootID, text: "replacement", attachment: clip("fresh") });
      next = () => "accepted";
      release(invalid);
      await pending;
      await flush();
      check(
        item(rootID)?.mediaError === invalid.code &&
          item(replyID)?.unsent &&
          !sent.some(p => p.manifest.id === replyID) &&
          (await (await store.get(rootID)).files[0][1].text()) === "fresh",
        (retry ? "retry" : "initial") + " refusal keeps the replacement and its local reply",
      );
    }
    // The files that wait take all the room: this one keeps its place, the next one does not ask, a text goes.
    const clockNow = Date.now;
    next = m => (m.attachments?.length ? { refused: "tooManyOpen", code: "over_cap", cap: "space" } : "accepted");
    const seventh = await Wink.task("seventh clip", bad),
      eighth = await Wink.task("eighth clip", bad),
      plain = await Wink.task("only words");
    await flush();
    await wait();
    const tries = id => sent.filter(p => p.manifest.id === id).length;
    check(
      item(seventh).unsent &&
        !item(seventh).error &&
        tries(seventh) === 1 &&
        item(eighth).unsent &&
        tries(eighth) === 0 &&
        !item(plain).unsent,
      "a full space holds what has files, asks once, and lets a text go",
    );
    check(
      [seventh, eighth].every(id => row(id).textContent.includes("On hold · goes when another one ends") && !row(id).querySelector(".go")),
      "both say what they wait for",
    );
    next = () => "accepted";
    Date.now = () => clockNow() + 31000;
    await flush();
    await wait();
    Date.now = clockNow;
    check(
      !item(seventh).unsent && !item(eighth).unsent && tries(seventh) === 2 && tries(eighth) === 1,
      "and they go by themselves once there is room",
    );

    // In one conversation too: what is said after files that wait for room does not wait for them, as on iOS.
    const spoken = await Wink.task("a conversation");
    await flush();
    next = m => (m.attachments?.length ? { refused: "tooManyOpen", code: "over_cap", cap: "space" } : "accepted");
    const files = [];
    for (const name of ["one", "two"]) files.push((await send({ text: name, kind: "message", thread: spoken, attachment: clip(name) })).id);
    const word = (await send({ text: "said after them", kind: "message", thread: spoken })).id;
    await flush();
    await wait();
    check(
      !item(spoken).unsent && files.every(id => item(id).unsent && item(id).capacity) && !item(word).unsent,
      "a text goes before the files of its conversation that wait for room",
    );
    next = () => "accepted";
    Date.now = () => clockNow() + 31000;
    await flush();
    await wait();
    Date.now = clockNow;
    check(
      files.every(id => !item(id).unsent && tries(id) >= 1) && tries(word) === 1,
      "and those go once there is room, the text not again",
    );
    receive({ receipts: [{ id: spoken, state: "done", at: new Date().toISOString() }] });

    next = () => "unreachable";
    const capped = await Wink.task("budget held", bad);
    const later = await Wink.task("unrelated queued text");
    const refusal = { refused: "overCap", cap: "files", code: "file_budget", retryAt: new Date(Date.now() + 86400000).toISOString() };
    next = m => (m.id === capped ? refusal : "accepted");
    await flush();
    await wait();
    check(
      item(capped).unsent && !item(later).unsent && sent.filter(p => p.manifest.id === capped).length === 2,
      "file budget pauses only the affected item without reattempting on every round",
    );
    check(
      row(capped).textContent.includes("Daily file transfer limit") && !discard(capped) && !row(capped).querySelector(".go"),
      "file budget displays a notice, with no «Send»",
    );
    // With a finger, a long press opens «Edit» and «Cancel» inside the row, and another closes them.
    const hold = async (id, pointerType) => {
      const at = row(id).querySelector("small"),
        b = at.getBoundingClientRect(),
        on = type =>
          new PointerEvent(type, {
            bubbles: true,
            composed: true,
            isPrimary: true,
            pointerId: 7,
            pointerType,
            button: 0,
            clientX: b.left + 4,
            clientY: b.top + 4,
          });
      at.dispatchEvent(on("pointerdown"));
      await wait(550);
      if (pointerType === "touch")
        at.dispatchEvent(
          new PointerEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerType,
            clientX: b.left + 4,
            clientY: b.top + 4,
          }),
        );
      const to = row(id).querySelector("small");
      to.dispatchEvent(on("pointerup"));
      to.click();
      await wait();
    };
    const inside = option => row(capped).querySelector('[data-option="row-' + option + '"]');
    await hold(capped, "touch");
    check(
      inside("edit") && inside("cancel") && $(".menu").hidden && $(".sheet.shown"),
      "a finger held on a row opens its actions inside it",
    );
    await hold(capped, "touch");
    check(!inside("cancel") && $(".menu").hidden, "and held again closes them");
    await hold(capped, "mouse");
    check(inside("edit") && inside("cancel") && $(".menu").hidden, "a mouse held down opens the same actions inside the row");
    await hold(capped, "mouse");
    check(!inside("cancel") && $(".menu").hidden, "a second hold closes them");
    await hold(capped, "touch");
    inside("cancel").click();
    await wait();
    check(
      item(capped).closed === "withdrawn" && !withdrawals.length && !inside("cancel"),
      "cancelling the held upload needs no network cancellation",
    );
    next = () => "unreachable";
    const long = await Wink.task("queued text");
    const saved = await store.get(long);
    saved.manifest.text = excess;
    await store.put(long, saved);
    const attempts = sent.length;
    next = () => "accepted";
    await flush();
    check(
      sent.length === attempts && item(long).unsent && (await store.get(long)).manifest.text === excess,
      "overlong retries stay local with their draft intact",
    );
    const until = async predicate => {
      for (let n = 0; n < 100; n++) {
        if (predicate()) return;
        await wait(25);
      }
      throw Error("retry did not settle");
    };
    next = () => "accepted";
    for (const mode of ["missing", "partial", "wrong-size", "intact", "text"]) {
      const attachment =
        mode === "text"
          ? null
          : {
              kind: "capture",
              files: [
                ["page.html", new Blob(["html"])],
                ["strokes.svg", new Blob(["svg"])],
              ],
            };
      next = () => "accepted";
      const { id } = await send({ text: "retry " + mode, attachment });
      receive({ receipts: [{ id, state: "failed", at: new Date().toISOString() }] });
      const kept = await store.get(id);
      if (mode === "missing") await store.del(id);
      if (mode === "partial" || mode === "wrong-size") {
        if (mode === "partial") kept.files.pop();
        else kept.files[1][1] = new Blob(["wrong size"]);
        await store.put(id, kept);
      }
      const retryButton = () => row(id)?.querySelector('[data-option="retry"]');
      await until(retryButton);
      $(".record-error").hidden = true;
      const before = sent.length;
      next = async () => {
        await wait(300);
        return "accepted";
      };
      retryButton().click();
      if (mode === "intact" || mode === "text") {
        await until(() => sent.length > before);
        await wait(110);
        retryButton()?.click();
        const packet = sent.at(-1);
        check(
          packet.manifest.retryOf === id &&
            packet.files.length === (attachment ? 2 : 0) &&
            (!attachment || (await packet.files[1][1].text()) === "svg"),
          "retry preserves " + mode + " content",
        );
        await until(() => item(id)?.retried);
        check(sent.length === before + 1, "overlapping retries send only once for " + mode);
        if (!$(".sheet.shown")) opt("queue").click();
      } else {
        await until(() => !$(".record-error").hidden);
        check(
          sent.length === before && !item(id).retried && $(".record-error").textContent.includes("Nothing was resent"),
          "retry warns and sends nothing for " + mode + " attachments",
        );
      }
    }
    next = () => ({ refused: "badFile", code: "bad_file" });
    const lost = await Wink.task("lost before resend", bad);
    const resendButton = () => row(lost)?.querySelector('[data-option="resend"]');
    await until(resendButton);
    await store.del(lost);
    const beforeResend = sent.length;
    $(".record-error").hidden = true;
    resendButton().click();
    await until(() => !$(".record-error").hidden);
    check(
      sent.length === beforeResend && item(lost)?.resend && $(".record-error").textContent.includes("Nothing was resent"),
      "resend with a new ID warns without replacing the original when local files are gone",
    );
    for (const action of ["resend", "retry"]) {
      const text = "Conversation " + action;
      next = () => (action === "resend" ? { refused: "idTooOld", code: "id_too_old" } : "accepted");
      const attachment = { kind: "capture", files: [["page.html", new Blob(["original"])]] };
      const { id } = await send({ text, attachment });
      if (action === "retry") receive({ receipts: [{ id, state: "failed", at: new Date().toISOString() }] });
      await until(() => row(id));
      row(id).click();
      const button = () => $('.tl .again [data-option="' + action + '"]');
      await until(button);
      const field = $("textarea.say");
      field.value = "Keep " + text;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      const before = sent.length;
      receive({ link: { reached: false } });
      await until(() => $('.tl .again [data-option="connections"]'));
      check(!button() && sent.length === before && __state().replying, action + " waits offline without closing the conversation");
      receive({ link: { reached: true } });
      await until(button);
      next = () => "accepted";
      // Storage can finish after the person has already changed conversations.
      const get = store.get;
      let resume;
      store.get = async key => {
        if (key === id && !resume) await new Promise(resolve => (resume = resolve));
        return get(key);
      };
      button().click();
      await until(() => resume);
      opt("back-reply").click();
      row(lost).click();
      field.value = "Other conversation";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      store.get = get;
      resume();
      await wait(180);
      check(
        __state().replying && field.value === "Other conversation" && sent.length === before,
        action + " ignores a stale request without touching another conversation",
      );
      opt("back-reply").click();
      row(id).click();
      await until(button);
      check(field.value === "Keep " + text, action + " leaves the original draft intact on cancellation");
      const press = button();
      press.click();
      press.click();
      await until(() => sent.length > before);
      await wait();
      const replacement = sent.at(-1);
      const fresh = replacement.manifest.id;
      check(
        sent.length === before + 1 &&
          fresh !== id &&
          replacement.manifest.text === text &&
          (await replacement.files[0][1].text()) === "original",
        action + " sends the task once under a fresh id with its original capture",
      );
      check(!__state().replying && !__state().showingQueue && !__state().open, action + " folds the originating conversation");
      opt("mark").click();
      opt("queue").click();
      await until(() => row(fresh));
      row(fresh).click();
      await until(() => __state().replying);
      check(field.value === "Keep " + text, action + " carries the draft to the new task");
      opt("back-reply").click();
      receive({ receipts: [{ id: fresh, state: "done", at: new Date().toISOString() }] });
    }
    // A task can get another ID while the user is still editing or recording a reply.
    receive({ presence: { handles: { voice: true, recordings: true, captures: true } } });
    const recordDraft = async () => {
      const audio = new AudioContext();
      const tone = audio.createOscillator();
      const output = audio.createMediaStreamDestination();
      tone.connect(output);
      tone.start();
      await audio.resume();
      const devices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
      Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => output.stream } });
      try {
        opt("talk-voice").click();
        await until(() => __state().voice);
      } finally {
        if (devices) Object.defineProperty(navigator, "mediaDevices", devices);
        else delete navigator.mediaDevices;
      }
      return async () => {
        await wait(750);
        opt("talk-voice-stop").click();
        await until(() => !__state().voice);
        await audio.close();
      };
    };
    for (const route of [
      "row-resend",
      "row-retry",
      "collision",
      "reopened",
      "pending",
      "provisional",
      "provisional-409",
      "provisional-refusal",
    ]) {
      const provisional = route.startsWith("provisional");
      const held = route === "reopened" || route === "pending" || provisional;
      const retry = route === "row-retry" || held;
      const fromRow = route.startsWith("row-");
      next = () => (retry ? "accepted" : { refused: "idTooOld", code: "id_too_old" });
      const { id } = await send({ text: route });
      if (retry) receive({ receipts: [{ id, state: "failed", at: new Date().toISOString() }] });
      await until(() => row(id));
      row(id).click();
      const field = $("textarea.say");
      const writeReply = text => {
        field.value = text;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      };
      writeReply("Original words");
      if (route !== "reopened") {
        const finish = await recordDraft();
        await finish();
        check(!opt("talk-voice-preview").hidden, route + " retains a synthetic note before retry");
      }
      const position = $(".replycard .count").textContent;
      if (fromRow) opt("back-reply").click();
      let resolveSend;
      const before = sent.length;
      next = () => {
        if (held && !resolveSend) return new Promise(resolve => (resolveSend = resolve));
        if (route === "collision" && sent.length === before + 1) return { newID: true };
        return "accepted";
      };
      const selector = retry ? '[data-option="retry"]' : '[data-option="resend"]';
      (fromRow ? row(id) : $(".tl .again")).querySelector(selector).click();
      await until(() => sent.length > before);
      if (provisional) {
        const checkOriginal = async () => {
          const pending = sent.at(-1).manifest.id;
          opt("back-reply").click();
          await until(() => row(id));
          check(item(pending)?.retryOf === id && !row(pending), route + " exposes only the original while its successor is in flight");
          row(id).click();
          check($(".replycard .count").textContent === position, route + " keeps the provisional ID out of the thread navigator");
          const reverse = opt("next-reply").disabled;
          opt(reverse ? "previous-reply" : "next-reply").click();
          await wait(180);
          opt(reverse ? "next-reply" : "previous-reply").click();
          await wait(180);
          check(
            field.value === "Original words" && !opt("talk-voice-preview").hidden && opt("talk-send").disabled,
            route + " returns to the one locked draft with its words and note",
          );
        };
        await checkOriginal();
        if (route === "provisional-409") {
          resolveSend({ newID: true });
          resolveSend = null;
          await until(() => resolveSend);
          await checkOriginal();
        }
        writeReply("Edited during retry");
        if (route === "provisional-refusal") {
          resolveSend({ refused: "other", code: "text_too_long" });
          await until(() => !opt("talk-send").disabled);
          check(
            field.value === "Edited during retry" && !opt("talk-voice-preview").hidden && !item(id).retried,
            "a rejected provisional retry restores the original with its entire edited draft",
          );
          next = () => "accepted";
          $(".tl .again").querySelector(selector).click();
        } else resolveSend("accepted");
        await until(() => item(id)?.retried);
        if (__state().replying) opt("back-reply").click();
      }
      if (route === "pending") {
        check(opt("talk-send").disabled, "the pending retry disables Send on its own conversation");
        opt("talk-send").click();
        field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }));
        await wait();
        check(
          sent.length === before + 1 && field.value === "Original words" && !opt("talk-voice-preview").hidden,
          "neither Send nor its shortcut consumes the draft while its task is changing ID",
        );
        opt("back-reply").click();
        row(lost).click();
        writeReply("Other words");
        check(!opt("talk-send").disabled, "a pending retry leaves Send available in another conversation");
        resolveSend("accepted");
        await until(() => item(id)?.retried);
        check(__state().replying && field.value === "Other words", "a completed retry leaves the other conversation open and unchanged");
        opt("back-reply").click();
      }
      if (route === "reopened") {
        opt("back-reply").click();
        row(id).click();
        writeReply("Reopened words");
        const finish = await recordDraft();
        opt("talk-voice-send").click();
        check(
          opt("talk-voice-send").disabled && __state().voice && sent.length === before + 1,
          "the microphone may record while its task is changing ID but cannot send to the old one",
        );
        resolveSend("accepted");
        await until(() => item(id)?.retried);
        check(__state().replying && __state().voice, "a late retry leaves the reopened conversation and its recording in place");
        await finish();
        opt("back-reply").click();
      }
      if (route === "collision") {
        await flush();
        await until(() => sent.length === before + 2);
      }
      const fresh = sent.at(-1).manifest.id;
      await until(() => item(fresh) && !item(fresh).unsent);
      if (!__state().open) opt("mark").click();
      if (!__state().showingQueue) opt("queue").click();
      await until(() => row(fresh));
      row(fresh).click();
      const words = provisional ? "Edited during retry" : route === "reopened" ? "Reopened words" : "Original words";
      check(field.value === words && !opt("talk-voice-preview").hidden, route + " follows the current task with text and voice");
      next = () => "accepted";
      opt("talk-send").click();
      await until(() => sent.at(-1).manifest.thread === fresh);
      const reply = sent.at(-1);
      check(reply.manifest.text === words && reply.files[0][1].size > 0, route + " delivers the retained note to the successor");
      opt("back-reply").click();
      receive({ receipts: [fresh, reply.manifest.id].map(id => ({ id, state: "done", at: new Date().toISOString() })) });
    }
    // Send again A → B, then a 409 renews B → C while the reply is still being staged locally.
    for (const saved of [true, false]) {
      next = () => ({ refused: "idTooOld", code: "id_too_old" });
      const id = await Wink.task("Renew during reply " + saved);
      check(item(id)?.resend === "idTooOld", "renewal starts with an explicit refusal before retry, saved=" + saved);
      await until(() => row(id)?.querySelector('[data-option="resend"]'));
      let collide;
      next = () => (collide ? "accepted" : new Promise(resolve => (collide = resolve)));
      row(id).querySelector('[data-option="resend"]').click();
      row(id).click();
      await until(() => collide);
      const old = sent.at(-1).manifest.id;
      const field = $("textarea.say");
      field.value = "During renewal";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      const finish = await recordDraft();
      await finish();
      const reserve = store.reserve;
      let resume;
      store.reserve = async (key, value) => {
        if (value.manifest.thread === old) {
          await new Promise(resolve => (resume = resolve));
          if (!saved) throw Error("local storage unavailable");
        }
        return reserve(key, value);
      };
      opt("talk-send").click();
      await until(() => resume);
      store.reserve = reserve;
      collide({ newID: true });
      await until(() => rows().some(task => task.previousIDs?.includes(old)));
      await flush();
      const fresh = rows().find(task => task.previousIDs?.includes(old)).id;
      check(opt("talk-send").disabled && __state().replying, "the reply stays pending across a 409 and keeps its conversation");
      resume();
      await until(() => (saved ? opt("talk-voice-preview").hidden : !opt("talk-send").disabled));
      check(
        field.value === (saved ? "" : "During renewal") && opt("talk-voice-preview").hidden === saved,
        saved ? "a staged reply consumes the note on the renewed task" : "a storage failure restores words and note on the renewed task",
      );
      if (!saved) opt("talk-send").click();
      await wait();
      await flush();
      await until(() => sent.some(entry => entry.manifest.thread === fresh));
      const replies = sent.filter(entry => entry.manifest.thread === fresh);
      check(
        replies.length === 1 && replies[0].manifest.text === "During renewal" && replies[0].files[0][1].size > 0,
        "the renewed task receives one reply with the original words and note",
      );
      opt("back-reply").click();
      receive({ receipts: [fresh, replies[0].manifest.id].map(id => ({ id, state: "done", at: new Date().toISOString() })) });
    }
    // The opposite order: a pending reply owns its words and note until the transport settles.
    for (const accepted of [true, false]) {
      next = () => "accepted";
      const { id } = await send({ text: "Reply first " + accepted });
      receive({ receipts: [{ id, state: "failed", at: new Date().toISOString() }] });
      await until(() => row(id));
      row(id).click();
      const field = $("textarea.say");
      field.value = "Reply first";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      const finish = await recordDraft();
      await finish();
      const reserve = store.reserve;
      let resume;
      store.reserve = async (key, value) => {
        if (value.manifest.thread === id) await new Promise(resolve => (resume = resolve));
        return reserve(key, value);
      };
      next = () => (accepted ? "accepted" : { refused: "other", code: "text_too_long" });
      const before = sent.length;
      opt("talk-send").click();
      await until(() => resume);
      store.reserve = reserve;
      opt("back-reply").click();
      const retryButton = () => row(id)?.querySelector('[data-option="retry"]');
      await until(retryButton);
      retryButton().click();
      await wait();
      check(!item(id).retried && sent.length === before, "Inbox retry waits for the pending reply to settle");
      resume();
      await until(() => sent.length > before);
      const message = sent.at(-1).manifest.id;
      await until(() => (accepted ? item(message) && !item(message).unsent : !item(message)));
      if (accepted) receive({ receipts: [{ id: message, state: "done", at: new Date().toISOString() }] });
      else {
        row(id).click();
        await until(() => !opt("talk-send").disabled);
        check(
          field.value === "Reply first" && !opt("talk-voice-preview").hidden,
          "the failed send releases the composer with its original draft",
        );
        opt("back-reply").click();
      }
      next = () => "accepted";
      await until(retryButton);
      retryButton().click();
      await until(() => item(id)?.retried);
      const fresh = sent.at(-1).manifest.id;
      if (!__state().open) opt("mark").click();
      if (!__state().showingQueue) opt("queue").click();
      await until(() => row(fresh));
      row(fresh).click();
      check(
        field.value === (accepted ? "" : "Reply first") && opt("talk-voice-preview").hidden === accepted,
        accepted ? "an accepted reply leaves no duplicate note after retry" : "a refused reply follows the retry with its words and note",
      );
      opt("back-reply").click();
      receive({ receipts: (accepted ? [fresh, message] : [fresh]).map(id => ({ id, state: "done", at: new Date().toISOString() })) });
    }
    next = () => "accepted";
    const thread = await Wink.task("Conversation retry");
    const answers = "20261231T121212Z-aaaa";
    const replyWithFile = () => send({ text: "Yes", kind: "message", thread, answers, option: 0, attachment: clip("original") });
    const good = await replyWithFile(),
      missing = await replyWithFile(),
      partial = await replyWithFile();
    const vanished = await replyWithFile();
    await store.del(missing.id);
    const broken = await store.get(partial.id);
    broken.files[0][1] = new Blob(["short"]);
    await store.put(partial.id, broken);
    next = () => ({ refused: "uncertain" });
    const unknown = await replyWithFile();
    const at = new Date().toISOString();
    receive({
      receipts: [{ id: thread, state: "working", at }, ...[good, missing, partial, vanished].map(m => ({ id: m.id, state: "failed", at }))],
    });
    await until(() => row(thread));
    row(thread).click();
    const retryReply = m => $('.tl [data-option="retry"][data-media-id="' + m.id + '"]');
    await until(() => retryReply(good) && retryReply(vanished));
    check(
      !retryReply(missing) && !retryReply(partial) && !retryReply(unknown) && item(unknown.id)?.closed === "uncertain",
      "a reply needs a definitive failure and complete local attachments before offering retry",
    );
    check($('.tl [data-preview="' + good.id + '"] .thumb'), "reply shows a tappable media thumbnail");
    receive({ link: { reached: false } });
    await until(() => $('.tl [data-retry-reply="' + good.id + '"] [data-option="connections"]'));
    check(!retryReply(good), "offline retry gives way to connection help in a conversation");
    receive({ link: { reached: true } });
    await until(() => retryReply(good) && retryReply(vanished));
    const beforeReply = sent.length;
    await store.del(vanished.id);
    $(".record-error").hidden = true;
    retryReply(vanished).click();
    await until(() => !$(".record-error").hidden);
    check(
      sent.length === beforeReply && !item(vanished.id).retried && !retryReply(vanished),
      "reply attachments are checked again at tap time and a stale action goes away",
    );
    await until(() => retryReply(good));
    // Simulate another tab closing the parent while this conversation is open.
    const originalRows = rows();
    leaveList(originalRows);
    localStorage.setItem("wink-sent", JSON.stringify(originalRows.map(x => (x.id === thread ? { ...x, closed: "withdrawn" } : x)))); // not drawn yet
    retryReply(good).click();
    await wait();
    check(sent.length === beforeReply && !item(good.id).retried, "a stale retry cannot reopen a closed parent");
    leaveList(originalRows);
    receive({ link: { reached: true } });
    await until(() => retryReply(good));
    next = async () => {
      await wait(180);
      return "accepted";
    };
    retryReply(good).click();
    retryReply(good)?.click();
    await until(() => item(good.id)?.retried);
    const repeated = sent.at(-1),
      manifest = repeated.manifest;
    check(
      sent.length === beforeReply + 1 &&
        manifest.retryOf === good.id &&
        manifest.thread === thread &&
        manifest.kind === "message" &&
        manifest.answers === answers &&
        manifest.option === 0 &&
        manifest.text === "Yes" &&
        repeated.channel === item(thread).ch &&
        (await repeated.files[0][1].text()) === "original",
      "one retry preserves the channel, thread, first option, text and media",
    );
    await until(() => !retryReply(good) && $('.tl [data-preview="' + manifest.id + '"]'));
    check(
      !$('.tl [data-preview="' + good.id + '"]') && root.querySelectorAll(".tl .msg.me").length === 5,
      "the replacement appears once without a duplicate failed bubble or stale retry button",
    );
    check(__state().replying, "retry keeps the conversation open");
    const viewport = window.visualViewport,
      conversation = $(".talk");
    const atBottom = () => conversation.scrollHeight - conversation.scrollTop - conversation.clientHeight <= 2;
    const resizeKeyboard = async height => {
      Object.defineProperty(viewport, "height", { configurable: true, value: height });
      viewport.dispatchEvent(new Event("resize"));
      await wait();
    };
    try {
      conversation.scrollTop = conversation.scrollHeight;
      await resizeKeyboard(410);
      await resizeKeyboard(360);
      check(
        conversation.scrollHeight > conversation.clientHeight && atBottom(),
        "opening the keyboard keeps the last message visible above the composer",
      );
      talk.value = "draft\nline two\nline three";
      talk.dispatchEvent(new Event("input"));
      check(atBottom(), "a growing composer keeps the thread at the bottom");
      conversation.scrollTop = 15;
      await resizeKeyboard(370);
      check(Math.abs(conversation.scrollTop - 15) <= 1, "resizing preserves the position when reading earlier messages");
    } finally {
      delete viewport.height;
      viewport.dispatchEvent(new Event("resize"));
    }
    // A capture that cannot go: the texts, edits and withdrawals behind it do.
    opt("close-reply").click();
    await wait();
    next = () => "accepted";
    edit = () => "accepted";
    receive({ pairing: "paired", link: { reached: true }, host: { connected: true } });
    await flush();
    const open = await Wink.task("already there"),
      edited = await Wink.task("to edit"),
      withdrawn = await Wink.task("to withdraw");
    const goesTo = rows =>
      sent
        .slice(mark)
        .map(p => p.manifest.id)
        .filter(id => rows.includes(id));
    const mark = sent.length,
      editsBefore = edits.length;
    const stuck = (await send({ text: "stuck capture", attachment: clip("stuck"), queueOnly: true })).id;
    const inThread = (await send({ text: "stuck reply", attachment: clip("reply"), kind: "message", thread: open, queueOnly: true })).id;
    const afterReply = (await send({ text: "after the reply", kind: "message", thread: open, queueOnly: true })).id;
    const other = (await send({ text: "another task", queueOnly: true })).id;
    const change = await store.get(edited);
    await store.put(edited, { ...change, manifest: { ...change.manifest, text: "edited" }, back: change });
    leaveList(
      rows().map(x => (x.id === edited ? { ...x, text: "edited", changed: "text" } : x.id === withdrawn ? { ...x, withdrawn: true } : x)),
    );
    next = m => (m.attachments ? "unreachable" : "accepted");
    await flush();
    check(!item(other).unsent && item(stuck).unsent, "a text goes past a capture that cannot");
    check(
      edits.length === editsBefore + 1 && edits.at(-1).manifest.id === edited && !item(edited).changed && withdrawals.includes(withdrawn),
      "and so do an edit and a withdrawal",
    );
    check(
      item(inThread).unsent && item(afterReply).unsent && !goesTo([afterReply]).length,
      "a message waits for the one before it in its conversation",
    );
    const direct = await Wink.reply(open, "written now");
    check(item(direct).unsent && !goesTo([direct]).length, "and so does one written with the connection up");
    let finishUpload;
    next = m =>
      m.id === stuck
        ? new Promise(resolve => {
            finishUpload = resolve;
          })
        : "accepted";
    flushUnsent();
    await until(() => finishUpload);
    const meanwhile = (await send({ text: "during the upload", queueOnly: true })).id;
    flushUnsent();
    await until(() => !item(meanwhile).unsent);
    check(item(stuck).unsent, "a text does not wait for an upload in progress");
    const counted = withdrawals.length;
    leaveList(rows().map(x => (x.id === stuck ? { ...x, withdrawn: true } : x)));
    await flushUnsent();
    check(withdrawals.length === counted, "a withdrawal never overtakes the send it takes back");
    finishUpload("accepted");
    await until(() => withdrawals.length === counted + 1 && !item(direct).unsent);
    check(
      goesTo([inThread, afterReply, direct]).slice(-3).join() === [inThread, afterReply, direct].join(),
      "once it can go, the conversation goes in order",
    );
    next = () => "unreachable";
    const down = sent.length;
    for (const text of ["no relay 1", "no relay 2"]) await send({ text, queueOnly: true });
    await flushUnsent();
    check(sent.length === down + 1, "with the relay away one text is tried, not the whole queue");
    {
      // Refused for good, the row says why with a sentence of its own for each reason, and never the relay's words.
      for (const [refused, code, said] of [
        ["notActive", "inactive", "The Wink Cloud account is inactive."],
        ["notPaired", "revoked", "Check the pairing in Wink settings."],
        ["cannotSeal", undefined, "Wink could not encrypt this task."],
        ["overCap", "over_cap", "The Wink Cloud upload limit was reached. Try a smaller attachment or send it later."],
        ["other", "malformed", "Wink Cloud rejected the request."],
        ["constructor", "<b>words of its own</b>", "Wink Cloud rejected the request."],
      ]) {
        next = () => ({ refused, code });
        const { id } = await send({ text: "refused " + refused, queueOnly: true });
        await flushUnsent();
        for (let i = 0; i < 6 && !row(id); i++) {
          opt("queue").click();
          await wait();
        }
        check(item(id).error && row(id).querySelector("small").textContent === said, "a task refused says why (" + refused + ")");
        confirm = true;
        discard(id).click();
        await wait();
      }
      // Failing alone, with the relay there: after the third time it says it is still trying, stays where it is and
      // offers no «Send»; it goes as soon as it can. With no connection nothing of that is said.
      next = () => "unreachable";
      const { id } = await send({ text: "it will go", queueOnly: true });
      const subtitle = () => row(id)?.querySelector("small").textContent,
        trying = "Not sent yet after several attempts · still trying";
      for (let i = 0; i < 4; i++) await flushUnsent();
      await wait();
      check(subtitle() !== trying && row(id).querySelector('[data-option="send-now"]'), "with no connection a task waits with its «Send»");
      const before = sent.length;
      reach = true;
      window.dispatchEvent(new Event("online"));
      // As many rounds as it takes: one asked for while another is going joins it.
      for (let i = 0; i < 20 && subtitle() !== trying; i++) {
        await flushUnsent();
        await wait();
      }
      check(
        subtitle() === trying && sent.length >= before + 3 && !row(id).querySelector('[data-option="send-now"]') && item(id).unsent,
        "failing three times with the relay there says it is still trying, with no «Send»",
      );
      let release;
      next = () =>
        new Promise(resolve => {
          release = resolve;
        });
      const round = flushUnsent();
      await until(() => release);
      check(subtitle() === trying && !row(id).querySelector(".spin"), "and it does not come and go while it is tried again");
      release("accepted");
      await round;
      await wait();
      check(!item(id).unsent && subtitle() !== trying, "and it goes when it can");
      reach = false;
      window.dispatchEvent(new Event("online"));
      await wait(200);
    }
    {
      // An edit is only closed by its ✕ or Escape: a tap outside, or moving the page, leaves it open, with what was changed.
      next = () => "unreachable";
      const kept = await Wink.task("as it was");
      for (let i = 0; i < 6 && !row(kept); i++) {
        opt("queue").click();
        await wait();
      }
      row(kept).click();
      await wait();
      write("as it was, and more");
      $(".scrim").click();
      await wait();
      check(
        __state().composing && $("textarea").value === "as it was, and more",
        "a tap outside leaves an edit open, with what was changed",
      );
      // On a phone the card covers the page, which moves behind it.
      const wide = [innerWidth, innerHeight];
      const resize = async (width, height) => {
        document.title = `resize ${width} ${height}`;
        for (let i = 0; i < 100 && !(document.title === "resized" && innerWidth === width); i++) await wait(50);
      };
      await resize(393, 780);
      for (let i = 0; i < 20 && $(".scrim").hidden; i++) await wait(50);
      $(".scrim").dispatchEvent(new WheelEvent("wheel", { bubbles: true, composed: true, deltaY: 60 }));
      await wait();
      check(
        __state().composing && !$(".scrim").hidden && $("textarea").value === "as it was, and more",
        "and so does moving the page behind it on a phone",
      );
      await resize(...wide);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await wait();
      check(!__state().composing && item(kept).text === "as it was", "Escape closes it, and the task stays as it was");
    }
    {
      // A follow-up is ticked when the agent is done with it: not at work, nor with a message still to handle.
      next = () => "accepted";
      const root = await Wink.task("Ticked at the end"),
        said = (await send({ text: "one more thing", kind: "message", thread: root })).id;
      const ends = (id, state) => ({ id, state, at: new Date().toISOString() });
      const inRow = () => row(root)?.querySelector('[data-option="resolve-follow-up"]');
      const inHeader = () => $(".replycard .head .fu");
      const isOffered = async receipts => {
        receive({ receipts });
        if (__state().replying) $(".scrim").click();
        await wait();
        // The list is drawn as it opens.
        opt("queue").click();
        await wait();
        opt("tab-all").click();
        await wait();
        const isInRow = !!inRow();
        row(root).click();
        await wait();
        return [isInRow, !inHeader().hidden].join();
      };
      check((await isOffered([ends(root, "working")])) === "false,false", "a follow-up at work has no circle to tick");
      check(
        (await isOffered([ends(root, "done"), ends(said, "working")])) === "false,false",
        "nor has one whose last message is still to handle",
      );
      // The task is over, and it asks something about the last message: it waits for an answer all the same.
      const question = { id: "29991231T000009Z-a5c1", thread: root, about: said, at: new Date().toISOString(), by: "Claude" };
      receive({ entries: [{ ...question, kind: "question", text: "Which blue?" }] });
      check((await isOffered([])) === "false,false", "nor one that asks something");
      opt("back-reply").click();
      await wait();
      check(
        !!row(root).querySelector(".circle.ask") && row(root).textContent.includes("Asks you: Which blue?"),
        "a question about a message of a finished task shows in its row",
      );
      check(opt("queue").textContent.includes("?") || $(".mark").textContent.includes("?"), "and on the button");
      check((await isOffered([ends(said, "done")])) === "true,true", "it has it when the agent is done with all of it");
      $(".scrim").click();
      await wait();

      // Its conversation, opened while the task was still on its way, follows it too.
      let arrive;
      next = () => new Promise(done => (arrive = done));
      const going = Wink.task("Opened on its way");
      await wait();
      const [{ id }] = rows();
      opt("queue").click();
      await wait();
      row(id).click();
      await wait();
      arrive("accepted");
      await going;
      const at = new Date().toISOString();
      receive({
        receipts: [ends(id, "working")],
        entries: [{ id: "29991231T000009Z-f326", thread: id, at, by: "Claude", kind: "note", text: "On it" }],
      });
      await wait();
      check(__state().replying && inHeader().hidden, "nor is it in a conversation opened before the agent had the task");
      receive({ receipts: [ends(id, "done")] });
      await wait();
      check(!inHeader().hidden, "until it is done");
      $(".scrim").click();
      await wait();
    }
    {
      // A failure is said once: in the thread when the agent tells it there, else under the message.
      next = () => "accepted";
      const list = $(".tl"),
        root = await Wink.task("Failed once"),
        at = new Date().toISOString();
      const words = { one: "told why", two: "told without why", three: "nobody told" },
        failed = {};
      for (const [key, text] of Object.entries(words)) failed[key] = (await send({ text, kind: "message", thread: root })).id;
      const entry = (n, about, text) => ({
        id: "29991231T00000" + n + "Z-f326",
        thread: root,
        about,
        at: at,
        by: "Claude",
        kind: "reason",
        text,
      });
      receive({
        receipts: [{ id: root, state: "working", at: at }, ...Object.values(failed).map(id => ({ id, state: "failed", at: at }))],
        entries: [entry(1, failed.one, "No disk space"), entry(2, failed.two)],
      });
      if (__state().replying) $(".scrim").click();
      await wait();
      for (let i = 0; i < 6 && !row(root); i++) {
        opt("queue").click();
        await wait();
        opt("tab-all").click();
        await wait();
      }
      row(root).click();
      await wait();
      const under = text =>
        [...list.querySelectorAll(".msg.me")].find(m => m.textContent.includes(text))?.querySelector("small")?.textContent ?? null;
      const told = [...list.querySelectorAll(".msg.ag.ko")].map(m => m.textContent);
      check(
        under(words.one) === null && under(words.two) === null && under(words.three) === "Could not be completed",
        "a failure told in the thread is not repeated under the message",
      );
      check(
        told.length === 2 && told[0] === "Could not be completedNo disk space" && told[1] === "Could not be completed",
        "a failure with no reason is said once (" + told.join(" | ") + ")",
      );
      // The host's own reasons are said by their code, with the log or the branch they name; the agent's, as it said them.
      const coded = {
        stopped: ["agent_stopped", "/tmp/a.log", "The agent stopped before finishing. Its log: /tmp/a.log"],
        cancelled: ["cancelled", "wink/a", "Cancelled. Its branch wink/a is kept."],
        newer: ["a_newer_one", "x", "as it came"],
        proto: ["constructor", undefined, "as it came"],
      };
      for (const [text, [code, detail, said]] of Object.entries(coded)) {
        const { id } = await send({ text, kind: "message", thread: root });
        receive({ receipts: [{ id, state: "failed", at: new Date().toISOString(), reason: "as it came", code, detail }] });
        await wait();
        check([...list.querySelectorAll(".msg.ag.ko .bub")].at(-1)?.textContent === said, "a failure is said by its code (" + code + ")");
      }
      // A text over the relay's size has its own words, and is not an attachment to change.
      next = () => ({ refused: "tooLarge", code: "too_large" });
      const long = (await send({ text: "too long", queueOnly: true })).id;
      await flushUnsent();
      await wait();
      check(
        item(long).error && item(long).tooLong && !item(long).mediaError && !discard(long),
        "a text too long is kept as refused, not as a bad attachment",
      );
      $(".scrim").click();
      await wait();
      for (let i = 0; i < 6 && !row(long); i++) {
        opt("queue").click();
        await wait();
      }
      check(row(long).textContent.includes("This message is too long to send."), "and says so");
      // The same from inside a conversation: the words stay in the field, and it says why.
      row(root)?.click();
      await wait();
      for (let i = 0; i < 6 && !row(root) && !__state().replying; i++) {
        opt("queue").click();
        await wait();
        opt("tab-all").click();
        await wait();
      }
      if (!__state().replying) row(root).click();
      await wait();
      for (const [code, said, refused = "tooLarge"] of [
        ["too_large", "This message is too long to send."],
        ["text_too_long", "This message exceeds the character limit."],
        ["forbidden", "Wink Cloud rejected the request."],
        ["inactive", "The Wink Cloud account is inactive.", "notActive"],
      ]) {
        next = () => ({ refused: code === "forbidden" ? "other" : refused, code });
        $(".record-error").hidden = true;
        const field = $("textarea.say");
        field.value = "a long reply";
        field.dispatchEvent(new Event("input", { bubbles: true }));
        opt("talk-send").click();
        for (let i = 0; i < 20 && $(".record-error").hidden; i++) await wait();
        check(
          !$(".record-error").hidden &&
            $(".record-error").textContent === said &&
            field.value === "a long reply" &&
            !opt("talk-send").disabled,
          "a reply refused for good (" + code + ") says why and keeps the words",
        );
      }
    }
    {
      // The rows as iOS draws them.
      const inbox = async id => {
        for (let i = 0; i < 8 && !row(id); i++) {
          if (__state().composing || __state().replying)
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          else opt("queue").click();
          await wait();
          opt("tab-all").click();
          await wait();
        }
        return row(id);
      };
      const orderOf = ids =>
        [...list.querySelectorAll(".row")]
          .map(r => r.dataset.id)
          .filter(id => ids.includes(id))
          .join();
      const list = $(".list"),
        ids = [];
      // What the checks before left open ends, so that nothing waits for a place.
      receive({
        receipts: JSON.parse(localStorage.getItem("wink-sent")).map(x => ({ id: x.id, state: "done", at: new Date().toISOString() })),
      });
      await wait();
      next = () => "unreachable";
      for (const text of ["Goes one", "Goes two", "First line\nSecond line\nThird line"]) {
        ids.push(await Wink.task(text));
        await wait();
      }
      await inbox(ids[0]);
      check(orderOf(ids) === ids.join(), "to send: the oldest first, as they leave");
      const title = row(ids[2]).querySelector("b"),
        line = parseFloat(getComputedStyle(title).lineHeight);
      check(
        title.textContent === "First line\nSecond line\nThird line" && Math.round(title.offsetHeight / line) === 2,
        "a row shows two lines of its words",
      );
      next = () => "accepted";
      reach = true;
      await flushUnsent();
      await wait();
      const at = new Date().toISOString();
      receive({ receipts: ids.map(id => ({ id, state: "working", at, step: "Reading the header" })) });
      await wait();
      await inbox(ids[0]);
      check(orderOf(ids) === ids.join(), "in progress: the oldest first too");
      check(row(ids[0]).querySelector("small").textContent === "Text · Reading the header", "a step goes with what the task is");
      receive({ receipts: [{ id: ids[0], state: "done", at }] });
      await wait();
      check(row(ids[0]).querySelector(".circle.ok") && !row(ids[0]).querySelector(".thumb"), "a text that ended has the circle");
      // How long ago, in the words of QueueConnectionTests: one unit, and nothing before the first whole minute.
      for (const [minutes, words] of [
        [1410, "24 hr ago"],
        [151, "3 hr ago"],
        [150, "2 hr ago"],
        [125, "2 hr ago"],
        [60, "1 hr ago"],
        [59.1, "59 min ago"],
        [1, "1 min ago"],
        [0.1, "just now"],
      ]) {
        receive({ receipts: [{ id: ids[1], state: "done", at: new Date(Date.now() - minutes * 60000).toISOString() }] });
        await wait();
        const says = row(ids[1]).querySelector("small").textContent;
        check(says === "Done, no reply · " + words, "ended " + minutes + " minutes ago: " + says);
      }
      {
        const opens = new Date();
        opens.setDate(opens.getDate() + 3);
        opens.setHours(18, 30, 0, 0);
        next = () => ({ refused: "overCap", code: "over_cap", cap: "weekly_text", retryAt: opens.toISOString() });
        const late = await Wink.task("Over the week's");
        await wait();
        const says = (await inbox(late)).querySelector("small").textContent;
        const { hourCycle } = new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).resolvedOptions();
        const renewal = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hourCycle });
        check(says === "Weekly text limit · renews " + renewal.format(opens), "a weekly limit says when it renews: " + says);
        next = () => "accepted";
        discard(late)?.click();
        await wait();
      }
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await wait();
      const before = sent.length;
      opt("capture").click();
      opt("zone-whole").click();
      await wait();
      write("Seen");
      opt("send").click();
      await until(() => sent.length > before);
      await wait();
      const seen = sent.at(-1).manifest.id;
      receive({ receipts: [{ id: seen, state: "done", at }] });
      await wait();
      const button = (await inbox(seen)).querySelector('[data-option="view-attachment"]');
      check(
        button?.querySelector(".thumb") && button.querySelector(".fx.ok") && !row(seen).querySelector(".circle"),
        "a capture that ended keeps its thumbnail, with how it ended on its corner",
      );
    }
    {
      // Its card is open to change it, and it goes meanwhile: the change goes after it, and is not left in the list alone.
      const change = async (words, goes, { files, press, make, leaves = true } = {}) => {
        next = () => "unreachable";
        const id = make ? await make(words) : await Wink.task(words, files && { files });
        for (let i = 0; i < 6 && !row(id); i++) {
          opt("queue").click();
          await wait();
        }
        for (let i = 0; i < 40 && row(id).querySelector(".spin"); i++) await wait(25); // while it is tried, its row opens the conversation
        row(id).click();
        await wait();
        check(__state().composing && $("textarea").value === words, "its card opens to change it: " + words);
        write(words + ", and more");
        const before = edits.length;
        await goes(id);
        press?.();
        opt("send").click();
        await wait(200);
        await flush();
        for (let i = 0; i < 80 && leaves && (item(id).unsent || item(id).changed); i++) {
          await flushUnsent();
          await wait(25);
        }
        const said = edits
          .slice(before)
          .filter(e => e.manifest.id === id)
          .map(e => e.manifest.text);
        const last = sent.filter(s => s.manifest.id === id).at(-1).manifest.text,
          { text, changed } = item(id);
        const after = sent
            .filter(s => s.manifest.kind === "correction" && s.manifest.refersTo === id)
            .map(s => s.manifest.text)
            .join(),
          failed = !!item(id).editFailed;
        if (leaves && !item(id).unsent) {
          receive({ receipts: [{ id, state: "done", at: new Date().toISOString() }] });
          await wait();
        } // room for the next
        return { id, said, last, text, changed, after, failed };
      };
      const went = await change("written offline", async id => {
        next = () => "accepted";
        await flush();
        check(!item(id).unsent && __state().composing, "it goes with its card open");
      });
      check(
        went.last === "written offline" &&
          went.said.join() === "written offline, and more" &&
          went.text === "written offline, and more" &&
          !went.changed,
        "changed after it went by itself, the change reaches the other side: " + went.said.join(),
      );
      edit = () => ({ refused: "other", code: "malformed" });
      const refused = await change("said no to", async () => {
        next = () => "accepted";
        await flush();
      });
      edit = () => "accepted";
      check(
        refused.said.length === 1 && refused.text === "said no to" && !refused.changed,
        "and one refused goes back to the words that went: " + refused.text,
      );
      let answer;
      const going = await change("on its way", async id => {
        next = m =>
          m.id === id
            ? new Promise(resolve => {
                answer = resolve;
              })
            : "accepted";
        flushUnsent();
        for (let i = 0; i < 80 && !answer; i++) await wait(25);
        setTimeout(() => answer("accepted"), 100);
      });
      check(
        going.last === "on its way" && going.said.join() === "on its way, and more",
        "and so does one changed while it goes, once: " + going.said.join(),
      );
      // The answer comes just as «Send» is pressed, which is when the card and the answer both write what is kept.
      const onItsWay = async id => {
        answer = null;
        next = m =>
          m.id === id
            ? new Promise(resolve => {
                answer = resolve;
              })
            : "accepted";
        flushUnsent();
        for (let i = 0; i < 80 && !answer; i++) await wait(25);
      };
      const png = () => new File([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)], "capture.png", { type: "image/png" });
      // As the sealed transport: a file goes in an edit of the words by where it was left, or cannot be sealed.
      const took = m => ({
        accepted: { ...m, ...(m.attachments ? { attachments: m.attachments.map(a => ({ ...a, file: { id: "f" } })) } : {}) },
      });
      edit = (m, files) => ((m.attachments || []).some(a => !a.file) && !files.length ? { refused: "cannotSeal" } : took(m));
      // Writing takes a while, so that what does not wait for its turn always meets the other.
      const slowly = async work => {
        const { put, reserve } = store;
        store.put = async (key, value) => {
          await wait(40);
          return put(key, value);
        };
        store.reserve = async (key, value) => {
          await wait(40);
          return reserve(key, value);
        };
        try {
          return await work();
        } finally {
          Object.assign(store, { put, reserve });
        }
      };
      for (const files of [undefined, [png()]])
        for (const late of [false, true]) {
          const words = (files ? "a capture" : "words") + (late ? " answered after the press" : " answered at the press");
          const reply = () => answer(took(sent.at(-1).manifest));
          const met = await slowly(() => change(words, onItsWay, { files, press: () => (late ? setTimeout(reply, 15) : reply()) }));
          check(
            met.said.at(-1) === words + ", and more" && met.text === words + ", and more" && !met.changed && !met.failed,
            "the change reaches the other side: " + words,
          );
        }
      {
        // Changed after it was read to be sent and before it was noted as handed: the old words go, and the change after them.
        const get = store.get;
        let held;
        const gap = await change(
          "read to be sent",
          async id => {
            next = took;
            check(!item(id).handed, "it was never tried");
            store.get = async key => {
              const value = await get(key);
              if (key === id && !held) {
                held = true;
                await wait(150);
              }
              return value;
            };
            receive({ pairing: "paired" });
            flushUnsent();
            for (let i = 0; i < 200 && !held; i++) await wait(5);
          },
          {
            make: async text => {
              receive({ pairing: "unpaired" });
              return (await send({ text, queueOnly: true })).id;
            },
          },
        );
        store.get = get;
        check(
          gap.last === "read to be sent" && gap.said.join() === "read to be sent, and more" && !gap.changed,
          "changed as it is about to go, the change follows: " + gap.said.join(),
        );
      }
      for (const first of ["the answer", "the recording", "a recording it had not"]) {
        // A new recording in place of what it had, as the answer comes; and handed once more before that answer is noted.
        next = () => "unreachable";
        const { id } = await send({
          text: "replaced",
          attachment: first === "a recording it had not" ? null : clip("one"),
          queueOnly: true,
        });
        await flushUnsent();
        await onItsWay(id);
        await slowly(async () => {
          const reply = took(sent.at(-1).manifest),
            replace = () => send({ id, text: "replaced", attachment: clip("two"), queueOnly: true });
          if (first === "the answer") {
            answer(reply);
            next = took;
            await wait(15);
            await replace();
          } else {
            await replace();
            answer(reply);
            next = took;
            for (let i = 0; i < 6; i++) {
              flushUnsent();
              await wait(8);
            }
          }
          await wait(200);
          await flush();
          for (let i = 0; i < 80 && (item(id).unsent || item(id).changed); i++) {
            await flushUnsent();
            await wait(25);
          }
        });
        const made = edits.filter(e => e.manifest.id === id && e.files.length).at(-1);
        check(
          made && (await made.files[0][1].text()) === "two" && !item(id).changed && !item(id).unsent,
          "a recording replaced as the answer comes reaches the other side, first " + first,
        );
        receive({ receipts: [{ id, state: "done", at: new Date().toISOString() }] });
        await wait();
      }
      for (const [recorded, lag] of [
        [false, 0],
        [false, 15],
        [true, 0],
        [true, 15],
      ]) {
        // The answer asks for another id as «Send» is pressed: the change goes under the new one.
        next = () => "unreachable";
        const words = (recorded ? "a recording renamed " : "renamed ") + lag,
          { id } = await send({ text: words, attachment: recorded ? clip("one") : null, queueOnly: true });
        await flushUnsent();
        const now = () => rows().find(x => x.id === id || x.previousIDs?.includes(id));
        for (let i = 0; i < 6 && !row(id); i++) {
          opt("queue").click();
          await wait();
        }
        for (let i = 0; i < 40 && row(id).querySelector(".spin"); i++) await wait(25);
        if (!recorded) {
          row(id).click();
          await wait();
          check(__state().composing && $("textarea").value === words, "its card opens to change it: " + words);
          write(words + ", and more");
        }
        await onItsWay(id);
        await slowly(async () => {
          answer({ newID: true, clockOffset: 0 });
          next = took;
          if (lag) await wait(lag);
          if (recorded) await send({ id: now().id, text: words, attachment: clip("two"), queueOnly: true });
          else opt("send").click();
          await wait(300);
          await flush();
          for (let i = 0; i < 80 && (now().unsent || now().changed); i++) {
            await flushUnsent();
            await wait(25);
          }
        });
        const last = [...sent, ...edits].filter(e => e.manifest.id === now().id).at(-1);
        check(
          now().id !== id && last && (recorded ? (await last.files[0]?.[1].text()) === "two" : last.manifest.text === words + ", and more"),
          "a change goes under the new id: " + words,
        );
        check(!__state().composing && !__state().sending, "and the card is not left waiting");
        receive({ receipts: [{ id: now().id, state: "done", at: new Date().toISOString() }] });
        await wait();
      }
      {
        // Changed again as the answer to the change before comes.
        let answerEdit;
        const again = await slowly(() =>
          change(
            "changed twice",
            async id => {
              next = took;
              await flush();
              edit = m =>
                new Promise(resolve => {
                  answerEdit = () => resolve(took(m));
                });
              await send({ id, text: "changed twice", attachment: clip("three"), queueOnly: true });
              flushUnsent();
              for (let i = 0; i < 80 && !answerEdit; i++) await wait(25);
            },
            {
              press: () =>
                setTimeout(() => {
                  edit = took;
                  answerEdit();
                }, 15),
            },
          ),
        );
        check(
          again.said.at(-1) === "changed twice, and more" && !again.changed && !again.failed,
          "changed again as the answer to a change comes, it goes too: " + again.said.join(" / "),
        );
      }
      {
        // Its recording replaced while what the computer has is being put away.
        next = took;
        edit = () => "accepted";
        const { id } = await send({ text: "put away", attachment: clip("one"), queueOnly: true });
        await flush();
        receive({ receipts: [{ id, state: "working", at: new Date().toISOString() }] });
        const get = store.get;
        let held;
        store.get = async key => {
          const value = await get(key);
          if (key === id && !held) {
            held = true;
            await wait(120);
          }
          return value;
        };
        reach = true;
        window.dispatchEvent(new Event("online"));
        for (let i = 0; i < 200 && !held; i++) await wait(5);
        await send({ id, text: "put away", attachment: clip("two"), queueOnly: true });
        // Late on a busy computer, but never lost.
        const lastSent = async () =>
          sent
            .filter(({ manifest }) => manifest.refersTo === id)
            .at(-1)
            ?.files[0][1].text();
        for (let tries = 0; tries < 25 && (await lastSent()) !== "two"; tries++) {
          await wait(200);
          await flush();
        }
        store.get = get;
        reach = false;
        check(held && (await lastSent()) === "two", "a recording replaced while the last one is put away is not lost");
        receive({ receipts: [{ id, state: "done", at: new Date().toISOString() }] });
        await wait();
      }
      {
        // Two changes waiting, and the second changed again while the first is on its way: its last words go.
        const waitingChange = async words => {
          edit = () => "unreachable";
          return (
            await change(
              words,
              async () => {
                next = took;
                await flush();
              },
              { leaves: false },
            )
          ).id;
        };
        const second = await waitingChange("two waiting, second"),
          first = await waitingChange("two waiting, first");
        for (let i = 0; i < 6 && !row(second); i++) {
          opt("queue").click();
          await wait();
        }
        for (let i = 0; i < 40 && row(second).querySelector(".spin"); i++) await wait(25);
        row(second).click();
        await wait();
        check(
          __state().composing && item(second).changed === "text" && item(first).changed === "text",
          "both changes wait, and the card of the second opens again",
        );
        write("the last words");
        let answerEdit;
        edit = m =>
          m.id === first && !answerEdit
            ? new Promise(resolve => {
                answerEdit = () => resolve(took(m));
              })
            : took(m);
        flushUnsent();
        for (let i = 0; i < 80 && !answerEdit; i++) await wait(25);
        opt("send").click();
        await wait(100);
        answerEdit();
        for (let i = 0; i < 80 && (item(first).changed || item(second).changed); i++) {
          await flushUnsent();
          await wait(25);
        }
        check(
          edits.filter(e => e.manifest.id === second).at(-1).manifest.text === "the last words" && item(second).text === "the last words",
          "changed again while another change is on its way, the last words go",
        );
        for (const id of [first, second]) receive({ receipts: [{ id, state: "done", at: new Date().toISOString() }] });
        await wait();
      }
      // The computer works on it already: nothing can be edited there, and a correction goes after it.
      for (const files of [undefined, [png()]]) {
        const words = files ? "a capture it works on" : "words it works on";
        const working = await change(
          words,
          async id => {
            next = took;
            await flush();
            receive({ receipts: [{ id, state: "working", at: new Date().toISOString() }] });
            await wait();
          },
          { files },
        );
        check(
          !working.said.length && working.after === words + ", and more" && !working.failed && !working.changed,
          "a correction goes after what the computer has: " + words + (working.failed ? ", refused" : ""),
        );
      }
      edit = () => "accepted";
      const waits = await change("still here", async () => {}, { leaves: false });
      check(
        !waits.said.length && item(waits.id).unsent && (await store.get(waits.id)).manifest.text === "still here, and more",
        "one that still waits is changed in place",
      );
      next = () => "accepted";
      await flush();
      receive({ receipts: [{ id: waits.id, state: "done", at: new Date().toISOString() }] });
      await wait();
    }
    lines.push("ALL PASSED (" + lines.length + " checks)");
  } catch (error) {
    lines.push("FAIL " + error.stack);
  }
  out.textContent = lines.join("\n");
  document.title = "done";
})();
