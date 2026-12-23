import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const auth = resolve(process.env.SCHEDULE_AUTH_DIRECTORY || '.e2e/deps/auth');
const { checkArtifacts } = await import(pathToFileURL(join(auth, 'e2e/artifacts.mjs')).href);

test('Auth scans registered secrets in artifact paths and bytes, including report metadata', async t => {
  const directory = await mkdtemp(resolve('.e2e/auth-scan-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const report = join(directory, 'report.json');
  const proof = 'ABCD1234';
  // The Auth runtime uses framework redaction for six-digit OTPs. Do not
  // interpret ordinary durations as credentials or exempt the report from scanning.
  await writeFile(report, JSON.stringify({ durationMs: 123456 }));
  await checkArtifacts(directory, [proof]);
  const rejected = value => assert.rejects(checkArtifacts(directory, [value]), /Sensitive synthetic value/);
  await rejected('123456');
  await writeFile(report, JSON.stringify({ appLog: [{ text: `prefix${proof}suffix` }] }));
  await rejected(proof);
  await writeFile(report, '{}');
  await writeFile(join(directory, `trace-${proof}.txt`), '');
  await rejected(proof);
});
