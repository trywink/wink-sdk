// Run after building @trywink/web and installing scripts/sealed-vectors dependencies.
// WebKit uses a home of its own, on the disk: it keeps no keys in one that is only in memory. All requests are intercepted.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { webkit } from "playwright";
import { disposableHome } from "./disposable-home.mjs";
import * as suite from "../../../../scripts/sealed-vectors/suite1.mjs";
import * as format from "../../../../scripts/sealed-vectors/formats.mjs";

const channel = randomBytes(16),
  secret = randomBytes(16);
const host = suite.signingKey(randomBytes(32), randomBytes(32));
const hostReceiving = suite.receivingKey(randomBytes(32));
const reference = format.reference({ channel, hostKid: host.kid, secret });
const invitation = format.invitation({ host, hostReceiving, channel, secret, expires: Date.now() + 3600000 });
const bundle = fileURLToPath(new URL("../wink-sealed.mjs", import.meta.url));
const home = await disposableHome("wink-resume");
await home.prepare();
const browser = await webkit.launchPersistentContext(join(home.root, "webkit"), { env: home.env });
try {
  const page = await browser.newPage();
  let enrolments = 0,
    sessions = 0;
  await page.route("**/*", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: "<body></body>" });
    if (path === "/bundle") return route.fulfill({ contentType: "text/javascript", path: bundle });
    if (path.includes("/invitations/")) return route.fulfill({ body: Buffer.from(invitation) });
    if (path.endsWith("/devices")) {
      enrolments++;
      return route.fulfill({ status: 204 });
    }
    if (path.endsWith("/session")) {
      sessions++;
      return route.fulfill({ status: 503, json: { error: "temporary" } });
    }
    return route.abort();
  });
  for (const ref of [reference, null]) {
    await page.goto("https://cloud.example/");
    const state = await page.evaluate(
      async ({ ref, channel }) => {
        const sdk = await import("/bundle");
        const transport = sdk.sealedTransport({ relay: location.origin, channel: ref ? sdk.referenceChannel(ref) : channel });
        const states = [];
        await transport.connect(event => {
          if (event.pairing) states.push(event.pairing);
        });
        const accepted = ref ? await transport.pair(ref) : null;
        transport.stop();
        return { accepted, states };
      },
      { ref, channel: suite.hex(channel) },
    );
    if (ref) assert.equal(state.accepted, true);
    assert.equal(state.states.at(-1), "pending");
    assert.ok(!state.states.includes("paired"));
  }
  assert.equal(enrolments, 1);
  assert.equal(sessions, 2);
  console.log("PASS pending enrolment resumes after reload without another device registration");
} finally {
  await browser.close();
  await home.remove();
}
