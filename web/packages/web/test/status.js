// Exercise the normal sealed channel mounting path with a private, in-memory transport.
(async () => {
  const output = document.getElementById("out"),
    results = [];
  let failed = false;
  function check(condition, message) {
    results.push((condition ? "PASS " : "FAIL ") + message);
    if (!condition) failed = true;
    output.textContent = results.join("\n");
  }
  const wait = (ms = 120) => settle(ms);
  const refresh = async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    await wait();
  };
  // The text is English, but the clock follows the device.
  const { hourCycle } = new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).resolvedOptions();
  const time = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hourCycle }).format;
  try {
    localStorage.clear();
    let answer = "accepted",
      receive,
      linkStatus,
      linkSignal,
      confirmed = 0,
      finishPair;
    const sends = [],
      edits = [],
      posted = [],
      codes = [];
    let offset = 0,
      reachable = true,
      probes = 0,
      oldProbe,
      deferredUsage;
    const names = {
      channel: "ab".repeat(16),
      account: { alias: "<Team>", revision: 1 },
      devices: [{ id: "7f".repeat(16), alias: "My phone", revision: 1 }],
    };
    let conflict = false,
      writes = 0;
    const now = Date.now.bind(Date);
    let elapsed = 0;
    Date.now = () => now() + elapsed;
    Wink.fonts = false;
    Wink.loadSealed = async () => ({
      sealedTransport: () => ({
        connect(callback) {
          receive = callback;
        },
        async aliases() {
          return structuredClone(names);
        },
        async saveDeviceAlias(device, alias, revision) {
          writes++;
          check(
            device === names.devices[0].id && revision === names.devices[0].revision,
            "only edit the paired device via its last revision",
          );
          if (conflict) {
            names.devices[0].alias = "Other edit";
            names.devices[0].revision++;
            throw Object.assign(Error(), { status: 409 });
          }
          names.devices[0] = { id: device, alias, revision: revision + 1 };
          return structuredClone(names);
        },
        async usage() {
          return deferredUsage || { media: 37, mediaLimit: 135, messages: 12, limit: 200, resetAt: Date.now() + 86400000 };
        },
        async exchangeCode(code, confirm, signal) {
          codes.push(code);
          if (linkStatus) throw Object.assign(Error(), linkStatus);
          linkSignal = signal;
          await Promise.race([confirm("12 34 56 78"), new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason)))]);
          confirmed++;
          return "approved";
        },
        pair() {
          return new Promise(resolve => {
            finishPair = resolve;
          });
        },
        async testConnection() {
          if (++probes === 1) return new Promise(resolve => (oldProbe = resolve));
          if (!reachable) throw Error();
          return true;
        },
        async refresh() {
          return true;
        },
        async edit(manifest) {
          edits.push(manifest.text);
          return answer;
        },
        async send(manifest, files) {
          // Read during transport, before the SDK acknowledges or rewrites the row.
          const payloads = [];
          for (const [, file] of files) payloads.push(new Uint8Array(await file.arrayBuffer()));
          posted.push({ manifest, files, payloads });
          sends.push(manifest.id);
          if (manifest.text === "Receipt first") receive({ receipts: [{ ...receipt("working"), id: manifest.id }] });
          if (offset) {
            const clockOffset = offset;
            offset = 0;
            return { newID: true, clockOffset };
          }
          return answer;
        },
      }),
    });
    await Wink.start({ channels: { demo: { relay: "https://relay.example", channel: "ab".repeat(16) } } });
    await wait();
    const root = document.getElementById("wink-root").shadowRoot;
    const $ = sel => root.querySelector(sel),
      opt = id => $('[data-option="' + id + '"]');
    const sheet = $(".connections"),
      mark = opt("mark");
    receive({ pairing: "pending", restoringLink: true });
    check(!mark.querySelector(".needs-link"), "restoring a linked device leaves local tools accessible");
    receive({ pairing: "unpaired" });
    check(
      mark.querySelector(".badge.needs-link")?.textContent === "!" && mark.getAttribute("aria-haspopup") === "dialog",
      "unpaired mark displays a connection alert",
    );
    check(mark.getAttribute("aria-description").includes("Not paired"), "the alert is described on the folded mark");
    mark.click();
    check(
      sheet.open && !$(".pairAction").disabled && !$(".enrol").open && !posted.length,
      "tapping the unpaired mark opens connections without sending",
    );
    check(
      !$(".connections details") &&
        $(".connections .device").hidden &&
        $(".connections .checks .probe") &&
        $(".checks .echo button") &&
        $(".checks .signals") &&
        $(".connections .linkRows"),
      "group diagnostics, link and tests separately",
    );
    await wait();
    check(
      probes === 0 && !$(".probe").disabled && !$(".pairAction").disabled && $(".network").firstElementChild === $(".pairAction"),
      "opening Connections makes no probe",
    );
    $(".probe").click();
    await wait();
    const inset = getComputedStyle(sheet);
    check(
      inset.paddingLeft === inset.paddingRight &&
        inset.paddingRight === inset.paddingBottom &&
        getComputedStyle($(".checks")).marginBottom === "0px",
      "last check has equal side and bottom insets",
    );
    check(
      $(".pairAction").textContent.includes("Wink Cloud") &&
        !$(".pairAction .spin") &&
        $(".network small").textContent === "Not paired" &&
        $(".accountTitle").textContent === "Account" &&
        $(".linkRows .copyID") &&
        !$(".pairSubmit"),
      "single actionable cloud row, account details and automatic code submission",
    );
    check(
      [...$(".network").querySelectorAll("small")].slice(1).every(node => node.textContent === "Unknown"),
      "unverified computer and agent have unknown status",
    );
    $(".pairAction").click();
    check(
      [$(".dismiss"), $(".pairClose")].every(button => button.offsetWidth === 36 && button.offsetHeight === 36),
      "cloud and pairing share the compact close button",
    );
    check($(".enrol").open && $("#pairHint").textContent.includes("Add device"), "pairing help in popover");
    const digits = $(".digits input");
    const stage = digits.closest(".stage"),
      wasDark = stage.classList.contains("dark");
    digits.blur();
    for (const dark of [true, false]) {
      stage.classList.toggle("dark", dark);
      const cells = [...$(".digits").querySelectorAll("span")];
      const panel = getComputedStyle($(".enrol")).backgroundColor;
      check(
        cells.length === 6 &&
          cells.every(cell => {
            const css = getComputedStyle(cell);
            return (
              cell.getBoundingClientRect().width > 0 &&
              css.backgroundColor !== panel &&
              css.borderStyle === "solid" &&
              css.borderColor !== "rgba(0, 0, 0, 0)" &&
              css.borderColor !== css.backgroundColor
            );
          }),
        "empty code cells stay visible without focus in " + (dark ? "dark" : "light") + " mode",
      );
    }
    stage.classList.toggle("dark", wasDark);
    digits.focus();
    for (const invalid of ["1234567", "123456" + " ".repeat(59), "１２３４５６" + " ".repeat(47), "12z345"]) {
      digits.value = invalid;
      digits.dispatchEvent(new Event("input"));
      check(!digits.value && $(".pairResult").textContent.includes("six digits"), "reject malformed or oversized paste");
    }
    // The pause before a code goes, ten times shorter while codes are tried here.
    const later = window.setTimeout;
    let pauses = 0;
    window.setTimeout = (fn, ms, ...rest) => {
      if (ms === 1000) {
        pauses++;
        ms = 100;
      }
      return later(fn, ms, ...rest);
    };
    // The number to compare is no code: not whole, not cut, not in pairs, and not typed either.
    for (const number of ["12 34 56 78", "12345678", "12 34 56", "12 34"]) {
      digits.value = number;
      digits.dispatchEvent(new Event("input"));
      check(!digits.value && $(".pairResult").textContent.includes("six digits"), "the number is not taken as a code: " + number);
    }
    for (const digit of "12345678") {
      digits.value += digit;
      digits.dispatchEvent(new Event("input"));
      await wait(20);
    }
    check(!digits.value && $(".pairResult").textContent.includes("six digits"), "typed whole, it says why and no digit is left over");
    await wait(300);
    check(pauses === 1, "a code waits a second before it goes" + (pauses === 1 ? "" : ": " + pauses));
    check(!codes.length, "typed whole, its first six digits are not sent");
    digits.value = "123456";
    digits.dispatchEvent(new Event("input"));
    await wait(30);
    digits.value = "12345";
    digits.dispatchEvent(new Event("input"));
    await wait(300);
    check(!codes.length && digits.value === "12345", "a code corrected in time is not sent");
    digits.value = "";
    digits.dispatchEvent(new Event("input"));
    digits.value = "٠١٢-３４";
    digits.dispatchEvent(new Event("input"));
    check(digits.value === "01234" && !$(".pairResult").textContent && !codes.length, "normalize partial digits without submission");
    check(
      getComputedStyle($(".digits"), "::before").content.includes("•") && !$("#pairHint").textContent.includes("button"),
      "bullet and code instructions",
    );
    $(".pairClose").click();
    check(!$(".enrol").open && !digits.value && sheet.open, "cancel only pairing and clear digits");
    $(".pairAction").click();
    async function enterCode(status) {
      digits.value = status === 400 ? "٠١٢-３４５" : "012 • 345";
      if (status !== 404) digits.dispatchEvent(new Event("input"));
      digits.dispatchEvent(new Event("change"));
      digits.dispatchEvent(new Event("input"));
      await wait(300);
    }
    for (const [status, code, message] of [
      [400, "malformed", "six-digit"],
      [404, "unknown", "six-digit"],
      [403, "denied", "not approved"],
      [410, "expired", "expired"],
      [503, "unavailable", "not available"],
      [429, "rate", "not available"],
      [409, "unknown_state", "refused"],
      [undefined, "malformed", "refused"],
      [undefined, "network", "connection"],
      [400, "outdated", "Update"],
      [409, "claimed", "already used"],
      [409, "other_address", "addresses"],
      [410, "cancelled", "Cancelled"],
      [undefined, "bad_commitment", "verified"],
    ]) {
      linkStatus = { linkStatus: status, code };
      const before = codes.length;
      await enterCode(status);
      check(!digits.value && !$(".digits").textContent.trim(), "clear code while waiting " + code);
      check(codes.length === before + 1 && codes.at(-1) === "012345", "one normalized submission per code " + code);
      check($(".pairResult").textContent.includes(message), "pairing feedback " + code);
    }
    linkStatus = null;
    for (const leave of [
      () => $(".refuse").click(),
      () => $(".pairClose").click(),
      () => {
        $(".agree").click();
        $(".refuse").click();
      },
    ]) {
      await enterCode();
      check(
        $(".match b")?.textContent === "12 34 56 78" && $(".digits").hidden && $("#pairHint").hidden && !linkSignal.aborted,
        "the number replaces the code",
      );
      const before = confirmed;
      leave();
      await wait();
      check(
        linkSignal.aborted &&
          $(".enrol").open &&
          !$(".match") &&
          !$(".digits").hidden &&
          $(".pairResult").textContent.includes("other device too"),
        "cancelled with the number in sight: the other device is spoken of",
      );
      check(confirmed - before <= 1 && !finishPair, "and nothing is paired");
    }
    // Three minutes, half a second here: the page does not wait for the relay to say so.
    const paused = window.setTimeout;
    window.setTimeout = (fn, ms, ...rest) => paused(fn, ms === 180000 ? 500 : ms, ...rest);
    await enterCode();
    check($(".match b") && !linkSignal.aborted, "the number is in sight");
    await wait(600);
    check(
      linkSignal.aborted && !$(".match") && !$(".digits").hidden && $(".pairResult").textContent.includes("expired"),
      "nobody confirmed in three minutes: the code expired",
    );
    window.setTimeout = paused;
    await enterCode();
    check(
      root.activeElement === $(".match") &&
        [...$(".enrol .answers").children].map(b => b.textContent).join() === "Cancel,They match" &&
        [...$(".enrol .answers").children].every(b => b.offsetHeight >= 44),
      "two answers, and Return gives neither",
    );
    // In a narrow window with the largest letters the number is as wide as the sheet, and whole.
    {
      const before = [innerWidth, innerHeight];
      const ask = async (title, answer) => {
        document.title = title;
        for (let i = 0; i < 200 && document.title !== answer; i++) await wait(50);
      };
      const letters = async size => {
        await ask("letters " + size, "chosen");
        document.dispatchEvent(new Event("visibilitychange"));
      };
      await letters(24);
      for (const width of [320, 240]) {
        await ask("resize " + width + " 700", "resized");
        await wait();
        const words = document.createRange(),
          box = $(".enrol").getBoundingClientRect();
        words.selectNodeContents($(".match b"));
        const { left, right } = words.getBoundingClientRect();
        check(
          innerWidth === width && left >= box.left + 20 && right <= box.right - 20 && right - left > box.width / 2,
          width + " wide: the number is whole",
        );
      }
      await letters(16);
      await ask("resize " + before.join(" "), "resized");
      await wait();
    }
    const press = $(".agree").getBoundingClientRect();
    $(".agree").click();
    const again = root.elementFromPoint(press.x + press.width / 2, press.y + press.height / 2);
    check(
      again !== $(".refuse") && !$(".refuse").contains(again) && root.activeElement !== $(".refuse"),
      "a second press where they were confirmed does not cancel",
    );
    check(
      $(".match b").textContent === "12 34 56 78" &&
        $(".approval .spin") &&
        $(".approval").textContent.includes("other device") &&
        $(".agree").disabled &&
        $(".refuse"),
      "after confirming, the number stays until it is linked",
    );
    await wait();
    $(".pairClose").click();
    $(".enrol").dispatchEvent(new Event("cancel", { cancelable: true }));
    check($(".pairClose").disabled && $(".enrol").open, "cannot dismiss while saving approved pairing");
    check(
      $(".match b").textContent === "12 34 56 78" && !$(".enrol .answers") && $(".approval").textContent.includes("Sending"),
      "and while it is saved",
    );
    window.setTimeout = later;
    finishPair(true);
    await wait();
    check(!$(".enrol").open && sheet.open, "approved pairing closes the popover");
    check(probes === 2, "pairing launches a fresh cloud check");
    oldProbe(false);
    await wait();
    check($(".network small").textContent === "Not paired", "late pre-pairing results are ignored");
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.hidden;
    await refresh();
    await refresh();
    check(probes === 2, "returning to the foreground stays local");
    receive({ pairing: "pending" });
    check(!$(".pendingHelp").hidden && $(".network small").textContent === "Pending", "explain pending approval");
    receive({ pairing: "unpaired" });
    $(".probe").click();
    const cloud = () => $(".network small").textContent;
    check(
      !$(".network .spin") && cloud() === "Not paired" && $(".probe").disabled && !$(".connections output").textContent,
      "a check on its way leaves the cloud row as it was",
    );
    await wait();
    check(
      !$(".network .spin") && !$(".probe").disabled && $(".network").children.length === 3,
      "one cloud row, computer and agent after the probe",
    );
    check(
      getComputedStyle($(".pairAction small"), "::before").content.includes("⛓") && !$(".pairAction i").getClientRects().length,
      "unpaired cloud shows the broken chain instead of a status dot",
    );
    check(
      cloud() === "Not paired" && !$(".connections output").textContent && !posted.length,
      "a reachable server is not a paired connection",
    );
    check($(".connections time").textContent, "successful connection has a time in the header");
    reachable = false;
    $(".probe").click();
    await wait();
    check(
      cloud() === "Offline" && !$(".network .spin") && !$(".checks output").textContent,
      "failure clears spinner without duplicate output",
    );
    reachable = true;
    $(".dismiss").click();
    await wait();
    check(!sheet.open && !$(".connections input").value, "dismiss clears the invitation");
    let feedback = 0;
    Object.defineProperty(navigator, "vibrate", {
      configurable: true,
      value: () => {
        feedback++;
        return true;
      },
    });
    mark.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", isPrimary: true, bubbles: true, pointerId: 71 }));
    await wait(550);
    mark.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 71 }));
    mark.click();
    check(!$(".network .spin"), "a new panel waits for an explicit check");
    check(sheet.open && !$(".dock.open"), "long press does not also open the bar");
    check(feedback === 1, "long press gives one haptic response");
    delete navigator.vibrate;
    check(
      [".checks", ".linkGroup"].every(sel => $(sel).clientWidth === $(".network").clientWidth) && sheet.scrollWidth <= sheet.clientWidth,
      "connection groups use full width without horizontal overflow",
    );
    const trialID = "7f".repeat(16);
    receive({ pairing: "paired", deviceID: trialID });
    $(".probe").click();
    check(!mark.querySelector(".needs-link") && !mark.hasAttribute("aria-haspopup"), "paired mark restores its normal badge");
    check(!$(".device").hidden && $(".device code").textContent === trialID, "show full paired device ID");
    const copied = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async value => copied.push(value) } });
    check(
      $(".linkRows .status-row span").textContent === "Project" && $(".linkRows .copyID").getAttribute("aria-label") === "Copy project ID",
      "Connections identifies the project and its copy action",
    );
    $(".linkRows .copyID").click();
    $(".device .copyID").click();
    check(
      copied.join(",") === "ab".repeat(16) + "," + trialID && $(".linkRows small").textContent === "abababab",
      "copy full identifiers despite the short project label",
    );
    delete navigator.clipboard;
    await wait();
    check(
      !$(".usageBlock").hidden &&
        $(".usage").textContent.includes("98 of 135 remaining") &&
        $(".usage").textContent.includes("188 of 200 remaining") &&
        !$(".usage").textContent.includes("MB"),
      "show weekly balance without byte limits",
    );
    check(
      sheet.querySelector("section") === $(".usage") &&
        $(".usageTitle").textContent === "Plan Limits" &&
        $(".usageHeading a").href === "https://trywink.dev/" &&
        $(".usageHeading a").textContent === "Upgrade",
      "Plan Limits is the first card and still links to plans",
    );
    check(
      $(".usage > small").title.includes(String(new Date(Date.now() + 86400000).getFullYear())) &&
        $(".usageNote").textContent.includes("all projects") &&
        sheet.scrollWidth <= sheet.clientWidth,
      "the short renewal retains the full date and the shared scope fits the sheet",
    );
    check(
      !$(".names").hidden &&
        $(".accountAlias bdi").textContent === "<Team>" &&
        !$(".accountAlias bdi").children.length &&
        $(".deviceAlias bdi").textContent === "My phone",
      "render display names as plain text",
    );
    {
      // As on the iPhone: the channel, the names and then the device, a pencil after the alias, and the title in the middle.
      const at = sel => $(sel).getBoundingClientRect(),
        rows = [".linkRows", ".accountAlias", ".deviceAlias", ".device"].map(at);
      check(
        rows.every((box, i) => box.height && (!i || box.top >= rows[i - 1].bottom - 1)),
        "the account says the project first, then the names and the device",
      );
      const name = at(".deviceAlias bdi"),
        pencil = at(".deviceAlias svg");
      check(
        pencil.width && pencil.left >= name.right && Math.abs(pencil.top + pencil.bottom - name.top - name.bottom) < 4,
        "a pencil after the alias says that it can be changed",
      );
      const words = document.createRange();
      check(/^SDK \d+\.\d+\.\d+$/.test($(".connections .sdkVersion").textContent), "Connections shows the SDK version");
      words.selectNodeContents($(".connections header strong"));
      const title = words.getBoundingClientRect(),
        whole = sheet.getBoundingClientRect();
      check(
        Math.abs(title.left + title.right - whole.left - whole.right) < 3,
        "the title is in the middle: " + [title.left - whole.left, whole.right - title.right].map(Math.round).join(" and "),
      );
    }
    $(".deviceAlias").click();
    $(".nameEditor input").value = "x".repeat(49);
    $(".saveAlias").click();
    await wait();
    check(!writes && !$(".nameError").hidden, "reject oversized device names before saving");
    $(".nameEditor input").value = "  Teléfono 📱  ";
    $(".saveAlias").click();
    await wait();
    check(
      writes === 1 &&
        $(".deviceAlias bdi").textContent === "Teléfono 📱" &&
        $(".device code").textContent === trialID &&
        $(".nameEditor").hidden,
      "saving changes only the alias and preserves the ID",
    );
    conflict = true;
    $(".deviceAlias").click();
    $(".saveAlias").click();
    await wait();
    check(
      !$(".nameError").hidden && $(".deviceAlias bdi").textContent === "Other edit",
      "conflicting edit refreshes the alias without overwriting",
    );
    conflict = false;
    $(".deviceAlias").click();
    $(".nameEditor input").value = "";
    $(".saveAlias").click();
    await wait();
    check($(".deviceAlias bdi").textContent === "Add alias", "empty device name clears the alias");
    const bars = $(".usage").querySelectorAll("progress");
    check(
      bars.length === 2 &&
        bars[0].value === 98 &&
        bars[0].max === 135 &&
        bars[1].value === 188 &&
        bars[1].max === 200 &&
        $(".usage").textContent.includes("Resets "),
      "both progress bars measure remaining counts and show the reset time",
    );
    const lastCheck = $(".connections time").textContent;
    receive({ blockedUntil: Date.now() + 60000, usage: { resetAt: Date.now() - 1 } });
    check(
      lastCheck &&
        $(".connections time").textContent === lastCheck &&
        !$(".blocked").hidden &&
        $(".blocked").textContent.startsWith("Blocked until ") &&
        !$(".staleBalance").hidden &&
        $(".staleBalance").textContent === "Balance not updated" &&
        $(".usageBlock").hidden,
      "block, expired balance and last connection remain separate",
    );
    receive({ blockedUntil: Date.now() - 1 });
    check($(".blocked").hidden && !$(".staleBalance").hidden, "the expired block leaves the balance warning");
    receive({ pairing: "revoked" });
    check($(".usageBlock").hidden, "hide usage when revoked");
    check($(".blocked").hidden && $(".staleBalance").hidden && !$(".connections time").textContent, "clear notices on revocation");
    check(!$(".pairAction").disabled, "the cloud row offers pairing again after revocation");
    check($(".device").hidden && !$(".device code").textContent, "hide revoked ID");
    check(
      $(".names").hidden && !$(".accountAlias bdi").textContent && !$(".deviceAlias bdi").textContent,
      "forget the display names after unpairing",
    );
    let resolveOld;
    deferredUsage = new Promise(resolve => {
      resolveOld = resolve;
    });
    receive({ pairing: "paired", deviceID: trialID });
    $(".probe").click();
    await wait();
    check(
      $(".usageBlock").hidden && $(".device .copyID").title === "Copy device ID",
      "a new pairing does not reuse the previous usage or copy feedback",
    );
    receive({ pairing: "revoked" });
    deferredUsage = null;
    receive({ pairing: "paired", deviceID: trialID });
    $(".probe").click();
    await wait();
    resolveOld({ media: 92, mediaLimit: 135, messages: 1, limit: 200, resetAt: Date.now() + 60000 });
    await wait();
    check(
      !$(".usageBlock").hidden && $(".usage").textContent.includes("98 of 135 remaining"),
      "an old usage request cannot replace a fresh balance after re-pairing",
    );
    $(".dismiss").click();
    await wait();
    const row = id => $('.row[data-id="' + id + '"]');
    const light = value => $(".presence").classList.contains(value);
    const chain = () =>
      Array.from($(".presence").querySelectorAll(":scope > svg, :scope > .cloud, :scope > .linkage, .host-pair > *"), el =>
        Number(el.classList.contains("active")),
      ).join("");
    const why = () => $(".why").textContent;
    // The same words as QueueConnectionTests: what is read on the web is what is read on the iPhone.
    const said = () => $(".presence").getAttribute("aria-label");
    const spoken = (relay, computer, agent) => `This device ↔ Wink Cloud, ${relay}. Computer, ${computer}. Agent, ${agent}.`;
    for (let i = 0; i < 6 && !$(".sheet.shown"); i++) {
      opt("queue").click();
      await wait();
    }
    await wait();
    check(
      $(".cloud .queueQuota").textContent === "85%" && said().endsWith(". Weekly quota remaining: 85%"),
      "the cloud carries the weighted remaining allowance, and its button says it",
    );
    // The number beside the cloud, in its chip, and the whole row inside the header at any width.
    const sheetWidth = $(".sheet").style.width;
    for (let width = 288; width <= 440; width += 4)
      for (const value of ["85%", "100%"]) {
        $(".sheet").style.width = width + "px";
        $(".queueQuota").textContent = value;
        const at = sel => $(sel).getBoundingClientRect(),
          k = at(".sheet").width / width;
        const icon = at(".presence > svg"),
          cloud = at(".cloud svg"),
          number = at(".queueQuota"),
          chip = at(".cloud"),
          pair = at(".host-pair"),
          x = at(".sheet .x");
        check(
          Math.abs(cloud.width - icon.width) < 1 &&
            number.left > cloud.right &&
            number.right < chip.right &&
            Math.abs(chip.height - pair.height) < 1.5 &&
            chip.right < pair.left &&
            pair.right < x.left &&
            x.right <= at(".sheet").right - 19 * k &&
            $(".sheet h2").scrollWidth <= $(".sheet h2").clientWidth,
          "the cloud's chip fits at " +
            width +
            " with " +
            value +
            ": " +
            [cloud.width, icon.width, chip.width, chip.height, pair.height, $(".sheet h2").scrollWidth - $(".sheet h2").clientWidth]
              .map(n => Math.round(n * 10) / 10)
              .join(" "),
        );
      }
    // It shrinks only when it has to: on a phone of 360 and one of 430.
    const styleAt = (width, sel) => {
      $(".sheet").style.width = width + "px";
      return getComputedStyle($(sel));
    };
    check(
      styleAt(328, ".sheet h2").fontSize === "17px" && styleAt(328, ".host-pair .linkage").display !== "none",
      "at 360 the title keeps its size and the arrow shows",
    );
    check(styleAt(398, ".sheet .head .hic").display !== "none" && styleAt(398, ".sheet h2").fontSize === "20px", "at 430 the icon shows");
    $(".sheet").style.width = sheetWidth;
    receive({ pairing: "unpaired" });
    check(getComputedStyle($(".cloud")).backgroundColor === "rgba(0, 0, 0, 0)", "with no figure there is no chip");
    check(
      !$(".queueQuota").textContent && said() === spoken("Offline", "Unknown", "Unknown"),
      "unpairing clears the remaining percentage: " + said(),
    );
    const path = $(".presence");
    check(
      path.matches("button.needs-link") && why() === "Not paired" && chain() === "0000000",
      "unpaired inbox offers linking instead of reporting a relay outage",
    );
    check(
      getComputedStyle(path.firstElementChild).color !== getComputedStyle(path.querySelector(".linkage")).color &&
        Number(getComputedStyle(path.querySelector(".host-pair .linkage")).opacity) < 1,
      "offline nodes and broken links use distinct colors and a subdued internal arrow",
    );
    path.click();
    await wait();
    check(sheet.open && !$(".pairAction").disabled && !$(".enrol").open, "tap inbox connection path to pair");
    $(".dismiss").click();
    await wait();
    check($(".sheet.shown"), "closing connections preserves the inbox");
    {
      // Nothing is known yet: nothing is red, neither what is drawn nor what is between.
      receive({ pairing: "paired", link: { reached: false, trying: true } });
      const grey = getComputedStyle($(".why")).color,
        drawn = Array.from(path.querySelectorAll("svg, .linkage"), el => getComputedStyle(el).color);
      check(
        light("checking") && chain() === "0000000" && drawn.length > 7 && drawn.every(color => color === grey),
        "while it is checked nothing is red: " + [...new Set(drawn)].join(" "),
      );
      check(said() === spoken("Unknown", "Unknown", "Unknown"), "and nothing is said to be off: " + said());
      const inside = Array.from(path.querySelectorAll("rect"), el =>
        [getComputedStyle(el).fill, getComputedStyle(el).fillOpacity].join(" "),
      );
      check(
        inside.length === 2 && inside.every(fill => fill === grey + " 0.25"),
        "the device and the computer are tinted inside: " + inside,
      );
    }
    receive({ pairing: "paired" });
    const since = Date.now() - 90 * 60 * 1000;
    receive({ link: { reached: false } });
    check(light("offline") && chain() === "0000000" && why().includes("Wink Cloud"), "no active links when the relay is unreachable");
    check(said() === spoken("Offline", "Unknown", "Unknown"), "said: the relay fails, " + said());
    receive({ link: { reached: false, outdated: true } });
    check(light("offline") && why() === "Update the app to use Wink Cloud", "a version that is too old says what to do: " + why());
    path.click();
    await wait();
    check(
      $(".network small").textContent === "Update needed" &&
        !$(".pendingHelp").hidden &&
        $(".pendingHelp").textContent.includes("older version of Wink"),
      "and the connections explain it: " + $(".network small").textContent,
    );
    $(".dismiss").click();
    await wait();
    receive({ link: { reached: false } });
    check(why() === "Can’t reach Wink Cloud", "and only while it is so: " + why());
    check(!opt("capture").hidden && !opt("draw").hidden && !opt("record").hidden, "local tools available before first presence");
    receive({ link: { reached: true }, host: { connected: false, since } });
    check(
      light("disconnected") && chain() === "1110000" && why() === "Computer offline since " + time(since),
      "only the device and cloud are connected when the host is away",
    );
    check(said() === spoken("Online", "Offline", "Unknown"), "said: the computer fails, " + said());
    receive({ host: { connected: false, since: null } });
    check(why().includes("never connected"), "a host never seen has no fabricated time");
    receive({ host: { connected: true, since: Date.now() } });
    check(
      light("waiting") && why() === "Waiting for agent status" && chain() === "1111100",
      "a connected computer without signed presence is still waiting for status",
    );
    const yellow = "rgb(234, 179, 8)";
    check(said() === spoken("Online", "Online", "Checking"), "said: the agent is waited for, " + said());
    const id = await Wink.task("Review the copy");
    const receipt = state => ({ id, state, at: new Date().toISOString() });
    check(!row(id).querySelector(".lamp"), "waiting for delivery has no lamp");
    receive({ receipts: [receipt("received")] });
    const pending = row(id).querySelector(".lamp.waiting");
    check(
      pending?.getAttribute("aria-label") === why() &&
        getComputedStyle(pending).backgroundColor === yellow &&
        row(id).textContent.toLowerCase().includes("on your computer") &&
        !row(id).textContent.toLowerCase().includes("no agent"),
      "received while waiting has a yellow lamp and does not claim that no agent is listening",
    );
    const presence = {
      at: new Date().toISOString(),
      attended: false,
      reason: "All agents busy",
      handles: { captures: true, recordings: false, voice: false },
    };
    receive({ presence, host: { attendance: presence } });
    check(light("unattended") && why() === presence.reason, "yellow explains the host's reason");
    check(!opt("capture").hidden && !opt("draw").hidden && !opt("record").hidden, "host cannot disable local tools");
    check(
      chain() === "1111100" && said() === spoken("Online", "Online", "Inactive"),
      "a connected computer with an absent agent has only one active link, and it is the agent that is said to fail: " + said(),
    );
    check(row(id).querySelector(".lamp.unattended"), "received follows yellow");
    const ready = { ...presence, attended: true, reason: undefined };
    receive({ presence: ready, host: { attendance: ready } });
    check(light("attended") && chain() === "1111111" && !why() && row(id).querySelector(".spin"), "green queues a delivered task");
    check(said() === spoken("Online", "Online", "Ready"), "said: everything works, " + said());
    receive({ resting: true });
    check(
      chain() === "0000000" && said() === "Not updated. " + spoken("Unknown", "Unknown", "Unknown"),
      "without a device identity rest cannot attribute a saved path",
    );
    receive({ resting: false });
    check(said() === spoken("Online", "Online", "Ready"), "leaving rest restores the accessible path");
    const day = 86400000;
    elapsed -= 2 * day;
    const connection = Date.now();
    receive({ host: { connected: true, since: connection } });
    elapsed += 2 * day;
    // The computer's clock ten minutes behind, on time and ten minutes ahead.
    for (const clock of [-600000, 0, 600000])
      for (const age of [day - 1000, day, -1000]) {
        const heard = Date.now() - age,
          signed = { ...ready, at: new Date(heard + clock).toISOString(), heard };
        receive({ host: { connected: true, since: connection, attendance: signed } });
        check(light(age === day - 1000 ? "attended" : "waiting"), `signal heard ${age} ago, from a clock ${clock} away`);
      }
    receive({ host: { attendance: ready } });
    receive({ host: { connected: true, since: connection + 1 } });
    check(light("attended"), "a signal handed a moment before the word of a new connection is of that connection");
    receive({ host: { attendance: { ...ready, heard: Date.now() - 6000 } } });
    receive({ host: { connected: true, since: connection + 2 } });
    check(light("waiting"), "a signal from before a connection this page was away for does not count");
    receive({ host: { attendance: ready } });
    const reconnect = Date.parse(ready.at) + 1001;
    elapsed += 1100;
    receive({ host: { connected: false, since: reconnect - 1 } });
    receive({ host: { connected: true, since: reconnect } });
    check(
      light("waiting") && chain() === "1111100" && row(id).querySelector(".lamp.waiting"),
      "reconnecting ignores signed status from the previous connection",
    );
    const echo = { at: new Date(reconnect - 1000).toISOString(), agent: "Echo", attended: false };
    receive({ presence: echo, host: { attendance: echo } });
    const lamp = row(id).querySelector(".lamp.echo");
    check(
      light("echo") &&
        why() === "Echo only" &&
        chain() === "1111100" &&
        lamp?.getAttribute("aria-label") === why() &&
        getComputedStyle(lamp).backgroundColor === yellow &&
        row(id).textContent.includes(why()),
      "Echo is distinct from an absent agent",
    );
    check(said() === spoken("Online", "Online", "Echo only"), "said: only Echo answers, " + said());
    path.click();
    await wait();
    check($(".echo button").disabled, "an Echo test requires a paired device ID");
    receive({ pairing: "paired", deviceID: trialID });
    $(".probe").click();
    const beforeTest = posted.length;
    $(".echo button").click();
    for (let n = 0; n < 20 && posted.length === beforeTest; n++) await wait(50);
    check(
      $(".echo button").disabled && $(".echo button span").textContent === "Waiting for a reply…",
      "test progress replaces the action label",
    );
    const probe = posted.at(-1)?.manifest;
    check(
      posted.length === beforeTest + 1 && probe.text.startsWith("Wink test ") && !("diagnostic" in probe) && !row(probe.id),
      "test goes over the wire without a visible task",
    );
    receive({ receipts: [{ ...receipt("done"), id: probe.id, reply: "Echo " + probe.text }] });
    await wait(600);
    check($(".confirmed").textContent.includes("Confirmed") && !row(probe.id), "round trip appears only in Connections");
    $(".echo button").click();
    for (let n = 0; n < 20 && posted.length === beforeTest + 1; n++) await wait(50);
    const failedProbe = posted.at(-1)?.manifest;
    receive({ receipts: [{ ...receipt("failed"), id: failedProbe.id, reason: "unavailable" }] });
    await wait(600);
    check(
      $(".checks output").textContent === "The test failed. Try again." && !row(failedProbe.id),
      "terminal failure ends the test immediately without opening a conversation",
    );
    $(".echo button").click();
    for (let n = 0; n < 20 && posted.length === beforeTest + 2; n++) await wait(50);
    const oldProbeTask = posted.at(-1)?.manifest;
    receive({ pairing: "revoked" });
    check(
      !$(".confirmed").textContent && !$(".checks output").textContent && !$(".pairAction").disabled,
      "revocation cancels the previous diagnostic and immediately permits pairing",
    );
    receive({ pairing: "paired", deviceID: trialID, host: { connected: true, attendance: echo } });
    receive({ receipts: [{ ...receipt("done"), id: oldProbeTask.id, reply: "Echo " + oldProbeTask.text }] });
    await wait(600);
    check(
      !$(".confirmed").textContent && !$(".checks output").textContent && !$(".echo button").disabled,
      "a late reply cannot confirm a new pairing even with the same device ID",
    );
    $(".dismiss").click();
    await wait();
    const freshAttendance = { ...ready, at: new Date(reconnect).toISOString() };
    receive({ presence: freshAttendance, host: { attendance: freshAttendance } });
    check(light("attended") && !light("echo") && !why(), "fresh attendance replaces Echo");
    const restCheck = "Last connection · " + time(JSON.parse(localStorage.getItem("wink-panel"))["ab".repeat(16)].checked);
    receive({ resting: true, link: { reached: false } });
    check(
      light("attended") &&
        chain() === "1111111" &&
        why() === restCheck &&
        said() === restCheck + ". " + spoken("Online", "Online", "Ready"),
      "rest keeps the confirmed path and announces when it was checked: " + said(),
    );
    const link = path.querySelector(":scope > .linkage");
    check(
      getComputedStyle(link, "::after").animationName === "none" && getComputedStyle(link.querySelector("svg")).visibility === "visible",
      "a remembered path has static arrows",
    );
    receive({ resting: false, link: { reached: true }, host: { connected: false, since } });
    receive({ resting: true, link: { reached: false } });
    check(
      light("disconnected") && chain() === "1110000" && said() === why() + ". " + spoken("Online", "Offline", "Unknown"),
      "rest keeps a confirmed disconnected computer offline",
    );
    receive({ pairing: "paired", deviceID: "8a".repeat(16) });
    check(
      chain() === "0000000" && why() === "Not updated" && said() === "Not updated. " + spoken("Unknown", "Unknown", "Unknown"),
      "another device inherits neither confirmed path nor timestamp",
    );
    receive({
      resting: false,
      pairing: "paired",
      deviceID: trialID,
      link: { reached: true },
      host: { connected: true, attendance: freshAttendance },
    });
    receive({ link: { reached: false } });
    check(light("offline") && row(id).querySelector(".lamp.offline"), "loss of relay wins over cached green");
    receive({ receipts: [receipt("working")] });
    check(!row(id).querySelector(".lamp"), "a working task has no separate lamp");
    receive({ link: { reached: true }, host: { connected: true } });
    const retry = Date.UTC(new Date().getUTCFullYear() + 1, 0, 20, 6);
    const opens = time(retry);
    for (const [cap, notice] of [
      ["day", `Daily send limit · retries ${opens}`],
      ["month", `Monthly send limit · renews ${opens}`],
      ["recordings", `Recording limit · renews ${opens}`],
      ["service_media", `Wink has paused new attachments for everyone. They return on ${opens}. You can still send text.`],
      ["service_tasks", `Wink has paused new tasks for everyone. They return on ${opens}. You can continue open ones.`],
    ]) {
      answer = { refused: "overCap", code: "over_cap", cap, retryAt: new Date(retry).toISOString() };
      const held = await Wink.task("Wait for " + cap);
      await refresh();
      check(row(held).querySelector(".tx small").textContent === notice, cap + " shows opening time");
      check(!row(held).querySelector(".go") && sends.filter(key => key === held).length === 1, cap + " cannot be sent early");
      if (cap.startsWith("service")) check(!row(held).querySelector('[data-option="upgrade"]'), cap + " is nobody's plan: no Upgrade");
    }
    answer = { accepted: true, expires: new Date(Date.now() - 1).toISOString() };
    const gone = await Wink.task("Never arrived");
    await refresh();
    check(
      row(gone).textContent.includes("Expired. Delivery unconfirmed.") && !row(gone).querySelector('[data-option="retry"]'),
      "an expired send is final",
    );
    answer = "gone";
    const rejected = await Wink.task("Already expired");
    check(row(rejected).textContent.includes("Expired. Delivery unconfirmed."), "a direct gone answer shows expiry");
    const queue = async () => {
      for (let i = 0; i < 6 && !$(".sheet.shown"); i++) {
        opt("queue").click();
        await wait();
      }
    };
    const enter = async text => {
      $("textarea").value = text;
      $("textarea").dispatchEvent(new Event("input", { bubbles: true }));
      opt("send").click();
      await wait();
    };
    const openEdit = async () => {
      await queue();
      row(editable).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, composed: true, clientX: 20, clientY: 20 }));
      row(editable).querySelector("[data-option=row-edit]").click();
      await wait();
    };
    const edit = async text => {
      await openEdit();
      await enter(text);
    };
    answer = "accepted";
    const editable = await Wink.task("Edit");
    await wait(550);
    if ($(".sheet.shown")) opt("close-queue").click();
    if (!$(".dock.open")) mark.click();
    opt("capture").click();
    opt("zone-whole").click();
    $("textarea").value = "kept separately";
    $("textarea").dispatchEvent(new Event("input"));
    const checkDraft = async reason => {
      opt("chat").click();
      await wait();
      check(
        $("textarea").value === "kept separately" && !$(".compose .hthumb").hidden && $(".compose h2").textContent === "Capture ready",
        "preserve draft and attachment after " + reason,
      );
    };
    await openEdit();
    check(opt("discard").hidden && !opt("send").hidden && !$(".compose .foot").hidden, "online edit only offers Send");
    $("textarea").value = "not saved";
    $("textarea").dispatchEvent(new Event("input"));
    receive({ link: { reached: false } });
    await wait();
    check(
      opt("discard").hidden &&
        $(".compose .foot").hidden &&
        !opt("send-help").hidden &&
        opt("send-help").nextElementSibling === $(".compose .hthumb"),
      "offline edit moves help before thumbnail and removes footer",
    );
    opt("send-help").click();
    await wait();
    check(sheet.open, "offline edit opens connections");
    // The cloud row keeps what was confirmed until the real check answers.
    const spins = () => !!$(".network .spin");
    check(cloud() === "Offline" && !spins(), "a lost connection is said");
    $(".dismiss").click();
    await wait();
    opt("send-help").click();
    check(sheet.open && cloud() === "Offline" && !spins(), "opened after a failure, it says so while it checks");
    await wait();
    receive({ link: { reached: true }, host: { connected: true, since: Date.now() } });
    await wait();
    check(cloud() === "Connected", "a connection made is said");
    $(".probe").click();
    check(cloud() === "Connected" && !spins() && $(".probe").disabled, "asking again keeps Connected until the answer");
    await wait();
    receive({ link: { reached: false, trying: true } });
    check(cloud() === "Connected" && !spins(), "a cut being mended keeps the last confirmed state");
    reachable = false;
    receive({ link: { reached: true }, host: { connected: true } });
    $(".probe").click();
    check(cloud() === "Connected", "a check that will fail changes nothing before its answer");
    await wait();
    check(cloud() === "Offline", "a check that fails says so");
    reachable = true;
    $(".probe").click();
    check(cloud() === "Offline" && !spins(), "a failure stays until the next answer");
    await wait();
    check(cloud() === "Connected", "and goes with it");
    // Back from the background, opened again or the page loaded again: all of it as it was, until the network answers.
    const agentHere = { agent: "Codex", attended: true, at: new Date(Date.now()).toISOString() };
    receive({ pairing: "paired", deviceID: trialID, host: { connected: true, since: Date.now() - 1000, attendance: agentHere } });
    await wait();
    await wait();
    const panelNow = () =>
      [...sheet.querySelectorAll(".network small, .usage, .names bdi, .device code, .probe, .echo button, time")]
        .map(node => node.textContent + (node.closest("[hidden]") ? " hidden" : "") + (node.disabled ? " off" : ""))
        .join(" | ") + $(".signals").hidden;
    const whole = panelNow();
    check(
      ["Connected", "Verified", "Codex", "98 of 135 remaining", trialID].every(text => whole.includes(text)) && !whole.includes("hidden"),
      "the whole panel is there: " + whole,
    );
    const freeze = new Promise(() => {}),
      usual = deferredUsage;
    deferredUsage = freeze;
    receive({ link: { reached: false, trying: true } });
    check(panelNow() === whole, "being checked, nothing changes: " + panelNow());
    $(".dismiss").click();
    await wait();
    opt("send-help").hidden
      ? mark.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))
      : opt("send-help").click();
    if (!sheet.open) $(".presence").click();
    check(sheet.open && panelNow() === whole, "opened again, it starts as it was: " + sheet.open + " " + panelNow());
    receive({ pairing: "pending", restoringLink: true });
    const restored = panelNow().replace(" off", "");
    check(restored === whole.replace(" off", ""), "restored, as it was: " + restored);
    receive({ pairing: "paired", deviceID: trialID, link: { reached: true }, host: { connected: false, since: Date.now() } });
    check(panelNow().includes("Disconnected") && !panelNow().includes("Codex"), "and it changes with the answer");
    receive({ pairing: "revoked" });
    check(
      $(".usageBlock").hidden && $(".names").hidden && !JSON.parse(localStorage.getItem("wink-panel"))?.["ab".repeat(16)],
      "revoked, nothing of it is kept",
    );
    deferredUsage = usual;
    receive({ pairing: "paired" });
    receive({ link: { reached: true }, host: { connected: true, since: Date.now() } });
    await wait();
    receive({ link: { reached: false } });
    await wait();
    $(".dismiss").click();
    await wait();
    opt("close-card").click();
    await wait();
    receive({ link: { reached: true } });
    await wait();
    await checkDraft("closing edit");
    // Being checked again, «Send» stays as it was: no «!», no grey, until the answer.
    const sendIs = () => (opt("send").hidden ? "!" : opt("send").disabled ? "waits" : "sends");
    receive({ host: { connected: true, since: Date.now() } });
    await wait();
    check(sendIs() === "sends", "connected, it sends");
    receive({ link: { reached: false, trying: true } });
    check(sendIs() === "sends" && opt("send-help").hidden, "being checked, Send stays");
    receive({ link: { reached: false } });
    check(sendIs() === "!", "the attempt failed: said");
    receive({ link: { reached: true }, host: { connected: false, since: Date.now() } });
    receive({ link: { reached: false, trying: true } });
    check(sendIs() === "!", "with the computer off it stays off until the answer");
    receive({ link: { reached: true }, host: { connected: true, since: Date.now() } });
    await wait();
    check(sendIs() === "sends", "and changes with it");
    // «Send» is as high as «Discard» and never touches it, whatever the width and the language.
    const discardLabel = opt("discard").textContent;
    for (const width of [380, 320, 280, 250])
      for (const label of ["Discard", "Descartar"]) {
        $(".compose").style.width = width + "px";
        opt("discard").textContent = label;
        // The layout's own sizes: the card may still be settling, scaled.
        const a = opt("discard"),
          b = opt("send"),
          foot = $(".compose .foot");
        const gap = b.offsetLeft - a.offsetLeft - a.offsetWidth;
        check(
          gap >= 11 &&
            gap <= 13 &&
            a.offsetHeight === 36 &&
            b.offsetHeight === 36 &&
            foot.offsetHeight >= 44 &&
            b.offsetLeft + b.offsetWidth <= foot.offsetLeft + foot.offsetWidth &&
            $(".compose").scrollWidth <= $(".compose").clientWidth,
          "Send beside " + label + " at " + width + ": " + [gap, a.offsetHeight, b.offsetHeight, b.offsetWidth].join(" "),
        );
      }
    $(".compose").style.width = "";
    opt("discard").textContent = discardLabel;
    await openEdit();
    check($("textarea").value === "Edit" && !edits.length, "closing edit keeps queued original");
    opt("close-card").click();
    await wait();
    const cap = seconds => ({ refused: "overCap", cap: "month", retryAt: new Date(Date.now() + seconds * 1000).toISOString() });
    answer = cap(120);
    await edit("First");
    await edit("Last");
    await checkDraft("submitting edit");
    opt("close-card").click();
    await refresh();
    check(edits.length === 1, "an edit while capped is held");
    answer = "accepted";
    elapsed += 121000;
    await refresh();
    check(edits.length === 2 && edits[1] === "Last", "only the latest edit goes after the cap");
    for (const skew of [-3600, 3600]) {
      offset = skew;
      const localOpening = Date.now() + 120000;
      answer = cap(skew + 120);
      const held = await Wink.task("Check relay clock");
      await queue();
      await refresh();
      check(
        sends.filter(key => key === held).length === 1 &&
          row(held).querySelector(".tx small").textContent === "Monthly send limit · renews " + time(localOpening),
        "absolute retry waits on corrected time " + skew,
      );
      answer = "accepted";
      elapsed += 121000;
      await refresh();
      check(sends.filter(key => key === held).length === 2, "opens at corrected time " + skew);
    }
    answer = { refused: "idTooOld", code: "id_too_old" };
    const stale = await Wink.task("Send only after consent");
    await queue();
    opt("tab-all").click();
    await refresh();
    const beforeConsent = sends.length;
    const resend = row(stale).querySelector('[data-option="resend"]');
    check(resend && sends.filter(key => key === stale).length === 1, "refusal waits for explicit resend");
    answer = "accepted";
    resend.click();
    resend.click();
    await refresh();
    check(
      sends.length === beforeConsent + 1 &&
        sends.at(-1) !== stale &&
        !row(stale) &&
        row(sends.at(-1)).textContent.includes("Send only after consent"),
      "double click queues one fresh id with the original text",
    );
    answer = { refused: "tooManyOpen" };
    const full = await Wink.task("At capacity");
    await refresh();
    check(sends.filter(key => key === full).length === 1, "the first capacity refusal starts a local backoff");
    answer = "accepted";
    elapsed += 31000;
    await refresh();
    check(sends.filter(key => key === full).length === 2, "relative capacity backoff ignores the relay offset");
    answer = { refused: "uncertain", code: "bad_file" };
    const unknown = await Wink.task("Lost acceptance");
    await refresh();
    check(
      row(unknown)?.textContent.includes("Delivery unconfirmed") &&
        !row(unknown).querySelector('[data-option="retry"], [data-option="resend"]'),
      "a lost acceptance cannot be retried under another ID",
    );
    receive({ receipts: [{ ...receipt("working"), id: unknown }] });
    await refresh();
    check(row(unknown)?.classList.contains("working"), "late receipt clears uncertain delivery");
    answer = { refused: "badFile", code: "bad_file" };
    const missing = await Wink.task("Expired upload");
    await refresh();
    check(row(missing)?.querySelector('[data-option="resend"]') && sends.at(-1) === missing, "expired upload waits for consent");
    answer = { refused: "idTooOld", code: "id_too_old" };
    const early = await Wink.task("Receipt first");
    await refresh();
    check(
      row(early)?.classList.contains("working") && sends.filter(key => key === early).length === 1,
      "receipt before refusal clears the unsent flag",
    );
    const promoted = await Wink.reply(full, "New task at relay");
    await refresh();
    check(row(promoted)?.querySelector('[data-option="resend"]'), "relay task refusal wins over local message kind");
    receive({ pairing: "unpaired" });
    const old = await Wink.task("Offline media", { files: [new File([Uint8Array.of(137, 80, 78, 71)], "proof.png")] });
    await refresh();
    const warning = row(old)?.querySelector('[data-option="connections"]');
    check(warning && !row(old).querySelector('[data-option="send-now"]'), "offline row replaces Send with connection help");
    const beforeHelp = posted.length;
    warning?.click();
    await wait();
    check(
      sheet.open && posted.length === beforeHelp && !$(".pairAction").disabled && !$(".enrol").open,
      "offline warning opens pairing without posting",
    );
    $(".dismiss").click();
    await wait();
    elapsed += 6.5 * 86400000;
    answer = "accepted";
    await refresh();
    answer = { refused: "idTooOld", code: "id_too_old" };
    answer.clockOffset = 660;
    receive({ pairing: "paired" });
    await refresh();
    await refresh();
    check(row(old)?.querySelector('[data-option="resend"]'), "six-day-old draft survives refusal and pruning");
    elapsed += 2 * 86400000;
    const rows = JSON.parse(localStorage.getItem("wink-sent"));
    const filler = Array.from({ length: 81 }, (_, i) => ({ id: "filler-" + i, ch: "elsewhere", error: true }));
    localStorage.setItem("wink-sent", JSON.stringify([...filler, ...rows]));
    const child = await Wink.reply(old, "Wait for parent");
    await refresh();
    await refresh();
    check(
      JSON.parse(localStorage.getItem("wink-sent")).find(x => x.id === old)?.resendOffset === 660,
      "the clock correction survives in the pending row",
    );
    const button = row(old)?.querySelector('[data-option="resend"]');
    check(button && !sends.includes(child), "pending consent survives 80 rows, two more days and a queued reply");
    answer = "accepted";
    const originalRead = Blob.prototype.arrayBuffer;
    let readFailed = false;
    try {
      Blob.prototype.arrayBuffer = async function () {
        if (this.name === "proof.png") {
          readFailed = true;
          throw new DOMException("Missing file", "NotFoundError");
        }
        return originalRead.call(this);
      };
      button.click();
      for (let n = 0; n < 20 && !readFailed; n++) await wait(50);
      await wait();
      check(
        readFailed && row(old)?.querySelector('[data-option="resend"]') && !sends.includes(child),
        "unreadable media preserves the old row and queued reply for an explicit retry",
      );
    } finally {
      Blob.prototype.arrayBuffer = originalRead;
    }
    row(old).querySelector('[data-option="resend"]').click();
    await refresh();
    await refresh();
    const fresh = posted.find(p => p.manifest.text === "Offline media" && p.manifest.id !== old);
    const corrected = new Date(Date.now() + 660000).toISOString().replace(/[-:]/g, "").slice(0, 13);
    check(
      fresh?.manifest.id.startsWith(corrected) ||
        fresh?.manifest.id.startsWith(new Date(Date.now() + 655000).toISOString().replace(/[-:]/g, "").slice(0, 13)),
      "consent uses relay time on an 11-minute slow clock",
    );
    check(
      fresh?.payloads[0]?.join() === "137,80,78,71" && fresh.files[0][1].name === "proof.png",
      "transport can read the original bytes and filename during the new-ID send",
    );
    check(
      fresh &&
        new Uint8Array(await fresh.files[0][1].arrayBuffer()).join() === "137,80,78,71" &&
        posted.some(p => p.manifest.id === child && p.manifest.thread === fresh.manifest.id),
      "resend retains media and sends the waiting reply to the fresh id",
    );
    await queue();
    opt("close-queue").click();
    await wait();
    opt("chat").click();
    await wait();
    let settle;
    answer = new Promise(resolve => {
      settle = resolve;
    });
    await enter("Keep my draft");
    const saved = () => JSON.parse(localStorage.getItem("wink-sent")).find(x => x.text === "Keep my draft");
    check(
      !$(".compose.shown") && mark.title !== "Close" && saved()?.unsent && saved().handed,
      "editor folds after local persistence while the POST is still pending",
    );
    check(
      mark.getAttribute("aria-description").includes(opt("queue").getAttribute("aria-label")),
      "the folded mark describes pending tasks",
    );
    mark.click();
    await wait();
    opt("chat").click();
    await wait();
    $("textarea").value = "Next draft";
    $("textarea").dispatchEvent(new Event("input", { bubbles: true }));
    settle(cap(660 + 120));
    await wait();
    check(
      $(".compose.shown") && $("textarea").value === "Next draft" && !opt("send").disabled,
      "late quota response leaves the next editor intact",
    );
    check(saved()?.unsent && saved().notBefore && saved().cap === "month", "quota refusal stays in the Inbox for retry");
    answer = "accepted";
    elapsed += 121000;
    await refresh();
    check(
      saved() && !saved().unsent && sends.filter(key => key === saved().id).length === 2,
      "the outbox retries the saved instruction once when quota opens",
    );
    // Sent while the connection is being checked: kept, and it goes by itself.
    receive({ link: { reached: true }, host: { connected: true, since: Date.now() } });
    await wait();
    if (!$(".compose.shown")) {
      if (!$(".dock.open")) mark.click();
      await wait();
      opt("chat").click();
      await wait();
    }
    receive({ link: { reached: false, trying: true } });
    answer = "unreachable";
    await enter("While checking");
    const whileChecking = () => JSON.parse(localStorage.getItem("wink-sent")).find(x => x.text === "While checking");
    check(whileChecking()?.unsent && !$(".compose.shown"), "sent while being checked, it is kept");
    answer = "accepted";
    receive({ link: { reached: true }, host: { connected: true, since: Date.now() } });
    await refresh();
    await refresh();
    check(whileChecking() && !whileChecking().unsent, "and it goes when there is a connection");
  } catch (e) {
    check(false, e.stack || String(e));
  }
  output.textContent = results.join("\n") + "\n" + (failed ? "FAILED" : "ALL PASSED") + " (" + results.length + " checks)";
  document.title = "done";
})();
