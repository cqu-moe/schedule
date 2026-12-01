import { URL } from "node:url";
import console from "node:console";
import { format } from "prettier";
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { JSDOM } from "../../frontend/node_modules/jsdom/lib/api.js";
import { exampleMail } from "./room-change-email.mjs";
import { building, featuredCourse } from "../src/product/timetable.ts";

const target = new URL("../src/product/", import.meta.url);
await mkdir(target, { recursive: true });
const home = await readFile(
  new URL("../../frontend/src/views/Home.tsx", import.meta.url),
  "utf8",
);
const data = home.slice(
  home.indexOf("const weekdays ="),
  home.indexOf("const exampleEvents ="),
);
const start = home.indexOf("function DayAgenda()");
const end = home.indexOf("\nfunction HomeCta", start);
assert.ok(start > 0 && end > start && data.includes("const weekdays ="));
await writeFile(
  new URL("DayAgenda.tsx", target),
  await format(
    `// Generated from frontend/src/views/Home.tsx by scripts/prepare-ui.mjs.
import { useState } from 'react';
import { Button, Dialog, DialogTrigger, DialogContent, DialogTitle, DialogDescription } from '../../../frontend/node_modules/@cqu-moe/ui/dist/index.js';
import { lessons } from './timetable';
${data}
const exampleEvents = lessons.map(([name, weekday, start, end, place], index) => ({
  name,
  day: weekday - 1,
  time: start + '–' + end,
  place,
  tone: ['blue', 'apricot', 'lilac'][index % 3],
}));
export ${home.slice(start, end)}
`,
    { parser: "typescript" },
  ),
);
const { html } = exampleMail;
const { document } = new JSDOM(html).window;
const logo = await readFile(
  new URL("../../frontend/public/brand/logo.svg", import.meta.url),
  "utf8",
);
const icon = document.querySelector("img");
assert.ok(icon);
icon.outerHTML = logo.replace(
  "<svg ",
  '<svg width="32" height="32" style="display:block" ',
);
const card = document.querySelector("table.card");
assert.equal(document.querySelector("h1")?.textContent, featuredCourse.name);
assert.ok(card);
assert.deepEqual(
  Array.from(card.querySelectorAll("td.value"), (cell) => cell.textContent),
  [featuredCourse.room, featuredCourse.exampleRoom].map(
    (room) => `${building} ${room}`,
  ),
);
assert.equal(document.querySelectorAll("img").length, 0);
await writeFile(
  new URL("email.json", target),
  JSON.stringify(
    { body: document.body.innerHTML, comparison: card.outerHTML },
    null,
    2,
  ),
);
await writeFile(
  new URL("../public/email.html", import.meta.url),
  document.documentElement.outerHTML,
);
console.log("Prepared the original DayAgenda component and live email markup.");
