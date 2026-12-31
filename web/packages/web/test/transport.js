// The web SDK's checks through the transport interface, with a transport that lives here only: the same cases as the
// Swift SDK's (ios/Tests/WinkTests). run.mjs puts wink.js and this file in one page.
(async () => {
  const lines = [];
  let fails = 0;
  const checks = () => lines.filter(l => /^(PASS|FAIL) /.test(l)).length;
  const ok = (cond, what) => {
    if (!cond) fails++;
    lines.push((cond ? "PASS " : "FAIL ") + what);
    document.getElementById("out").textContent = lines.join("\n");
  };
  const tick = (ms = 30) => settle(ms);
  const until = async f => {
    for (let i = 0; i < 60 && !f(); i++) await tick(50);
    return !!f();
  };
  // The test transport: edit(manifest, files), outcomes with reasons, receive says whether it kept what it was handed.
  class TestTransport {
    constructor(ch) {
      Object.assign(this, {
        ch,
        sent: [],
        edits: [],
        withdrawals: [],
        log: [],
        connections: 0,
        rounds: 0,
        answer: "accepted",
        reachable: true,
        waiting: [],
        held: null,
        adds: false,
        uploads: 0,
        answers: {},
      });
    }
    connect(r) {
      this.connections++;
      this.receive = r;
    }
    async refresh() {
      this.rounds++;
      if (!this.reachable) return false;
      const w = this.waiting;
      this.waiting = [];
      for (const x of w) if (this.receive(x) !== true) this.waiting.push(x);
      return true;
    }
    // One answer each for the next calls, before `answer` again.
    answering() {
      return this.next?.length ? this.next.shift() : this.answer;
    }
    // With expiresAfter (ms), accepted with when it lets each one go, from when it was first sent; an edit keeps it.
    // With adds, as a sealed transport says where the files went: a file object on each attachment without one.
    went(m) {
      const answer = this.byId?.[m.id] || this.answering();
      if (answer !== "accepted" || (!this.adds && !this.expiresAfter)) return answer;
      this.expiries = this.expiries || {};
      const expires = this.expiresAfter
        ? (this.expiries[m.id] = this.expiries[m.id] || new Date(Date.now() + (this.ahead || 0) + this.expiresAfter).toISOString())
        : undefined;
      if (!this.adds) return { accepted: true, expires };
      const w = JSON.parse(JSON.stringify(m));
      (w.attachments || []).forEach(a => {
        if (!a.file)
          a.file = {
            id: String(++this.uploads).padStart(32, "0"),
            key: "ab".repeat(32),
            sha256: "cd".repeat(32),
            size: (a.size || 0) + 16,
          };
      });
      return { accepted: w, expires };
    }
    // The sealed transport notes the answer of each task it delivers: handed again, it gives that one and nothing goes.
    async send(m, files) {
      if (this.answers[m.id]) return this.answers[m.id];
      this.log.push("send:" + m.id);
      await this.held;
      this.sent.push({ m, files: files.map(([n, b]) => [n, b.size]) });
      this.log.push("sent:" + m.id);
      const answer = this.went(m);
      if (answer === "accepted" || answer.accepted) this.answers[m.id] = answer;
      return answer;
    }
    // Keeps the next answers to a send until the function that it gives is called.
    hold() {
      let answer;
      this.held = new Promise(resolve => {
        answer = resolve;
      });
      return () => {
        this.held = null;
        answer();
      };
    }
    async edit(m, files) {
      this.edits.push({ m, files: files.map(([n, b]) => [n, b.size]) });
      return this.went(m);
    }
    async withdraw(id) {
      this.log.push("withdraw:" + id);
      this.withdrawals.push(id);
      return this.answering();
    }
  }
  const transports = {};
  window.__testTransport = ch => (transports[ch] = new TestTransport(ch));
  window.addEventListener("error", e => {
    lines.push("ERROR " + e.message);
    document.getElementById("out").textContent = lines.join("\n");
  });
  lines.push("START");
  document.getElementById("out").textContent = "START";
  try {
    localStorage.clear();
    Wink.fonts = false;
    await Wink.start({ channels: { shop: { agent: { name: "Agent A" } } }, front: { metadata: { surface: "panel" } } });
    await tick();
    const T = transports.shop;
    ok(T && T.connections === 1, "the channel's transport is connected once");
    ok(T && T.rounds >= 1, "a round at start");
    const root = document.getElementById("wink-root").shadowRoot;
    const $ = s => root.querySelector(s),
      opt = id => root.querySelector(`[data-option="${id}"]`);
    // The queue open (a first click may only fold what was open).
    const openQueue = async () => {
      for (let i = 0; i < 8 && !$(".sheet").classList.contains("shown"); i++) {
        opt("queue").click();
        await tick(250);
      }
    };

    // The computer is there, an agent waiting: the light.
    T.receive({ presence: { agent: "Claude", lastSeen: new Date().toISOString(), waiting: true } });
    const id = await Wink.task("Make it blue", { files: [new File([Uint8Array.of(255, 216, 255)], "capture.jpg", { type: "image/png" })] });
    ok(await until(() => !!id && T.sent.length === 1), "a task goes through send");
    const bad = { files: [new File(["document"], "note.txt")] };
    ok(
      (await Wink.task("invalid", bad)) === null && (await Wink.reply(id, "invalid", bad)) === null && T.sent.length === 1,
      "generic files never reach the transport through task or reply",
    );
    const m = T.sent[0].m;
    ok(m.id === id && m.text === "Make it blue" && m.protocol === "wink/1", "with its manifest");
    ok(m.metadata && m.metadata.surface === "panel", "with the config's metadata");
    ok(
      m.attachments && m.attachments[0].name === "capture.jpg" && T.sent[0].files[0][0] === "capture.jpg" && T.sent[0].files[0][1] === 3,
      "with its file",
    );
    await openQueue();
    ok(await until(() => $(".presence").classList.contains("attended")), "the presence said through the transport lights green");
    const row = () => root.querySelector(`.row[data-id="${id}"]`);
    ok(
      row()?.classList.contains("working") &&
        row().querySelector(".spin") &&
        !row().querySelector(".go") &&
        row().textContent.includes("Waiting for your computer"),
      "accepted and no receipt yet: in progress, waiting for the computer, with no Send",
    );

    // Receipts, pushed as a socket would: shown without a round.
    T.receive({ receipts: [{ id, state: "working", at: new Date().toISOString(), step: "Reading the CSS" }] });
    await tick();
    ok(await until(() => row()?.classList.contains("working")), "a working receipt moves it to in progress");
    T.waiting.push({ receipts: [{ id, state: "done", at: new Date().toISOString(), reply: "Blue now" }] });
    document.dispatchEvent(new Event("visibilitychange"));
    await tick(100);
    ok(await until(() => row()?.classList.contains("done")), "a done receipt said on a round moves it to done");
    ok(
      await until(() => JSON.parse(localStorage.getItem("wink-receipts") || "{}")["shop/" + id]?.state === "done"),
      "the receipts are kept in this browser",
    );

    // A conversation: the agent's question, and a reply to it.
    const id2 = await Wink.task("Which page?");
    T.receive({ receipts: [{ id: id2, state: "working", at: new Date().toISOString() }] });
    T.receive({
      entries: [
        {
          id: "29991231T000000Z-aaaa",
          thread: id2,
          at: new Date().toISOString(),
          by: "Claude",
          kind: "question",
          text: "The home page?",
          options: ["Yes", "No"],
        },
      ],
    });
    await tick();
    ok(
      await until(() => JSON.parse(localStorage.getItem("wink-threads") || "{}").shop?.entries?.[id2]?.length === 1),
      "an entry is kept with its task",
    );
    opt("close-queue").click();
    await tick();
    for (let i = 0; i < 3 && opt("mark").title === "Close"; i++) {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await tick();
    } // the bar folded
    const markTitle = opt("mark").title || "";
    ok(/asking/.test(markTitle), "the mark says the agent asks (" + markTitle + ")");
    const r2 = await Wink.reply(id2, "Yes");
    const msg = T.sent[T.sent.length - 1].m;
    ok(r2 && msg.kind === "message" && msg.thread === id2, "a reply goes through send as a message of its task");

    // Not reachable: it waits, and goes on the next round that reaches.
    T.answer = "unreachable";
    T.reachable = false;
    const id3 = await Wink.task("Later");
    const tries = T.sent.filter(s => s.m.id === id3).length;
    ok(tries === 1, "tried once while unreachable");
    T.answer = "accepted";
    T.reachable = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await tick(150);
    ok(await until(() => T.sent.filter(s => s.m.id === id3).length === 2), "sent again once the other side is reached");

    // Sent once: in progress from the first press, whatever the network does.
    {
      const rowOf = x => root.querySelector(`.row[data-id="${x}"]`),
        go = x => rowOf(x)?.querySelector('[data-option="send-now"]');
      const times = x => T.sent.filter(s => s.m.id === x).length,
        until = async f => {
          for (let i = 0; i < 60 && !f(); i++) await tick(50);
          return !!f();
        };
      const sending = x =>
        rowOf(x)?.classList.contains("working") && !!rowOf(x).querySelector(".spin") && !go(x) && rowOf(x).textContent.includes("Sending");
      const toSend = () => opt("tab-to-send").getAttribute("aria-label");
      await openQueue();
      T.answer = "unreachable";
      T.reachable = false;
      const two = await Wink.task("Pressed often");
      await openQueue();
      ok(
        (await until(() => go(two))) && rowOf(two).classList.contains("toSend") && toSend() === "To send · 1",
        "one that could not go keeps its Send",
      );
      const before = times(two),
        button = go(two);
      let answer = T.hold();
      button.click();
      ok(!$(".sheet").classList.contains("shown"), "the Inbox folds with the press, not with the answer");
      for (let i = 0; i < 4; i++) {
        rowOf(two).append(button);
        button.click();
        await tick(40);
      } // the same button, as a hurried finger finds it
      await openQueue();
      ok(sending(two), "one press puts it in progress before any answer");
      answer();
      ok((await until(() => go(two))) && times(two) === before + 1, "pressed five times, it goes once; not reached, its Send comes back");
      T.answer = "accepted";
      T.reachable = true;
      answer = T.hold();
      go(two).click();
      await openQueue();
      ok(sending(two), "and it can go again");
      answer();
      ok(
        (await until(() => rowOf(two)?.textContent.includes("Waiting for your computer"))) &&
          !go(two) &&
          times(two) === before + 2 &&
          JSON.parse(localStorage.getItem("wink-sent")).filter(x => x.text === "Pressed often").length === 1,
        "accepted: in progress until the computer takes it, one task and one id",
      );
      T.receive({ receipts: [{ id: two, state: "done", at: new Date().toISOString() }] });
      await tick();
    }

    // What is begun while the «Send» or the «Retry» of a row travels is still there when its answer comes.
    for (const option of ["send-now", "retry"]) {
      T.answer = option === "send-now" ? "unreachable" : "accepted";
      T.reachable = option !== "send-now";
      const id = await Wink.task("Travels with " + option);
      if (option === "retry") T.receive({ receipts: [{ id, state: "failed", at: new Date().toISOString() }] });
      const button = () => root.querySelector(`.row[data-id="${id}"] [data-option="${option}"]`);
      await openQueue();
      opt(option === "retry" ? "tab-all" : "tab-to-send").click();
      await until(button);
      T.answer = "accepted";
      const calls = T.log.length,
        answer = T.hold();
      button().click();
      await until(() => T.log.length > calls);
      if (!__state().open) opt("mark").click();
      opt("chat").click();
      $(".compose textarea").value = "Something else";
      __overlay.stroke([[12, 12, 37]]);
      answer();
      const last = () => __overlay.rows().find(row => row.text === "Travels with " + option);
      await until(() => !last().unsent && last().id === T.sent.at(-1).m.id);
      await tick(300);
      ok(
        __state().composing && $(".compose textarea").value === "Something else" && !opt("erase").disabled,
        `the card and the strokes begun while «${option}» travels stay`,
      );
      opt("erase").click();
      opt("close-card").click();
      T.reachable = true;
      await tick();
    }

    // The conversation of a task that failed has its «Retry», as its row does.
    {
      const talk = () => root.querySelector(".tl"),
        rowOf = x => root.querySelector(`.row[data-id="${x}"]`);
      const openTalk = async (x, title) => {
        for (let i = 0; i < 6 && talk().querySelector(".root p")?.textContent !== title; i++) {
          await openQueue();
          opt("tab-all")?.click();
          await tick();
          (rowOf(x)?.querySelector('[data-option="view-reply"]') || rowOf(x))?.click();
          await tick();
        }
      };
      const failed = await Wink.task("Could fail");
      T.receive({ receipts: [{ id: failed, state: "failed", at: new Date().toISOString(), reason: "No disk space" }] });
      await tick();
      await openTalk(failed, "Could fail");
      const again = () => [...talk().querySelectorAll('[data-option="retry"]')].filter(b => b.offsetParent);
      ok(
        again().length === 1 && talk().textContent.includes("No disk space"),
        "the conversation of a failed task has one Retry, with the reason",
      );
      const before = T.sent.length;
      again()[0].click();
      ok(
        (await until(() => T.sent.length === before + 1)) && T.sent.at(-1).m.retryOf === failed && T.sent.at(-1).m.text === "Could fail",
        "and it sends the task again, once",
      );
      const repeated = T.sent.at(-1).m.id;
      await openQueue();
      ok(await until(() => rowOf(repeated)?.classList.contains("working")), "which goes to In progress");

      // The field empties with the press: what is typed before the answer is of the next message.
      const field = $("textarea.say");
      const type = words => {
        field.setRangeText(words, field.selectionStart, field.selectionEnd, "end");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const talked = await Wink.task("Goes on");
      T.receive({ receipts: [{ id: talked, state: "done", at: new Date().toISOString(), reply: "Done" }] });
      await tick();
      await openTalk(talked, "Goes on");
      const refused = { refused: "other" };
      for (const [outcome, left, what] of [
        ["accepted", "the footer", "accepted, what was typed since stays"],
        [refused, "The second page the footer", "refused, the words are back before what was typed since"],
      ]) {
        T.answer = outcome;
        const sends = T.sent.length,
          reply = T.hold();
        type("The second page");
        opt("talk-send").focus(); // as a press does
        opt("talk-send").click();
        const isFree = field.value === "" && field.getRootNode().activeElement === field;
        type("the footer");
        reply();
        await until(() => T.sent.length > sends);
        await tick(300);
        ok(isFree && field.value === left, "a reply empties its field with the press, ready to write in: " + what);
        field.value = "";
      }
      T.answer = "accepted";
      opt("close-reply").click();
      await tick();

      // An answer: its addresses open, and nothing else of it is markup.
      let asked = 0;
      const answer = async (text, title = "Asks " + ++asked) => {
        const id = await Wink.task(title);
        T.receive({ receipts: [{ id, state: "done", at: new Date().toISOString(), reply: text }] });
        await tick();
        const close = opt("close-reply");
        if (close?.offsetParent) {
          close.click();
          await tick();
        }
        await openTalk(id, title);
        const bubble = talk().querySelector(".rep .bub"),
          links = [...bubble.querySelectorAll("a")];
        const said = {
          text: bubble.textContent,
          links: links.map(l => l.getAttribute("href")),
          safe: links.every(l => l.target === "_blank" && l.rel === "noopener noreferrer"),
          others: bubble.querySelectorAll(":not(a, .md)").length,
          whole: talk().textContent,
        };
        opt("close-reply").click();
        await tick();
        return said;
      };
      for (const { text, links } of window.__links) {
        // ui/links.json, the same for every SDK
        const said = await answer(text);
        ok(
          said.text === text && said.links.join() === links.join() && said.safe && !said.others,
          "an answer links only its http and https addresses: " + (links.join(" ").slice(0, 100) || "none"),
        );
      }
      const markup = 'Put <b style="color:red" data-css="top:0"> there',
        asks = 'Why <i style="top:0">?',
        said = await answer(markup, asks);
      ok(
        said.text === markup && !said.others && said.whole.includes(asks),
        "words and answers that hold markup and styles are shown as they were written",
      );
      await openQueue();
      ok(
        [...root.querySelectorAll(".row")].some(r => r.textContent.includes(asks)),
        "in the Inbox too",
      );
    }

    // Editing one still to send: its text through edit.
    const id4 = await Wink.task("Smaller");
    await openQueue();
    const rowAction = (id, name) => {
      const row = () => root.querySelector(`.row[data-id="${id}"]`);
      row().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, composed: true, clientX: 20, clientY: 20 }));
      row().querySelector(`[data-option=row-${name}]`).click();
    };
    rowAction(id4, "edit");
    await tick();
    $("textarea").value = "Much smaller";
    $("textarea").dispatchEvent(new Event("input", { bubbles: true }));
    opt("send").click();
    await tick(100);
    ok(
      await until(
        () => T.edits.length === 1 && T.edits[0].m.id === id4 && T.edits[0].m.text === "Much smaller" && T.edits[0].files.length === 0,
      ),
      "an edit of the text goes through edit: the whole manifest, no file",
    );
    // Too late: a correction instead.
    T.answer = "taken";
    await openQueue();
    rowAction(id4, "edit");
    await tick();
    $("textarea").value = "Tiny";
    $("textarea").dispatchEvent(new Event("input", { bubbles: true }));
    const before = T.sent.length;
    opt("send").click();
    await tick(100);
    await until(() => T.sent.length > before);
    const corr = T.sent[T.sent.length - 1].m;
    ok(
      T.sent.length === before + 1 && corr.kind === "correction" && corr.refersTo === id4 && corr.text === "Tiny",
      "taken: the edit goes as a correction",
    );
    T.answer = "accepted";

    // Withdrawing one still to send; taken meanwhile, a cancellation.
    const id5 = await Wink.task("Never mind");
    await openQueue();
    rowAction(id5, "cancel");
    await tick(100);
    ok(
      await until(() => T.withdrawals.includes(id5) && !root.querySelector(`.row[data-id="${id5}"]`)),
      "withdraw takes it back, and it leaves the queue",
    );
    const id6 = await Wink.task("Nor this");
    T.answer = "taken";
    await openQueue();
    rowAction(id6, "cancel");
    await tick(100);
    await until(() => T.sent[T.sent.length - 1].m.kind === "cancellation");
    const canc = T.sent[T.sent.length - 1].m;
    ok(T.withdrawals.includes(id6) && canc.kind === "cancellation" && canc.refersTo === id6, "taken: a cancellation goes after it");
    T.answer = "accepted";

    // ---- The interface fitted to the sealed relay (docs/SEALED-FORMAT.md) ----
    const items = () => JSON.parse(localStorage.getItem("wink-sent") || "[]");
    const itemOf = x => items().find(i => i.id === x);
    const round = async (ms = 150) => {
      document.dispatchEvent(new Event("visibilitychange"));
      await tick(ms);
    };
    const count = x => T.sent.filter(s => s.m.id === x).length;
    ok(await until(() => itemOf(id6) && !itemOf(id6).withdrawn), "taken: back in the queue, the withdrawal let go");
    const closeQueue = async () => {
      if ($(".sheet").classList.contains("shown")) {
        opt("close-queue").click();
        await tick();
      }
    };
    const editTo = async (x, words) => {
      await openQueue();
      rowAction(x, "edit");
      await tick();
      $("textarea").value = words;
      $("textarea").dispatchEvent(new Event("input", { bubbles: true }));
      opt("send").click();
      await tick(150);
    };
    const cancelIt = async x => {
      await openQueue();
      rowAction(x, "cancel");
      await tick(150);
    };

    // Refused as the person sends it: nothing is made (the card stays).
    T.answer = { refused: "tooLarge", code: "file_too_large" };
    const idR = await Wink.task("Huge");
    ok(
      await until(() => idR == null && T.sent.filter(s => s.m.text === "Huge").length === 1 && !items().some(i => i.text === "Huge")),
      "refused at the send: tried once, nothing kept",
    );

    // Refused on a later round: it ends, failed, and is not tried again.
    T.answer = "unreachable";
    T.reachable = false;
    const idF = await Wink.task("Refused later");
    T.reachable = true;
    T.answer = { refused: "notActive", code: "inactive" };
    await round();
    ok(await until(() => itemOf(idF)?.error === true && !itemOf(idF).unsent), "refused for good on a round: failed");
    await openQueue();
    ok(
      await until(() => root.querySelector(`.row[data-id="${idF}"]`)?.classList.contains("failed")),
      "the queue shows it failed, with the existing texts",
    );
    await closeQueue();
    await round();
    ok(await until(() => count(idF) === 2), "a refused one is not tried again (" + count(idF) + " sends)");

    // Refused with when to try again: not before, every round, but after.
    T.answer = "unreachable";
    T.reachable = false;
    const idW = await Wink.task("Over the cap"),
      again = Date.now() + 2500;
    T.reachable = true;
    T.answer = { refused: "overCap", code: "over_cap", retryAt: new Date(again).toISOString() };
    await round();
    ok(
      await until(() => count(idW) === 2 && itemOf(idW).unsent && itemOf(idW).notBefore === again),
      "over a cap: kept to send, not before retryAt",
    );
    T.answer = "accepted";
    await round();
    await round();
    ok(count(idW) === 2 || Date.now() > again, "not tried again before retryAt");
    await tick(Math.max(0, again - Date.now()) + 50);
    await round();
    ok(await until(() => count(idW) === 3 && !itemOf(idW).unsent), "tried again after retryAt, and accepted");

    // An unreachable edit: the edit again on a later round, never a correction (the iOS SDK's rule).
    const idE = await Wink.task("Blue");
    T.answer = "unreachable";
    const sentBefore = T.sent.length,
      editsBefore = T.edits.length;
    await editTo(idE, "Green");
    // The round that follows the action tries it again at once, as it does for a send.
    await until(() => T.edits.length > editsBefore && itemOf(idE).changed === "text");
    const tried = T.edits.length - editsBefore;
    ok(tried >= 1 && T.sent.length === sentBefore, "unreachable edit: no correction (" + tried + " tries)");
    ok(itemOf(idE).text === "Green" && itemOf(idE).changed === "text", "the new text is kept here, to go");
    const unansweredEdits = T.edits.length;
    T.answer = "accepted";
    await round(300);
    ok(
      await until(() => T.edits.length === unansweredEdits + 1 && T.edits[T.edits.length - 1].m.text === "Green" && !itemOf(idE).changed),
      "the edit goes again once the other side answers",
    );
    await round(300);
    ok(T.edits.length === unansweredEdits + 1 && T.sent.length === sentBefore, "and only once, with no correction");

    // A refused edit ends the edit, not the instruction: the record and the row go back to it as it last went, with
    // nothing new shown; also when the refusal comes to a change that had waited.
    const idRe = await Wink.task("As it went");
    T.answer = { refused: "notActive", code: "inactive" };
    await editTo(idRe, "Refused change");
    await closeQueue();
    const keptOf = x =>
      new Promise(res => {
        const q = indexedDB.open("wink");
        q.onsuccess = () => {
          try {
            const g = q.result.transaction(q.result.objectStoreNames[0]).objectStore(q.result.objectStoreNames[0]).get(x);
            g.onsuccess = () => res(g.result);
            g.onerror = () => res(null);
          } catch {
            res(null);
          }
        };
        q.onerror = () => res(null);
      });
    const keptRe = () =>
      new Promise(res => {
        const q = indexedDB.open("wink");
        q.onsuccess = () => {
          try {
            const g = q.result.transaction(q.result.objectStoreNames[0]).objectStore(q.result.objectStoreNames[0]).get(idRe);
            g.onsuccess = () => res(g.result);
            g.onerror = () => res(null);
          } catch {
            res(null);
          }
        };
        q.onerror = () => res(null);
      });
    ok(
      $("textarea") && $("textarea").value === "Refused change" && opt("send") && opt("mark").title === "Close",
      "an edit refused at once leaves the card as it was, with the change in it",
    );
    opt("close-card").click();
    await tick(150);
    const k1 = await keptRe();
    ok(
      itemOf(idRe).text === "As it went" && !itemOf(idRe).error && !itemOf(idRe).changed && k1 && k1.manifest.text === "As it went",
      "a refused edit: back to it as it last went, not failed (" + JSON.stringify(itemOf(idRe)) + ")",
    );
    T.answer = "unreachable";
    await editTo(idRe, "Waited change");
    await closeQueue();
    T.answer = { refused: "notActive", code: "inactive" };
    await round(300);
    ok(
      await until(() => itemOf(idRe).text === "As it went" && !itemOf(idRe).error && !itemOf(idRe).changed),
      "and refused on a later round, the same",
    );
    await openQueue();
    ok(await until(() => !root.querySelector(`.row[data-id="${idRe}"]`)?.classList.contains("failed")), "the row stays as it was");
    await closeQueue();
    T.answer = "accepted";

    // A change made while a refused edit is still in flight is not undone by it, and goes once that edit is answered;
    // one edit of an id at a time. The card is busy while its
    // own edit goes, so the edit in flight here is one that had waited and goes on a round.
    const idFl = await Wink.task("As it went");
    T.answer = "unreachable";
    await editTo(idFl, "Change one"); // kept, to go on a later round
    await closeQueue();
    T.answer = "accepted";
    let firstEdit = true,
      flying = 0,
      most = 0;
    const handedFl = [];
    T.edit = async m => {
      T.edits.push({ m, files: [] });
      handedFl.push(m.text);
      most = Math.max(most, ++flying);
      try {
        if (firstEdit) {
          firstEdit = false;
          await tick(1000);
          return { refused: "notActive", code: "inactive" };
        }
        return "accepted";
      } finally {
        flying--;
      }
    };
    round(0); // the waiting change goes: in flight for a second, then refused for good
    await tick(100);
    await editTo(idFl, "Change two"); // made while it is in flight
    await closeQueue();
    await tick(1500);
    const kFl = await keptOf(idFl);
    ok(
      itemOf(idFl).text === "Change two" &&
        !itemOf(idFl).changed &&
        !itemOf(idFl).error &&
        kFl &&
        kFl.manifest.text === "Change two" &&
        handedFl.join() === "Change one,Change two",
      "a refused edit leaves a change made meanwhile, which goes after it (" + handedFl + ")",
    );
    ok(most === 1, "one edit of an id in flight at a time");
    delete T.edit;

    // The same id from two paths at once: a round flushing a waited change and the card's edit, started in one tick.
    // One edit in flight at a time (the id is marked before the first await).
    const idRace = await Wink.task("Raced");
    T.answer = "unreachable";
    await editTo(idRace, "Waited");
    await closeQueue();
    T.answer = "accepted";
    let flyingR = 0,
      mostR = 0;
    T.edit = async m => {
      T.edits.push({ m, files: [] });
      mostR = Math.max(mostR, ++flyingR);
      try {
        await tick(300);
        return "accepted";
      } finally {
        flyingR--;
      }
    };
    await openQueue();
    rowAction(idRace, "edit");
    await tick();
    $("textarea").value = "From the card";
    $("textarea").dispatchEvent(new Event("input", { bubbles: true }));
    document.dispatchEvent(new Event("visibilitychange"));
    opt("send").click();
    await tick(1200);
    await closeQueue();
    ok(
      await until(() => mostR === 1 && itemOf(idRace).text === "From the card" && !itemOf(idRace).changed),
      "the same id from a round and the card at once: one edit in flight (" + mostR + ")",
    );
    delete T.edit;

    // An unreachable withdrawal: out of the queue at once, kept until the other side answers.
    const idX = await Wink.task("Take it back");
    T.answer = "unreachable";
    await cancelIt(idX);
    await until(() => T.withdrawals.includes(idX) && itemOf(idX)?.withdrawn);
    const wtried = T.withdrawals.filter(w => w === idX).length;
    ok(wtried >= 1 && itemOf(idX)?.withdrawn === true, "unreachable withdrawal: recorded (" + wtried + " tries)");
    ok(!root.querySelector(`.row[data-id="${idX}"]`), "and out of the queue at once");
    await closeQueue();
    const unanswered = T.withdrawals.filter(w => w === idX).length;
    T.answer = "accepted";
    await round(300);
    ok(
      await until(() => T.withdrawals.filter(w => w === idX).length === unanswered + 1 && !itemOf(idX)),
      "tried again on a later round; answered, it is forgotten",
    );
    await round(300);
    ok(T.withdrawals.filter(w => w === idX).length === unanswered + 1, "and only once");

    const idLater = await Wink.task("Take it back later");
    const retryAt = new Date(Date.now() + 60000).toISOString();
    T.answer = { refused: "overCap", retryAt };
    await cancelIt(idLater);
    await until(() => itemOf(idLater)?.notBefore);
    await closeQueue();
    const attempts = T.withdrawals.filter(id => id === idLater).length;
    T.answer = "accepted";
    await round(200);
    ok(
      itemOf(idLater)?.withdrawn &&
        itemOf(idLater).notBefore === Date.parse(retryAt) &&
        T.withdrawals.filter(id => id === idLater).length === attempts,
      "a deferred withdrawal waits for retryAt",
    );

    // A withdrawal refused for good ends the withdrawal, not the instruction: one the other side accepted is back in
    // the queue (after a new pairing, one handed under the earlier identity is refused notPaired); one it never
    // accepted is let go.
    const idY = await Wink.task("Sent before the new pairing");
    T.answer = { refused: "notPaired", code: "unknown" };
    await cancelIt(idY);
    await closeQueue();
    ok(
      await until(() => T.withdrawals.includes(idY) && itemOf(idY) && !itemOf(idY).withdrawn && !itemOf(idY).error),
      "refused withdrawal of one accepted: the row is back",
    );
    await openQueue();
    ok(await until(() => !!root.querySelector(`.row[data-id="${idY}"]`)), "and shown in the queue as it stood");
    await closeQueue();
    T.answer = "unreachable";
    const idYu = await Wink.task("Never accepted");
    await cancelIt(idYu);
    await closeQueue();
    T.answer = { refused: "notPaired", code: "unknown" };
    await round(300);
    ok(await until(() => T.withdrawals.includes(idYu) && !itemOf(idYu)), "refused withdrawal of one never accepted: let go");
    T.answer = "accepted";
    await closeQueue();
    T.answer = "accepted";

    // The next edit is built on how it went, as the transport gave it back.
    T.adds = true;
    const idG = await Wink.task("With a file", { files: [new File([Uint8Array.of(255, 216, 255)], "capture.jpg", { type: "image/png" })] });
    await editTo(idG, "With a file, changed");
    await until(() => T.edits[T.edits.length - 1].m.id === idG);
    const eg = T.edits[T.edits.length - 1];
    ok(
      eg &&
        eg.m.id === idG &&
        eg.m.attachments[0].file &&
        eg.m.attachments[0].file.size === 19 &&
        eg.files.length === 0 &&
        eg.m.text === "With a file, changed",
      "an edit is built on what went (its file object), with no file",
    );
    T.adds = false;
    await closeQueue();

    // Withdrawn while its send is in flight: the withdrawal waits for it, and follows it.
    T.answer = "unreachable";
    T.reachable = false;
    const idH = await Wink.task("Discard me while it goes");
    T.reachable = true;
    T.answer = "accepted";
    // Hold the answer until cancellation is observed, even if opening the queue takes several seconds.
    const release = T.hold();
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      release();
    }, 15000);
    try {
      await openQueue();
      const going = () => T.log.lastIndexOf("send:" + idH) > T.log.lastIndexOf("sent:" + idH);
      await round(50);
      if (!(await until(going))) throw Error("the send never started");
      rowAction(idH, "cancel");
      await tick(100);
      if (timedOut) throw Error("the held send timed out before cancellation");
      ok(going() && !T.withdrawals.includes(idH), "cancelled while it goes: the withdrawal does not overtake the send");
    } finally {
      clearTimeout(timeout);
      release();
    }
    ok(
      await until(() => T.log.indexOf("withdraw:" + idH) > T.log.lastIndexOf("sent:" + idH) && !itemOf(idH)),
      "the withdrawal follows the send, and it is gone",
    );
    await closeQueue();

    // A send for an id is always the same instruction: changed after a send with no answer, the first one goes again,
    // and the change follows as an edit.
    T.answer = "unreachable";
    const idS = await Wink.task("First words");
    await editTo(idS, "Second words");
    await closeQueue();
    T.answer = "accepted";
    await round(300);
    await until(() => itemOf(idS).text === "Second words" && !itemOf(idS).unsent && !itemOf(idS).changed);
    const sS = T.sent.filter(x => x.m.id === idS);
    ok(
      sS.length >= 2 && sS.every(x => x.m.text === "First words"),
      "after no answer, send hands the first instruction again (" + sS.map(x => x.m.text) + ")",
    );
    ok(
      T.edits
        .filter(e => e.m.id === idS)
        .map(e => e.m.text)
        .join() === "Second words" && !itemOf(idS).changed,
      "and the change follows as one edit once answered",
    );

    // The two cases that need a new id: the clock off (bad_time, with by how much) and an id another sender took.
    // The overlay owns the ids: a new one, on the corrected clock, and again; receipts for it reach that row.
    const idTime = i =>
      Date.parse(
        i.slice(0, 4) +
          "-" +
          i.slice(4, 6) +
          "-" +
          i.slice(6, 8) +
          "T" +
          i.slice(9, 11) +
          ":" +
          i.slice(11, 13) +
          ":" +
          i.slice(13, 15) +
          "Z",
      );
    T.next = [{ newID: true, clockOffset: 900 }];
    T.ahead = 900000; // the other side's clock, from now on
    const idN = await Wink.task("Fix the clock");
    const sN = T.sent.filter(x => x.m.text === "Fix the clock").map(x => x.m.id);
    ok(
      sN.length === 2 && sN[0] !== sN[1] && sN[1] === idN && Math.abs(idTime(idN) - (Date.now() + 900000)) < 5000,
      "an id the clock made wrong is replaced, on the corrected clock, and sent again (" + sN + " / " + idN + ")",
    );
    T.receive({ receipts: [{ id: idN, state: "working", at: new Date().toISOString() }] });
    await openQueue();
    ok(
      await until(() => root.querySelector(`.row[data-id="${idN}"]`)?.classList.contains("working")),
      "the receipts for the new id reach that row",
    );
    await closeQueue();
    // One that waited, re-identified on the round: an id another sender took changes no clock.
    T.answer = "unreachable";
    T.reachable = false;
    const idWt = await Wink.task("Waited");
    T.answer = "accepted";
    T.reachable = true;
    T.next = [{ newID: true, clockOffset: null }];
    const waited = () => items().find(x => x.text === "Waited");
    await round(300);
    await until(() => waited().id !== idWt);
    await round(300);
    await until(() => !waited().unsent); // re-identified on one round, it goes under its new id on the next
    const rowWt = waited();
    ok(
      rowWt &&
        rowWt.id !== idWt &&
        !rowWt.unsent &&
        T.sent
          .filter(x => x.m.text === "Waited")
          .map(x => x.m.id)
          .slice(-1)[0] === rowWt.id &&
        Math.abs(idTime(rowWt.id) - (Date.now() + 900000)) < 5000,
      "a waiting one is re-identified on the round, its row with it (" +
        idWt +
        " " +
        JSON.stringify(rowWt) +
        " " +
        T.sent.filter(x => x.m.text === "Waited").map(x => x.m.id) +
        ")",
    );
    // A new id must never make a second task: a send answered gone (its id too old for the relay) fails, as
    // expired, and the round goes on with the next; one whose id is older than the relay takes fails before it goes.
    T.answer = "unreachable";
    T.reachable = false;
    const idOld2 = await Wink.task("Goes after it"); // the queue goes newest first
    const idOld1 = await Wink.task("Answered gone");
    const realNow = Date.now;
    Date.now = () => realNow() - (7 * 86400 + 600) * 1000 - 1800000; // made by a page away for more than the window
    const idOld3 = await Wink.task("Away too long");
    Date.now = realNow;
    T.answer = "accepted";
    T.reachable = true;
    T.byId = { [idOld1]: "gone" };
    const before3 = T.sent.filter(x => x.m.id === idOld3).length;
    await round(300);
    ok(
      await until(
        () =>
          itemOf(idOld1).error && !itemOf(idOld1).unsent && T.sent.filter(x => x.m.text === "Answered gone").every(x => x.m.id === idOld1),
      ),
      "a send answered gone fails, as expired, with no new id (" +
        JSON.stringify(itemOf(idOld1)) +
        " " +
        T.sent.filter(x => x.m.text === "Answered gone").map(x => x.m.id) +
        ")",
    );
    ok(
      await until(() => !itemOf(idOld2).unsent && !itemOf(idOld2).error && T.sent.some(x => x.m.id === idOld2)),
      "and the round goes on with the next (" + JSON.stringify(itemOf(idOld2)) + ")",
    );
    ok(
      await until(() => itemOf(idOld3).error && T.sent.filter(x => x.m.id === idOld3).length === before3),
      "one older than the relay takes fails before it goes",
    );
    T.byId = null;

    // An edit of one the other side holds no longer: it ends, failed; a withdrawal of one has nothing to take back.
    const idGone = await Wink.task("Expired there");
    T.next = ["gone"];
    await editTo(idGone, "Changed");
    await closeQueue();
    ok(
      await until(() => itemOf(idGone)?.error && !itemOf(idGone).changed),
      "an edit answered gone ends it, failed (" +
        JSON.stringify(itemOf(idGone)) +
        " " +
        T.edits.filter(e => e.m.id === idGone).length +
        ")",
    );
    const idGw = await Wink.task("Withdrawn, gone");
    T.next = ["gone"];
    await cancelIt(idGw);
    await closeQueue();
    ok(await until(() => !itemOf(idGw) && T.withdrawals.includes(idGw)), "a withdrawal answered gone has nothing left to take back");

    // Pairing: nothing goes while not paired.
    T.receive({ pairing: "unpaired" });
    const n = T.sent.length;
    const idP = await Wink.task("Waits for the pairing");
    ok(await until(() => T.sent.length === n && itemOf(idP).unsent && !itemOf(idP).handed), "unpaired: kept, not handed over");
    T.receive({ pairing: "paired" });
    await round(300);
    ok(await until(() => count(idP) === 1 && !itemOf(idP).unsent), "paired: it goes");

    // Accepted with when the other side lets it go: past it with no receipt, failed at the next round; with a receipt,
    // the computer's to end; an edit keeps the time.
    T.expiresAfter = 2500;
    const idQ = await Wink.task("Never collected");
    const idQr = await Wink.task("Collected");
    T.receive({ receipts: [{ id: idQr, state: "received", at: new Date().toISOString() }] });
    await editTo(idQ, "Never collected, changed");
    await closeQueue();
    ok(
      await until(() => itemOf(idQ).expires && !itemOf(idQ).error && T.edits.some(e => e.m.id === idQ)),
      "accepted with expires: kept with it, the edit keeping it (" +
        JSON.stringify(itemOf(idQ)) +
        " " +
        T.edits.filter(e => e.m.id === idQ).length +
        ")",
    );
    await tick(2600);
    await round(200);
    ok(
      await until(() => itemOf(idQ).error === true && !itemOf(idQr).error),
      "past expires with no receipt: failed at the next round; with one, not",
    );
    T.expiresAfter = 0;

    // What could not be stored is not said to be kept.
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("full");
    };
    const notKept = T.receive({
      entries: [{ id: "29991231T000001Z-bbbb", thread: id2, at: new Date().toISOString(), by: "Claude", kind: "note", text: "Noted" }],
    });
    Storage.prototype.setItem = set;
    ok(notKept === false, "receive says false when it could not store");
    ok(
      T.receive({
        entries: [{ id: "29991231T000001Z-bbbb", thread: id2, at: new Date().toISOString(), by: "Claude", kind: "note", text: "Noted" }],
      }) === true,
      "and true once it could",
    );

    // The light's facts, in its three colours.
    await openQueue();
    const since = new Date().toISOString();
    T.receive({
      host: {
        connected: true,
        since,
        attendance: { at: since, agent: "Claude", attended: false, reason: "Every agent is busy (8 of 8)." },
      },
    });
    await tick();
    ok(await until(() => $(".presence").classList.contains("unattended")), "host connected, not attended: amber");
    T.receive({ link: { reached: false, since } });
    await tick();
    ok(await until(() => $(".presence").classList.contains("offline")), "this device does not reach the other side: red");
    T.receive({ link: { reached: true, since } });
    T.receive({ host: { connected: false, since } });
    await tick();
    ok(await until(() => $(".presence").classList.contains("offline")), "host not connected: red (orange is the four colours')");
    T.receive({ host: { connected: true, since, attendance: { at: since, attended: true } } });
    await tick();
    ok(await until(() => $(".presence").classList.contains("attended")), "attended: green");
  } catch (e) {
    fails++;
    lines.push("FAIL threw: " + (e?.stack || e));
  }
  document.getElementById("out").textContent =
    lines.join("\n") + `\n${fails ? "FAILED" : "ALL PASSED"} (${checks() - fails}/${checks()} checks)`;
  document.title = "done";
})();
