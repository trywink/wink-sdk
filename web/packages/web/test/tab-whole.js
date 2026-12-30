// The whole tab recorded as Chrome really captures it (see tab-region.js). The page changes size as it is recorded:
// Chrome's sharing bar takes room when it starts, and the window can be resized later. The movie has to play to its end.
(async () => {
  const out = document.getElementById("out"),
    lines = [];
  const check = (ok, label) => {
    if (!ok) throw Error(label);
    lines.push("PASS " + label);
  };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async (predicate, label) => {
    for (let i = 0; i < 160; i++) {
      if (predicate()) return;
      await wait(50);
    }
    throw Error(label + " " + JSON.stringify(__state()));
  };
  document.body.style.cssText = "margin:0;background:lime;font:40px sans-serif";
  const count = document.createElement("p");
  document.body.append(count);
  let n = 0;
  const moving = setInterval(() => {
    count.textContent = "moving " + n++;
  }, 100);
  try {
    let sent;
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
    for (const resized of [false, true]) {
      const name = resized ? "the window resized halfway" : "the window left alone";
      sent = null;
      await wait(300);
      tap("record");
      tap("zone-whole");
      await until(() => __state().recording || !$(".record-error").hidden, name + ": it never started");
      check(__state().recording, name + ": the whole tab is recorded");
      await wait(1500);
      if (resized) {
        const before = innerHeight;
        document.title = "resize";
        await until(() => document.title === "resized" && innerHeight !== before, "the window kept its size");
        await wait(1500);
      }
      $(".pill").click();
      await until(() => __state().composing, name + ": no card after stopping");
      tap("send");
      await until(() => sent, name + ": nothing was sent");
      const [file, blob] = sent.files[0],
        movie = document.createElement("video"),
        sizes = new Set();
      movie.muted = movie.playsInline = true;
      movie.onresize = () => sizes.add(movie.videoWidth + "×" + movie.videoHeight);
      movie.src = URL.createObjectURL(blob);
      movie.style.cssText = "position:fixed;left:0;bottom:0;width:60px";
      document.body.append(movie);
      movie.play().catch(() => {});
      await until(() => movie.ended || movie.error, name + ": the movie did not reach its end");
      check(
        !movie.error,
        name + ": the movie plays to its end" + (movie.error ? ": " + movie.error.message : ", " + file + ", " + [...sizes].join(" ")),
      );
      check(movie.currentTime > (resized ? 2.5 : 1), name + ": with all that was recorded (" + movie.currentTime.toFixed(1) + " s)");
      check(resized || sizes.size === 1, name + ": at one size from its start");
      movie.remove();
    }
    out.textContent = lines.join("\n") + "\nALL PASSED (" + lines.length + " whole tab checks)";
  } catch (e) {
    out.textContent = lines.join("\n") + "\nFAIL " + e.stack;
  } finally {
    clearInterval(moving);
    document.title = "done";
  }
})();
