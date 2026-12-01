import { productUiConfig } from "../bundler-override.mjs";
import assert from "node:assert/strict";
import { mkdir, writeFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import console from "node:console";
import { bundle } from "@remotion/bundler";
import { getCompositions, openBrowser, renderStill } from "@remotion/renderer";

// Validate the compiled composition and decode every scene's assets, including its final frame.
assert.deepEqual(
  (await readdir("public")).filter((name) => /\.(png|jpe?g|webp)$/i.test(name)),
  [],
  "UI screenshots must not be bundled",
);
const output = resolve("out/check");
await mkdir(output, { recursive: true });
const serveUrl = await bundle({
  entryPoint: resolve("src/index.ts"),
  rspack: true,
  rspackOverride: productUiConfig,
});
const browser = await openBrowser("chrome");
try {
  const compositions = await getCompositions(serveUrl, {
    puppeteerInstance: browser,
  });
  const composition = compositions.find((item) => item.id === "ScheduleIntro");
  assert.ok(composition, "The main video must be registered");
  assert.equal(composition.durationInFrames / composition.fps, 30);
  assert.equal(composition.width / composition.height, 16 / 9);
  const frames = [
    0, 75, 105, 120, 160, 198, 225, 253, 266, 280, 291, 304, 315, 321, 375, 411,
    435, 450, 467, 480, 495, 507, 540, 600, 635, 660, 664, 669, 676, 686, 705,
    749, 795, 850, 899,
  ];
  for (const frame of frames) {
    await renderStill({
      serveUrl,
      composition,
      frame,
      output: `${output}/${frame}.png`,
      puppeteerInstance: browser,
      imageFormat: "png",
      overwrite: true,
    });
  }
  await writeFile(
    `${output}/result.json`,
    JSON.stringify(
      {
        id: composition.id,
        width: composition.width,
        height: composition.height,
        fps: composition.fps,
        durationInFrames: composition.durationInFrames,
        frames,
      },
      null,
      2,
    ),
  );
  console.log(
    `PASS: 30 seconds, 16:9, ${frames.length} frames rendered without missing assets.`,
  );
} finally {
  await browser.close({ silent: true });
}
