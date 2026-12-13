import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { readBody } from '../src/share/node-transport.js';

const TEXT = 'websnapper '.repeat(10_000);
const ROOMY = 1024 * 1024;

test('readBody decodes a compressed body and returns plain ones as sent', async () => {
  const compressed = new PassThrough();
  compressed.end(gzipSync(TEXT));
  const decoded = await readBody(compressed, 'gzip', ROOMY, () => undefined);
  assert.equal(new TextDecoder().decode(decoded.body), TEXT);
  assert.equal(decoded.complete, true);

  const plain = new PassThrough();
  plain.end('as sent');
  assert.equal(new TextDecoder().decode((await readBody(plain, '', ROOMY, () => undefined)).body), 'as sent');
});

test('readBody stops at the byte cap, counted after decompression', async () => {
  const source = new PassThrough();
  source.end(gzipSync(TEXT));
  let stopped = false;
  const { body, complete } = await readBody(source, 'gzip', 100, () => {
    stopped = true;
  });
  assert.equal(body.byteLength, 100);
  assert.equal(complete, false);
  assert.equal(stopped, true);
});

test('readBody rejects when a compressed body breaks off, instead of waiting for the rest', { timeout: 5000 }, async () => {
  for (const reason of [undefined, new Error('socket hang up')]) {
    const source = new PassThrough();
    const keepAlive = setInterval(() => undefined, 1000);
    try {
      const reading = assert.rejects(readBody(source, 'gzip', ROOMY, () => undefined));
      source.write(gzipSync(TEXT).subarray(0, 50));
      setImmediate(() => source.destroy(reason));
      await reading;
    } finally {
      clearInterval(keepAlive);
    }
  }
});
