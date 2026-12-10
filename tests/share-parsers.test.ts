import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { decodeEntities, findTags } from '../src/share/html-tags.js';
import { probeImage } from '../src/share/image-probe.js';
import { imageBytes } from './helpers/share-fixtures.js';

/** The attributes of every meta tag, as plain objects, with the head flag. */
function metas(html: string): { attributes: Record<string, string>; inHead: boolean }[] {
  return findTags(html)
    .filter((tag) => tag.name === 'meta')
    .map((tag) => ({ attributes: Object.fromEntries(tag.attributes), inHead: tag.inHead }));
}

test('meta tags are read with any quoting, case and self-closing style', () => {
  const html = `<!DOCTYPE html><HTML><Head>
    <META property="og:title" content="Double">
    <meta property='og:type' content='website' />
    <meta property=og:url content=https://example.com/page/>
    <meta  NAME = "description"   CONTENT = "Spaced" >
  </head><body></body></html>`;
  assert.deepEqual(metas(html), [
    { attributes: { property: 'og:title', content: 'Double' }, inHead: true },
    { attributes: { property: 'og:type', content: 'website' }, inHead: true },
    { attributes: { property: 'og:url', content: 'https://example.com/page/' }, inHead: true },
    { attributes: { name: 'description', content: 'Spaced' }, inHead: true },
  ]);
});

test('comments, scripts and styles are skipped; title text is kept', () => {
  const html = `<head><!-- <meta property="og:title" content="commented"> -->
    <script>const fake = '<meta property="og:title" content="scripted">';</script>
    <style>/* <meta property="og:title" content="styled"> */</style>
    <title> A &amp; B </title>
    <meta property="og:title" content="real"></head>`;
  const tags = findTags(html);
  assert.deepEqual(tags.map((tag) => tag.name), ['title', 'meta']);
  assert.equal(tags[0]?.text, 'A & B');
  assert.equal(tags[1]?.attributes.get('content'), 'real');
});

test('tags after </head> or <body>, or after body content without a head, are outside the head', () => {
  assert.deepEqual(metas('<head></head><meta property="og:a" content="1">').map((tag) => tag.inHead), [false]);
  assert.deepEqual(metas('<head><body><meta property="og:a" content="1">').map((tag) => tag.inHead), [false]);
  assert.deepEqual(metas('<meta property="og:a" content="1"><div></div><meta property="og:b" content="2">').map((tag) => tag.inHead), [true, false]);
  assert.deepEqual(metas('<head><noscript><meta property="og:a" content="1"></noscript></head>').map((tag) => tag.inHead), [true]);
});

test('entities are decoded once, leaving double-encoding visible', () => {
  assert.equal(decodeEntities('Tom &amp; Jerry &#8211; &#x2014; &copy;'), 'Tom & Jerry – — &copy;');
  assert.equal(decodeEntities('&amp;amp;'), '&amp;');
  const [tag] = findTags('<meta property="og:title" content="Fish &amp;amp; Chips">');
  assert.equal(tag?.attributes.get('content'), 'Fish &amp; Chips');
});

test('broken markup does not throw', () => {
  for (const html of ['<meta property="og:title', '<', '<!--', '<title>never closed', '< meta>', '<meta =x>', '']) {
    assert.doesNotThrow(() => findTags(html));
  }
});

test('PNG, GIF and JPEG sizes come from their headers', () => {
  assert.deepEqual(probeImage(imageBytes.png(1200, 630)), { format: 'png', width: 1200, height: 630, animated: false });
  assert.deepEqual(probeImage(imageBytes.gif(320, 200, false)), { format: 'gif', width: 320, height: 200, animated: false });
  assert.equal(probeImage(imageBytes.gif(320, 200, true)).animated, true);
  assert.deepEqual(probeImage(imageBytes.jpeg(1920, 1005)), { format: 'jpeg', width: 1920, height: 1005, animated: false });
});

test('the three WebP encodings report their size', () => {
  assert.deepEqual(probeImage(imageBytes.webpLossy(1200, 630)), { format: 'webp', width: 1200, height: 630, animated: false });
  assert.deepEqual(probeImage(imageBytes.webpLossless(600, 315)), { format: 'webp', width: 600, height: 315, animated: false });
  assert.deepEqual(probeImage(imageBytes.webpExtended(4000, 2000, true)), { format: 'webp', width: 4000, height: 2000, animated: true });
});

test('AVIF uses the largest ispe box; SVG and HEIC are recognised without a size', () => {
  assert.deepEqual(probeImage(imageBytes.avif(1200, 630)), { format: 'avif', width: 1200, height: 630, animated: false });
  assert.deepEqual(probeImage(imageBytes.svg()), { format: 'svg', width: null, height: null, animated: false });
  assert.equal(probeImage(imageBytes.heic()).format, 'heic');
});

test('unknown, truncated and empty data never throw', () => {
  assert.equal(probeImage(new TextEncoder().encode('<!doctype html><p>not an image')).format, null);
  assert.equal(probeImage(new Uint8Array()).format, null);
  assert.deepEqual(probeImage(imageBytes.png(10, 10).subarray(0, 12)), { format: 'png', width: null, height: null, animated: false });
  assert.deepEqual(probeImage(imageBytes.jpeg(10, 10).subarray(0, 8)), { format: 'jpeg', width: null, height: null, animated: false });
  assert.equal(probeImage(deflateSync(Buffer.from('noise'))).format, null);
});
