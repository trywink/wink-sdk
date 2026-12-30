// Opens the conversation of a new task in which the agent says something: the real overlay on a page of its own, with no network.
import { source } from "./source.mjs";

/** A new task in which the agent asks `said`, after a `step`. */
export const say = (page, said, step = "") =>
  page.evaluate(
    async ({ said, step }) => {
      const thread = await Wink.task("A task");
      const at = new Date().toISOString();
      const entry = { thread, at, by: "Agent" };
      receive({
        receipts: [{ id: thread, state: "working", step, at }],
        entries: [
          ...(step ? [{ ...entry, id: "29991230T000000Z-" + thread.slice(-4), kind: "step", text: step }] : []),
          { ...entry, id: "29991231T000000Z-" + thread.slice(-4), kind: "question", options: ["Yes"], ...said },
        ],
      });
    },
    { said, step },
  );

/** Its page, with the `safe` area and the touch that a phone has. */
export async function openConversation(browser, viewport, said, { step = "", safe = {}, hasTouch = false } = {}) {
  const page = await browser.newPage({ viewport, hasTouch, isMobile: hasTouch, locale: "en-US" });
  page.setDefaultTimeout(8_000);
  const devTools = await page.context().newCDPSession(page);
  await devTools.send("Emulation.setSafeAreaInsetsOverride", { insets: safe });
  await page.route("https://wink.test/", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>App</title>" }));
  await page.goto("https://wink.test/");
  await page.evaluate(() => {
    window.__testTransport = () => ({
      connect(receive) {
        window.receive = receive;
      },
      refresh: async () => true,
      reachable: true,
      send: async () => "accepted",
    });
  });
  await page.addScriptTag({ content: source });
  await page.evaluate(async () => {
    Wink.fonts = false;
    Wink.channel = () => "demo";
    await Wink.start({ channels: { demo: {} } });
  });
  await say(page, said, step);
  // As the other tests do: the mark opens the bar, its Inbox the list, and its row the conversation.
  for (const button of ['[data-option="mark"]', '[data-option="queue"]', ".row b"]) {
    if (await page.locator(".replycard.shown").count()) break;
    if (button.includes("mark") && (await page.locator(".dock.open").count())) continue;
    await page
      .locator(button)
      .first()
      .evaluate(e => e.click());
    await page.waitForTimeout(400);
  }
  await page.locator(".replycard.shown").waitFor();
  await page.waitForTimeout(500);
  return page;
}
