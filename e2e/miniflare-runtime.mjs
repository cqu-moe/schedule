import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

// The pinned Auth checkout applies the generation handshake in pnpm postinstall.
const sourceHash = '2a089623a9b63317830fa28fb319d354363161a48226732dd38aa9b3045db7ff';

export function scheduleMiniflare(authDirectory) {
  const require = createRequire(join(authDirectory, 'package.json'));
  const entry = require.resolve('miniflare');
  assert.equal(require('miniflare/package.json').version, '4.20260521.0');
  assert.equal(createHash('sha256').update(readFileSync(entry)).digest('hex'), sourceHash,
    'Expected the pinned Auth Miniflare transport patch');
  return require('miniflare');
}
