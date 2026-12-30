// Exercise the normal sealed channel mounting path with a private, in-memory transport.
(async () => {
  const output = document.getElementById("out"),
    results = [];
  let failed = false;
  function check(condition, message) {
    results.push((condition ? "PASS " : "FAIL ") + message);
    if (!condition) failed = true;
  }
  const wait = (ms = 120) => new Promise(resolve => setTimeout(resolve, ms));
  try {
    const cloud = "https://cloud.example",
      key = "wink-cloud-channel:" + cloud;
    const a = "ab".repeat(16),
      b = "cd".repeat(16);
    let id = a,
      receive,
      approved = false,
      forgotten = [];
    const originOnly = {
      connect(fn) {
        fn({ pairing: "unpaired" });
      },
      async refresh() {
        return false;
      },
      async testConnection() {
        return true;
      },
      async exchangeCode(code, confirm) {
        if (code !== "012345" || !approved) throw Error();
        await confirm("12 34 56 78");
        return id;
      },
    };
    Wink.fonts = false;
    Wink.loadSealed = async () => ({
      unlinkedTransport(origin) {
        check(origin === cloud, "bootstrap uses configured origin");
        return originOnly;
      },
      referenceChannel: ref => ref,
      sealedTransport(entry) {
        check(entry.channel === id && entry.relay === cloud, "approved channel uses same cloud");
        return {
          send: async () => "unreachable",
          forget: async () => {
            forgotten.push(entry.channel);
          },
          ...originOnly,
          connect(fn) {
            receive = fn;
            fn({ pairing: "unpaired" });
          },
          async pair(ref) {
            check(ref === id, "approved reference enters enrolment");
            receive({ pairing: "pending" });
            return true;
          },
        };
      },
    });
    await Wink.start({ cloud });
    await wait();
    const $ = sel => document.getElementById("wink-root").shadowRoot.querySelector(sel);
    const opt = name => $('[data-option="' + name + '"]');
    check(!(await Wink.task("unbound")), "cannot send without a channel");
    opt("mark").click();
    await wait();
    $(".pairAction").click();
    async function enter() {
      const field = $(".digits input");
      field.value = "012345";
      field.dispatchEvent(new Event("input"));
      await wait(1200);
      $(".agree")?.click();
      await wait();
    }
    await enter();
    check(!localStorage.getItem(key), "rejected code leaves no binding");
    approved = true;
    await enter();
    check(localStorage.getItem(key) === a && !$(".enrol").open, "pending enrolment survives reload");
    function enrolled() {
      receive({ pairing: "paired", deviceID: "7f".repeat(16), link: { reached: true }, host: { connected: true } });
    }
    enrolled();
    await wait();
    check($(".connections").textContent.includes(a.slice(0, 8)), "approved channel displayed");
    $(".dismiss").click();
    await wait();
    opt("mark").click();
    await wait();
    opt("chat").click();
    await wait();
    $("textarea").value = "only A";
    $("textarea").dispatchEvent(new Event("input"));
    const files = () =>
      new Promise(done => {
        const open = indexedDB.open("wink", 1);
        open.onsuccess = () => {
          const all = open.result.transaction("files").objectStore("files").getAllKeys();
          all.onsuccess = () => {
            open.result.close();
            done(all.result);
          };
        };
      });
    const kept = () =>
      Object.entries(localStorage)
        .filter(([name]) => name !== key)
        .map(entry => entry.join(" "))
        .join("\n");
    const task = async words => {
      const task = await Wink.task(words, { files: [["note.txt", new Blob(["note"])]] });
      receive({
        receipts: [{ id: task, state: "working", at: new Date().toISOString() }],
        entries: [{ id: task.replace(/.{4}$/, "ffff"), thread: task, at: new Date().toISOString(), kind: "note", text: words + " noted" }],
      });
      return task;
    };
    const unsent = await Wink.task("unsent to A"),
      first = await task("sent to A");
    await wait(500);
    check(kept().includes("sent to A noted") && (await files()).includes(unsent), "A has its tasks, their files and its conversations");
    receive({ pairing: "revoked" });
    await wait();
    $(".compose .connection-help").click();
    await wait();
    const warns = () => !$(".replaces").hidden && $(".replaces").getBoundingClientRect().height > 0;
    // Another project of this address goes to A too: what is A's is not only this one's.
    localStorage.setItem(key + "#other", a);
    const other = indexedDB.open("wink", 1);
    await new Promise(done => {
      other.onsuccess = () => {
        const t = other.result.transaction("files", "readwrite");
        t.objectStore("files").put(a, key + "#other");
        t.oncomplete = () => {
          other.result.close();
          done();
        };
      };
    });
    $(".pairAction").click();
    await wait();
    check(!warns(), "nothing is said when nothing will be deleted");
    id = b;
    await enter();
    enrolled();
    await wait(300);
    check(localStorage.getItem(key) === b && !$("textarea").value, "relink isolates the previous draft");
    check(
      !forgotten.length && kept().includes("unsent to A") && (await files()).includes(unsent),
      "and keeps it for the project that still goes there",
    );
    $(".dismiss").click();
    await wait();
    const second = await task("sent to B"),
      late = await Wink.task("unsent to B");
    await wait(500);
    receive({ pairing: "revoked" });
    await wait();
    opt("mark").click();
    await wait();
    if (!$(".connections").open) {
      opt("mark").click();
      await wait();
    }
    $(".pairAction").click();
    await wait();
    check(
      warns() &&
        $(".replaces").textContent.includes("what you have not sent") &&
        $(".digits input").getAttribute("aria-describedby").includes("pairReplaces"),
      "before the code, it says that what was not sent will be deleted",
    );
    id = "ef".repeat(16);
    await enter();
    enrolled();
    await wait(300);
    // A row taken out leaves its id for a minute, for the other tabs, and nothing of what it said.
    const left = kept()
        .split("\n")
        .filter(x => !/^wink-sent:\S+ \{"at":\d+\}$/.test(x))
        .join("\n"),
      names = await files();
    check(localStorage.getItem(key) === id && forgotten.join() === b, "the transport forgets the channel replaced, and only that one");
    check(
      ![b, second, late, "to B"].some(x => left.includes(x)) && !names.some(x => [second, late].includes(x) || String(x).includes(b)),
      "nothing of the channel replaced stays in this browser",
    );
    check(left.includes("unsent to A") && left.includes(first) && names.includes(unsent), "and nothing of another channel goes with it");
  } catch (e) {
    check(false, e.stack || String(e));
  }
  output.textContent = results.join("\n") + "\n" + (failed ? "FAILED" : "ALL PASSED") + " (" + results.length + " checks)";
  document.title = "done";
})();
