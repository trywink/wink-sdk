// What Connections and the Inbox keep of the last state confirmed, one situation a page: its name is in the address.
(async () => {
  const output = document.getElementById("out"),
    results = [];
  let failed = false;
  const check = (ok, message) => {
    results.push((ok ? "PASS " : "FAIL ") + message);
    if (!ok) failed = true;
  };
  const wait = (ms = 150) => new Promise(resolve => setTimeout(resolve, ms));
  try {
    const ch = "11".repeat(16),
      device = "7f".repeat(16),
      other = "6e".repeat(16),
      DAY = 86400000,
      never = () => new Promise(() => {});
    const clock = Date.now.bind(Date);
    let ahead = 0;
    Date.now = () => clock() + ahead;
    let names = { channel: ch, account: { alias: "Team", revision: 1 }, devices: [{ id: device, alias: "My phone", revision: 1 }] };
    const limits = (days = 1) => ({ media: 37, mediaLimit: 135, messages: 12, limit: 200, resetAt: Date.now() + days * DAY });
    const silent = { aliases: never, usage: never, test: never };
    let answers = { aliases: () => structuredClone(names), usage: () => limits(), test: () => true },
      first = null,
      receive;
    const transport = {
      connect(fn) {
        receive = fn;
        if (first) fn(first);
      },
      async aliases() {
        return answers.aliases();
      },
      async saveDeviceAlias(id, alias, revision) {
        names = { ...names, devices: [{ id, alias, revision: revision + 1 }] };
        return structuredClone(names);
      },
      async usage() {
        return answers.usage();
      },
      async testConnection() {
        return answers.test();
      },
      async refresh() {
        return true;
      },
      async edit() {
        return "accepted";
      },
      async send() {
        return "accepted";
      },
    };
    const restoring = { pairing: "pending", restoringLink: true };
    const host = () => ({
      connected: true,
      since: Date.now() - 1000,
      attendance: { agent: "Codex", attended: true, at: new Date(Date.now()).toISOString() },
    });
    const linked = () => ({ pairing: "paired", deviceID: device, link: { reached: true, since: Date.now() }, host: host() });
    const kept = panel => {
      localStorage.setItem("wink-light", JSON.stringify({ [ch]: { light: "attended", deviceID: device, agent: "Codex" } }));
      localStorage.setItem(
        "wink-panel",
        JSON.stringify({
          [ch]: {
            deviceID: device,
            usage: limits(),
            aliases: names,
            checked: Date.now(),
            signed: new Date(Date.now()).toISOString(),
            ...panel,
          },
        }),
      );
    };
    const stored = () => JSON.parse(localStorage.getItem("wink-panel") || "{}")?.[ch];
    localStorage.clear();
    Wink.fonts = false;
    Wink.loadSealed = async () => ({ sealedTransport: () => transport });
    const start = async () => {
      await Wink.start({ channels: { demo: { channel: ch, relay: "https://demo.invalid" } } });
      await wait(300);
    };
    const root = () => document.getElementById("wink-root").shadowRoot,
      $ = sel => root().querySelector(sel);
    const drawn = sel => {
      const node = $(sel);
      return node && !node.closest("[hidden]") ? node.textContent.trim() : "";
    };
    const panel = () => ({
      cloud: drawn(".network small"),
      limits: drawn(".connections .usage"),
      name: drawn(".deviceAlias bdi"),
      device: drawn(".connections .device code"),
      signed: drawn(".signals small"),
      time: drawn(".connections time"),
    });
    const inbox = async () => {
      for (let i = 0; i < 8 && !$(".sheet").classList.contains("shown"); i++) {
        $('[data-option="queue"]').click();
        await wait(200);
      }
    };
    // The Inbox reads the last confirmed figures when it reopens.
    const reopened = async () => {
      $('[data-option="queue"]').click();
      await wait(200);
      check(!$(".sheet").classList.contains("shown"), "the Inbox closes");
      await inbox();
      await wait(250);
    };
    // What is read next is the first thing drawn.
    const open = async () => {
      await inbox();
      $(".presence").click();
      if (!$(".connections").open) throw Error("Connections did not open");
    };
    const close = async () => {
      $(".connections .dismiss").click();
      await wait();
    };
    const inUse = async () => {
      await start();
      receive(linked());
      await wait();
      await open();
      $(".probe").click();
      await wait(250);
    };
    const empty = p => !p.limits && !p.name && !p.device;

    const cases = {
      async rename() {
        await inUse();
        $(".deviceAlias").click();
        $(".nameEditor input").value = "Home";
        $(".saveAlias").click();
        await wait(250);
        check(stored()?.aliases.devices[0].alias === "Home", "the new name is kept");
        await close();
        answers = silent;
        await open();
        check(panel().name === "Home", "opened again, it has the new name: " + panel().name);
      },
      async twoTabs() {
        await inUse();
        await close();
        const all = JSON.parse(localStorage.getItem("wink-panel"));
        names = all[ch].aliases = { ...names, devices: [{ id: device, alias: "Other tab", revision: 2 }] };
        localStorage.setItem("wink-panel", JSON.stringify(all));
        window.dispatchEvent(new StorageEvent("storage", { key: "wink-panel" }));
        await reopened();
        check(
          stored().usage.resetAt > Date.now() + DAY - 5000 && stored().aliases.devices[0].alias === "Other tab",
          "keeping the limits does not undo another tab's name",
        );
        answers = silent;
        await open();
        check(panel().name === "Other tab", "and it is the one shown: " + panel().name);
      },
      async launchFails() {
        first = restoring;
        kept();
        answers = silent;
        await start();
        await open();
        await wait();
        const before = panel();
        receive({ link: { reached: false, trying: false } });
        await wait();
        const after = panel();
        check(before.cloud === "Connected" && after.cloud === "Offline", "a failed first attempt is said: " + after.cloud);
        check(
          !empty(before) && ["limits", "name", "device"].every(key => before[key] && before[key] === after[key]),
          "the limits, the name and the device stay: " + JSON.stringify(after),
        );
      },
      async revoked() {
        await inUse();
        await close();
        await wait(1300);
        check(drawn(".queueQuota") === "85%", "the Inbox shows what is left");
        receive({ pairing: "revoked" });
        await wait(250);
        check(!drawn(".queueQuota") && !stored(), "revoked, the Inbox forgets it, and so does the disk");
        await open();
        await wait();
        check(empty(panel()), "nothing of it in Connections");
        let late;
        await close();
        receive(linked());
        await wait();
        answers.usage = () => new Promise(done => (late = done));
        ahead += 31000;
        await open();
        $(".probe").click();
        await wait(250);
        receive({ pairing: "revoked" });
        late?.(limits());
        await wait(250);
        check(late && !stored() && empty(panel()), "nor an answer that comes later");
      },
      async otherDevice() {
        kept();
        first = restoring;
        answers = silent;
        await start();
        receive({ ...linked(), deviceID: other });
        await wait();
        await open();
        await wait();
        const p = panel();
        check(p.device === other && !p.limits && !p.name, "linked as another device, nothing of the first: " + JSON.stringify(p));
      },
      async newPairing() {
        kept();
        first = { pairing: "pending", restoringLink: false };
        await start();
        await open();
        await wait();
        check(empty(panel()), "waiting for a new pairing, nothing of the old one");
        localStorage.removeItem("wink-panel");
        receive({ deviceID: device });
        $(".probe").click();
        await wait(300);
        check(!stored(), "and nothing is kept until it is linked");
      },
      async pastReset() {
        kept({ usage: { ...limits(), resetAt: Date.now() + 1500 } });
        first = restoring;
        answers = silent;
        await start();
        await open();
        check(!!panel().limits, "before their reset");
        await wait(2700);
        check(!panel().limits, "past it, the limits are not shown");
        await close();
        await wait(1200);
        check(!drawn(".queueQuota"), "nor in the Inbox");
      },
      async anotherDay() {
        const then = Date.now() - 3 * DAY;
        kept({ checked: then, signed: new Date(then).toISOString(), usage: limits(4) });
        first = restoring;
        answers = silent;
        await start();
        await open();
        const p = panel();
        const { hourCycle } = new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).resolvedOptions();
        const checked = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hourCycle });
        check(p.time === checked.format(then), "a check of another day has its date and local time: " + p.time);
        check(p.signed === "3 days ago", "and so the signal: " + p.signed);
      },
      async inbox() {
        await start();
        receive({ ...linked(), usage: limits() });
        await wait();
        await inbox();
        await wait(1300);
        check(drawn(".queueQuota") === "85%" && stored()?.usage.media === 37, "what the Inbox hears of the limits is kept too");
        const look = sel => getComputedStyle($(sel)),
          text = look(".sheet h2").color;
        check(
          $(".host-pair .linkage").classList.contains("active") && look(".host-pair .linkage svg").visibility === "visible",
          "with everything connected, the arrow between the computer and its agent shows",
        );
        check(
          look(".cloud").backgroundColor === look(".host-pair").backgroundColor && look(".cloud").backgroundColor !== "rgba(0, 0, 0, 0)",
          "the cloud's chip is as the computer's: " + look(".cloud").backgroundColor,
        );
        // 71, 70 and 71 left of 335.
        for (const [messages, shown, amber] of [
          [134, "21%", false],
          [135, "20%", true],
          [134, "21%", false],
        ]) {
          receive({ usage: { ...limits(), media: 130, messages } });
          await reopened();
          check(
            drawn(".queueQuota") === shown && (look(".queueQuota").color !== text) === amber,
            shown + (amber ? " stands out: " : " is as the text: ") + drawn(".queueQuota") + " " + look(".queueQuota").color,
          );
        }
      },
      async storageFull() {
        const real = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (/^wink-(panel|light)$/.test(key)) throw new DOMException("full", "QuotaExceededError");
          return real.call(this, key, value);
        };
        await inUse();
        await close();
        answers = silent;
        await open();
        check(!!panel().limits && !!panel().name, "with no room to keep it, this page still has it");
      },
      async damaged() {
        kept({ usage: { media: "x" }, aliases: { devices: 5 }, checked: "never", signed: {} });
        first = restoring;
        answers = silent;
        await start();
        await open();
        const p = panel();
        check(!p.limits && !p.name && !p.time && !p.signed, "a damaged copy shows nothing: " + JSON.stringify(p));
      },
    };
    await cases[location.hash.slice(1)]();
  } catch (e) {
    check(false, e.stack || String(e));
  }
  output.textContent = results.join("\n") + "\n" + (failed ? "FAILED" : "ALL PASSED") + " (" + results.length + " checks)";
  document.title = "done";
})();
