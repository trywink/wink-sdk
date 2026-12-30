import { homedir } from "node:os";
import { join } from "node:path";
import { openWindow, showFrame } from "./browser.mjs";
import { frames } from "./frames.mjs";

let window;
try {
  for await (const frame of frames(process.stdin)) {
    if (!window) {
      window = await openWindow(join(homedir(), ".trywink-unreal"), frame.project);
      window.page.once("close", () => process.stdin.destroy());
    }
    const shown = await showFrame(window.page, frame);
    process.stdout.write(shown ? "shown\n" : "busy\n");
  }
} catch {
  // A failure must not write frame contents, profile data or exceptions to the game log.
  process.exitCode = 1;
} finally {
  await window?.context.close();
}
