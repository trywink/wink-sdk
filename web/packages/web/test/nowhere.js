// wink.js as it ships, with no transport behind the interface.
(async () => {
  const lines = [];
  let fails = 0;
  const ok = (cond, what) => {
    if (!cond) fails++;
    lines.push((cond ? "PASS " : "FAIL ") + what);
    document.getElementById("out").textContent = lines.join("\n");
  };
  const tick = (ms = 30) => new Promise(r => setTimeout(r, ms));
  window.addEventListener("error", e => {
    fails++;
    lines.push("FAIL error: " + e.message);
  });
  try {
    // A disconnected fixture must make no network requests.
    const calls = [];
    window.fetch = async (url, options = {}) => {
      const headers = new Headers(options.headers || {});
      calls.push({ url: String(url), method: options.method || "GET", authorization: headers.get("Authorization") });
      return new Response("{}", { status: 404 });
    };
    localStorage.clear();
    Wink.fonts = false;
    await Wink.start({ channels: { shop: { agent: { name: "Agent A" } } } });
    await tick(100);
    ok(!!document.getElementById("wink-root"), "the overlay is there");

    const id = await Wink.task("hello");
    document.dispatchEvent(new Event("visibilitychange"));
    await tick(300);
    const item = JSON.parse(localStorage.getItem("wink-sent") || "[]").find(x => x.id === id) || {};
    ok(!!id && item.unsent === true, "a task is kept in this browser, to go");
    ok(calls.length === 0, "and nothing leaves the page (" + calls.length + " requests)");
    const root = document.getElementById("wink-root").shadowRoot;
    for (let i = 0; i < 8 && !root.querySelector(".sheet").classList.contains("shown"); i++) {
      root.querySelector('[data-option="queue"]').click();
      await tick(250);
    }
    const light = root.querySelector(".presence"),
      row = root.querySelector(`.row[data-id="${id}"]`);
    ok(light.classList.contains("offline"), "the queue's light is red (" + light.className + ")");
    ok(
      !root.querySelector(".why").hidden && root.querySelector(".why").textContent === "Your computer has never connected",
      "and says why: " + root.querySelector(".why").textContent,
    );
    ok(row?.classList.contains("toSend"), "the task's row waits to go (" + row?.className + ")");
  } catch (e) {
    fails++;
    lines.push("FAIL threw: " + (e?.stack || e));
  }
  const checks = lines.filter(l => /^(PASS|FAIL) /.test(l)).length;
  document.getElementById("out").textContent =
    lines.join("\n") + `\n${fails ? "FAILED" : "ALL PASSED"} (${checks - fails}/${checks} checks)`;
  document.title = "done";
})();
