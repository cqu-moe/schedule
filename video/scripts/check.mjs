import { productUiConfig } from "../bundler-override.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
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
function patchLuma(frame, x, y) {
  const [luma] = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-i",
    `${output}/${frame}.png`,
    "-vf",
    `crop=8:8:${x}:${y},scale=1:1:flags=area,format=gray`,
    "-f",
    "rawvideo",
    "-",
  ]);
  return luma;
}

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
    715, 725, 730, 736, 744, 749, 750, 780, 795, 810, 850, 899,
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
  // Two blank patches in Sunday's column, beyond the detail card and its shadow.
  const dateLuma = (frame) => patchLuma(frame, 1578, 398);
  const clearDate = dateLuma(160);
  const clearSlot = patchLuma(160, 1578, 645);
  for (const frame of [198, 225, 253, 266]) {
    const dateDrop = clearDate - dateLuma(frame);
    const slotDrop = clearSlot - patchLuma(frame, 1578, 645);
    assert.ok(
      Math.abs(dateDrop - slotDrop) <= 2,
      `The weekly date header and time grid must dim together at frame ${frame}`,
    );
  }
  assert.ok(
    clearDate - dateLuma(225) > 20,
    "Opening details must dim the calendar",
  );
  assert.ok(
    Math.abs(clearDate - dateLuma(266)) <= 2,
    "Closing details must restore it",
  );
  // Halfway over the D, its upright is still blue on paper above the metal
  // and already light on blue below. The gap between digits supplies each background.
  const upperContrast = patchLuma(725, 476, 480) - patchLuma(725, 172, 480);
  const lowerContrast = patchLuma(725, 172, 560) - patchLuma(725, 476, 560);
  assert.ok(
    upperContrast > 100 && lowerContrast > 100,
    "The sign must pick up the room number stroke by stroke",
  );
  const endPose = await readFile(`${output}/810.png`);
  assert.ok(
    endPose.equals(await readFile(`${output}/899.png`)),
    "The brand pose must hold from the final chord through the cover frame",
  );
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
