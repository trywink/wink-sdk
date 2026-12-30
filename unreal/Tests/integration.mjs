import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { openWindow, showFrame } from "../Tools/browser.mjs";
import { frames } from "../Tools/frames.mjs";
import { computer } from "./host.mjs";

const metadata = { engine: "Unreal Engine", scene: "Forest", screen: "Pause", platform: "Mac", version: "5.5" };
const button = (page, name) => page.locator('[data-option="' + name + '"]');

async function gameFrame(root) {
  const source = fileURLToPath(new URL("frame.cpp", import.meta.url));
  const binary = join(root, "frame");
  await promisify(execFile)(process.env.CXX || "c++", ["-std=c++17", "-Wall", "-Wextra", "-Werror", "-pedantic", source, "-o", binary]);
  const child = spawn(binary, [], { stdio: ["ignore", "pipe", "inherit"] });
  const result = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  const decoded = await Array.fromAsync(frames(child.stdout));
  assert.equal(await result, 0);
  assert.equal(decoded.length, 1);
  assert.deepEqual(decoded[0].metadata, metadata);
  return decoded[0];
}

async function pair(page, computer) {
  await button(page, "mark").click();
  await page.locator(".pairAction").click();
  assert.deepEqual(computer.requests, []);
  assert.equal(computer.sockets, 0);
  await page.locator(".digits input").fill("123456");
  await page.locator(".match b").waitFor();
  assert.equal(await page.locator(".match b").textContent(), computer.code);
  assert.ok(!computer.requests.includes("POST /v2/link/result"));
  await page.locator(".agree").click();
  await page.locator(".enrol").waitFor({ state: "hidden" });
  await page.locator(".connections .device code").waitFor();
  await page.locator(".connections .dismiss").click();
}

async function draw(page, frame) {
  const source = page.locator("#unreal-canvas");
  const initial = await source.boundingBox();
  await button(page, "mark").click();
  await button(page, "draw").click();
  await page.mouse.move(initial.x + 140, initial.y + 200);
  await page.mouse.down();
  await page.mouse.move(initial.x + 360, initial.y + 200, { steps: 10 });
  await page.mouse.up();
  assert.equal(await showFrame(page, frame), false);
  await button(page, "mark").click();
  await button(page, "draw").click();
  assert.equal(await showFrame(page, frame), false, "closing Draw must not move existing ink to a new frame");
  await page.setViewportSize({ width: 480, height: 600 });
  const { x, y } = await source.boundingBox();
  await button(page, "capture").click();
  await page.mouse.move(x + 50, y + 50);
  await page.mouse.down();
  await page.mouse.move(x + 200, y + 150, { steps: 10 });
  await page.mouse.up();
  await page.locator(".compose.shown .hthumb img").waitFor();
}

async function inspect(page, png, scale = 1) {
  const result = await page.evaluate(
    async ({ data, scale }) => {
      const image = new Image();
      image.src = "data:image/png;base64," + data;
      await image.decode();
      const paint = document.createElement("canvas").getContext("2d");
      paint.canvas.width = image.width;
      paint.canvas.height = image.height;
      paint.drawImage(image, 0, 0);
      const pixel = (x, y) => [...paint.getImageData(x * scale, y * scale, 1, 1).data];
      return { width: image.width, height: image.height, inside: pixel(2, 2), stroke: pixel(70, 50) };
    },
    { data: Buffer.from(png).toString("base64"), scale },
  );
  assert.deepEqual(result.inside, [0, 255, 0, 255]);
  assert.ok(result.stroke[0] > 220 && result.stroke[1] < 130 && result.stroke[2] > 80);
  assert.ok(Math.abs(result.width - 150 * scale) <= 1 && Math.abs(result.height - 100 * scale) <= 1);
}

test("C++ Slate frame, real pairing, sealed PNG with ink and no text, signed reply and silent cold start", async t => {
  const host = computer();
  const root = await mkdtemp(join(tmpdir(), "wink-unreal-"));
  const game = await gameFrame(root);
  const { project } = game;
  const open = async () => {
    const { page, context } = await openWindow(root, project, { headless: true, setup: host.setup });
    page.setDefaultTimeout(12000);
    page.on("pageerror", error => host.errors.push(error));
    return { page, context };
  };
  let window;
  t.after(async () => {
    await window?.context.close();
    await rm(root, { force: true, recursive: true });
    assert.deepEqual(host.errors, []);
  });
  window = await open();
  const { page } = window;
  await page.setViewportSize({ width: 1100, height: 750 });
  assert.ok(await showFrame(page, game));
  await pair(page, host);
  await draw(page, game);
  await button(page, "send").click();
  await page.waitForFunction(() => Object.values(JSON.parse(localStorage["wink-receipts"] || "{}")).some(item => item.state === "done"));
  assert.equal(host.sent.length, 1);
  const { task, png } = host.sent[0];
  assert.equal(task.text, "");
  assert.deepEqual(task.metadata, metadata);
  assert.deepEqual(
    task.attachments.map(item => item.name),
    ["capture.png"],
  );
  assert.deepEqual(task.view, { width: 960, height: 600, scale: 1, zone: { x: 100, y: 100, width: 300, height: 200 } });
  await inspect(page, png, 2);
  await window.context.close();
  host.requests.length = 0;
  host.sockets = 0;
  window = await open();
  const cold = window.page;
  await showFrame(cold, game);
  await button(cold, "mark").click();
  await button(cold, "queue").click();
  await button(cold, "view-reply").first().click();
  await cold.getByText("Moved the pause button.", { exact: false }).first().waitFor();
  await button(cold, "back-reply").click();
  await cold.locator(".presence").click();
  await cold.locator(".connections .device code").waitFor();
  assert.ok(await cold.locator(".connections time").textContent());
  await cold.clock.install();
  await cold.clock.fastForward(65000);
  assert.deepEqual(host.requests, []);
  assert.equal(host.sockets, 0);
});

