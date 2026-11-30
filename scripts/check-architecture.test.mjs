import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const checker = fileURLToPath(new URL('./check-architecture.mjs', import.meta.url))

test('resolved imports enforce product boundaries, direction and acyclicity', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'schedule-imports-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  async function write(file, content) {
    const target = join(directory, file)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content)
  }
  function check() {
    return spawnSync(process.execPath, [checker, '--edges'], { cwd: directory, encoding: 'utf8' })
  }
  await write('tsconfig.json', '{"compilerOptions":{"moduleResolution":"Bundler"}}')
  await write('video/tsconfig.json', '{"extends":"../tsconfig.json"}')
  await write('frontend/tsconfig.json', JSON.stringify({
    extends: '../tsconfig.json', compilerOptions: { paths: { '@/*': ['./src/*'] } },
  }))
  await write('node_modules/hono/index.d.ts', 'export declare class Hono {}')
  await write('shared/contract.ts', 'export type { Hono as Value } from "hono"')
  await write('shared/types.ts', 'import { type Hono } from "hono"; export type Value = Hono')
  await write('shared/local.ts', 'export const label = "schedule"')
  await write('shared/value.ts', 'export { label } from "./local"')
  await write('src/services/read.ts', 'export type { Value } from "../../shared/contract"')
  await write('src/routes/read.ts', 'export type { Value } from "../services/read"')
  await write('frontend/src/view.ts', 'export const view = () => import("@/payload")')
  await write('frontend/src/payload.ts', 'export type Value = import("../../shared/contract").Value')
  const allowed = check()
  assert.equal(allowed.status, 0, allowed.stderr)
  assert.match(allowed.stdout, /frontend\/src\/view\.ts -> frontend\/src\/payload\.ts/)
  assert.match(allowed.stdout, /frontend\/src\/payload\.ts -> shared\/contract\.ts/)

  await write('frontend/src/payload.ts', 'export type View = typeof import("./view")')
  await write('src/services/read.ts', 'export type { Value } from "../routes/read"')
  await write('shared/contract.ts', 'export { view } from "../frontend/src/view"')
  await write('shared/http.ts', 'import { Hono } from "hono"; export const routes = new Hono()')
  await write('shared/reexport.ts', 'export * from "hono"')
  await write('shared/lazy.ts', 'export const load = () => import("node:fs")')
  await write('shared/computed.ts', 'export const load = (name: string) => import(name)')
  await write('shared/commonjs.ts', 'export const routes = require("hono")')
  await write('src/test-utils/fixture.ts', 'export const fixture = 1')
  await write('src/services/value.ts', 'export { fixture } from "../test-utils/fixture"')
  const rejected = check()
  assert.equal(rejected.status, 1, rejected.stderr)
  assert.match(rejected.stderr, /src\/services\/read\.ts -> src\/routes\/read\.ts: lower Worker/)
  assert.match(rejected.stderr, /src\/services\/value\.ts -> src\/test-utils\/fixture\.ts: dependency is outside checked product sources/)
  assert.match(rejected.stderr, /shared\/contract\.ts -> frontend\/src\/view\.ts: product code/)
  for (const [file, dependency] of [['http', 'hono'], ['reexport', 'hono'], ['lazy', 'node:fs'], ['commonjs', 'hono']]) {
    assert.ok(rejected.stderr.includes(`shared/${file}.ts -> ${dependency}: shared runtime dependency`), rejected.stderr)
  }
  assert.match(rejected.stderr, /shared\/computed\.ts: shared runtime dependency must use a literal/)
  assert.match(rejected.stderr, /frontend\/src\/(view|payload)\.ts -> frontend\/src\/\w+\.ts -> frontend\/src\/\1\.ts/)
})
