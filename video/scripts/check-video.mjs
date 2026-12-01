import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync, spawn } from "node:child_process";
import console from "node:console";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { bundle } from "@remotion/bundler";
import { renderFrames, selectComposition } from "@remotion/renderer";
import { productUiConfig } from "../bundler-override.mjs";

const file = resolve(process.argv[2] ?? "out/cqu-schedule-intro.mp4");
const count = Number(process.argv[3] ?? 900);
const first = Number(process.argv[4] ?? 0);
assert.ok(Number.isInteger(count) && count > 0);
assert.ok(Number.isInteger(first) && first >= 0 && first + count <= 900);

const { streams } = JSON.parse(
  execFileSync(
    "ffprobe",
    ["-v", "error", "-show_streams", "-of", "json", file],
    { encoding: "utf8" },
  ),
);
const picture = streams.find(
  (s) => s.codec_type === "video" && !s.disposition.attached_pic,
);
const sound = streams.find((s) => s.codec_type === "audio");
assert.ok(picture);
assert.deepEqual(
  [
    picture.width,
    picture.height,
    picture.r_frame_rate,
    Number(picture.nb_frames),
  ],
  [1920, 1080, "30/1", count],
);
assert.equal(picture.codec_name, "h264");
assert.equal(picture.pix_fmt, "yuv420p");
if (count === 900) {
  assert.ok(sound, "The full film must contain a soundtrack");
  assert.deepEqual([sound.codec_name, sound.channels], ["aac", 2]);
}

const width = 256,
  height = 144,
  blockSize = 16;
const pixels = width * height;
const frameBytes = pixels * 3;
function measure(delta) {
  const blocks = new Uint16Array(pixels / (blockSize * blockSize));
  let changed = 0;
  let totalError = 0;
  for (let pixel = 0; pixel < pixels; pixel++) {
    const i = 3 * pixel;
    const error = Math.max(delta[i], delta[i + 1], delta[i + 2]);
    totalError += error;
    if (error <= 28) continue;
    changed++;
    const column = Math.floor((pixel % width) / blockSize);
    const row = Math.floor(pixel / (width * blockSize));
    blocks[row * (width / blockSize) + column]++;
  }
  return {
    changed: changed / pixels,
    block: Math.max(...blocks) / (blockSize * blockSize),
    mean: totalError / pixels,
  };
}

async function compare(frames) {
  // PNG and H.264 use different pixel formats. Convert both to planar RGB
  // before subtraction so chroma-only damage survives the comparison.
  const normalize = `scale=${width}:${height}:flags=area,format=gbrp,setpts=PTS-STARTPTS`;
  const args = [
    "-v",
    "error",
    "-xerror",
    "-i",
    file,
    "-framerate",
    "30",
    "-pattern_type",
    "glob",
    "-i",
    join(frames, "*.png"),
    "-filter_complex",
    `[0:v:0]${normalize}[a];[1:v:0]${normalize}[b];[a][b]blend=all_mode=difference:shortest=1,format=rgb24[delta]`,
    "-map",
    "[delta]",
    "-fps_mode",
    "passthrough",
    "-f",
    "rawvideo",
    "pipe:1",
  ];
  if (sound) args.push("-map", "0:a:0", "-f", "null", "-");
  const child = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "inherit"] });
  const finished = once(child, "close");
  const buffer = Buffer.allocUnsafe(frameBytes);
  const report = {
    file,
    startFrame: first,
    checkedFrames: 0,
    maxChanged: 0,
    maxBlock: 0,
    maxMean: 0,
    corruptedFrames: [],
  };
  async function read() {
    let filled = 0;
    for await (const chunk of child.stdout) {
      let offset = 0;
      while (offset < chunk.length) {
        const bytes = Math.min(frameBytes - filled, chunk.length - offset);
        chunk.copy(buffer, filled, offset, offset + bytes);
        offset += bytes;
        filled += bytes;
        if (filled !== frameBytes) continue;
        const metric = measure(buffer);
        if (metric.changed > 0.008 || metric.block > 0.3 || metric.mean > 3.5)
          report.corruptedFrames.push({
            frame: first + report.checkedFrames,
            ...metric,
          });
        report.maxChanged = Math.max(report.maxChanged, metric.changed);
        report.maxBlock = Math.max(report.maxBlock, metric.block);
        report.maxMean = Math.max(report.maxMean, metric.mean);
        report.checkedFrames++;
        filled = 0;
      }
    }
    assert.equal(filled, 0, "Incomplete decoded frame");
  }
  try {
    const [[code]] = await Promise.all([finished, read()]);
    assert.equal(code, 0, "ffmpeg could not decode the footage");
    assert.equal(report.checkedFrames, count);
    return report;
  } finally {
    child.kill();
  }
}

const temporary = await mkdtemp(join(tmpdir(), "schedule-film-"));
try {
  const frames = join(temporary, "frames");
  await mkdir(frames);
  const serveUrl = await bundle({
    entryPoint: resolve("src/index.ts"),
    enableCaching: false,
    rspack: true,
    rspackOverride: productUiConfig,
    outDir: join(temporary, "bundle"),
  });
  const chromeMode = "headless-shell";
  const composition = await selectComposition({
    id: "ScheduleIntro",
    serveUrl,
    chromeMode,
  });
  // Render at native layout size. Scaling the browser itself changes fine type
  // and FullCalendar measurements, which would obscure real export errors.
  await renderFrames({
    composition,
    serveUrl,
    chromeMode,
    frameRange: [first, first + count - 1],
    concurrency: 1,
    imageFormat: "png",
    outputDir: frames,
    onStart: () => {},
    onFrameUpdate: () => {},
  });
  const report = await compare(frames);
  await writeFile(file + ".check.json", JSON.stringify(report, null, 2));
  assert.equal(
    report.corruptedFrames.length,
    0,
    `Unexpected picture in frames ${report.corruptedFrames
      .slice(0, 10)
      .map((f) => f.frame)
      .join(", ")} (see ${file}.check.json)`,
  );
  console.log(
    `PASS: decoded and compared all ${count} frames (${first}–${first + count - 1}) to an independent render.`,
  );
} finally {
  await rm(temporary, { recursive: true, force: true });
}