test("a text task leaves the frame local, resumes a working reply once, and stays in this project", async t => {
  const host = computer({ hold: true });
  const root = await mkdtemp(join(tmpdir(), "wink-waiting-"));
  const game = { metadata, width: 1, height: 1, rgba: "AP8A/w==" };
  const project = "1".repeat(64);
  let window;
  t.after(async () => {
    await window?.context.close();
    await rm(root, { force: true, recursive: true });
    assert.deepEqual(host.errors, []);
  });
  const open = async id => {
    window = await openWindow(root, id, { headless: true, setup: host.setup });
    const { page } = window;
    page.setDefaultTimeout(12000);
    page.on("pageerror", error => host.errors.push(error));
    await page.evaluate(() => {
      delete Uint8Array.fromBase64;
    });
    assert.ok(await showFrame(page, game));
    return page;
  };
  const page = await open(project);
  await pair(page, host);
  await button(page, "mark").click();
  await button(page, "chat").click();
  await page.locator(".compose textarea").fill("Move the pause button");
  assert.equal(await showFrame(page, game), false);
  await button(page, "send").click();
  const receipt = state => Object.values(JSON.parse(localStorage["wink-receipts"] || "{}")).some(item => item.state === state);
  await page.waitForFunction(receipt, "working");
  assert.equal(host.sent.length, 1);
  assert.equal(host.sent[0].task.attachments?.length ?? 0, 0);
  assert.equal(host.sent[0].task.text, "Move the pause button");
  assert.deepEqual(host.sent[0].task.metadata, metadata);
  assert.equal(host.requests.includes("POST /files"), false);
  await window.context.close();
  host.requests.length = 0;
  host.sockets = 0;
  host.finish();
  const reopened = await open(project);
  await reopened.waitForFunction(receipt, "done");
  assert.ok(host.sockets || host.requests.includes("GET /envelopes"));
  assert.equal(host.sent.length, 1);
  await window.context.close();
  host.requests.length = 0;
  host.sockets = 0;
  const other = await open("2".repeat(64));
  await button(other, "mark").click();
  await other.locator(".pairAction").click();
  await other.locator(".digits input").waitFor();
  assert.equal(await other.evaluate(() => localStorage.getItem("wink-sent")), null);
  assert.deepEqual(host.requests, []);
  assert.equal(host.sockets, 0);
});

function pipeFrame(project, red) {
  const labels = Buffer.from(JSON.stringify({ project, ...metadata }));
  const header = Buffer.alloc(12);
  header.writeUInt32LE(labels.length);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(1, 8);
  return Buffer.concat([header, labels, Buffer.from([8, 24, red, 0, 200, 80, 31, 128])]);
}

const project = "/private/project";
const first = pipeFrame(project, 249);

async function runWindow(t, data, expectedRed) {
  const root = await mkdtemp(join(tmpdir(), "wink-pipe-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const preload = new URL("headless.mjs", import.meta.url).href;
  const entry = fileURLToPath(new URL("../Tools/window.mjs", import.meta.url));
  const env = {
    ...process.env,
    HOME: root,
    USERPROFILE: root,
    WINK_TEST_HOME: root,
    WINK_TEST_PROJECT: createHash("sha256").update(project).digest("hex"),
  };
  const result = await new Promise((resolve, reject) => {
    const child = execFile(process.execPath, ["--import", preload, entry], { env, timeout: 30000 }, (error, stdout, stderr) => {
      if (error?.killed || error?.signal) reject(error);
      else resolve({ code: error?.code ?? 0, stdout, stderr });
    });
    child.stdin.end(data);
  });
  if (expectedRed !== undefined) {
    assert.deepEqual(JSON.parse(await readFile(join(root, "viewport.json"), "utf8")), {
      width: 2,
      height: 1,
      markVisible: true,
      pixels: [expectedRed, 24, 8, 255, 31, 80, 200, 255],
      sent: 0,
      attempts: 0,
    });
  }
  return result;
}

test("the Node child displays the mark and the latest Slate pixels, then exits at EOF", async t => {
  const result = await runWindow(t, Buffer.concat([first, pipeFrame(project, 77)]), 77);
  assert.deepEqual(result, { code: 0, stdout: "shown\nshown\n", stderr: "" });
});

test("a second project's pixels never replace the first frame or receive an acknowledgement", async t => {
  const result = await runWindow(t, Buffer.concat([first, pipeFrame("/private/other", 77)]), 249);
  assert.deepEqual(result, { code: 1, stdout: "shown\n", stderr: "" });
});

test("the Node child accepts consecutive frames, exits at EOF and never prints invalid frame data", async t => {
  const result = await runWindow(t, Buffer.concat([first, first]), 249);
  assert.deepEqual(result, { code: 0, stdout: "shown\nshown\n", stderr: "" });
  assert.deepEqual(await runWindow(t, first.subarray(0, -1)), { code: 1, stdout: "", stderr: "" });
});
