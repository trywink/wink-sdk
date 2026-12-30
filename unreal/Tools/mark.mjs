import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { markSVG } from "../../web/packages/web/src/icons.js";

const { chromium } = createRequire(new URL("../../web/package.json", import.meta.url))("playwright");

// Slate takes raw BGRA pixels. Render the SDK's own vector mark at double resolution.
export async function makeMarks(folder) {
  const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true });
  try {
    const page = await browser.newPage({ viewport: { width: 64, height: 64 }, deviceScaleFactor: 2 });
    for (const side of ["r", "l"]) {
      await page.setContent(`<style>
        body { margin: 0; --wk-mark-body:#16161D; --wk-mark-glyph:#FFF6EF; --wk-accent:#FF3D8B; }
        .cn:not(.${side}) { display:none; }
      </style>${markSVG(64)}`);
      const png = await page.screenshot({ omitBackground: true });
      const bgra = await page.evaluate(async data => {
        const image = new Image();
        image.src = "data:image/png;base64," + data;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 128;
        const paint = canvas.getContext("2d");
        paint.drawImage(image, 0, 0);
        const pixels = paint.getImageData(0, 0, 128, 128).data;
        for (let i = 0; i < pixels.length; i += 4) {
          const red = pixels[i];
          pixels[i] = pixels[i + 2];
          pixels[i + 2] = red;
        }
        return Array.from(pixels);
      }, png.toString("base64"));
      await writeFile(join(folder, "mark-" + side + ".bgra"), Buffer.from(bgra));
    }
  } finally {
    await browser.close();
  }
}
