import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ServiceError } from '../src/errors.js';
import { UrlPolicy } from '../src/guard/url-policy.js';
import type { Check } from '../src/share/checks.js';
import { ShareFetcher, TransportError, type HopRequest, type HopResponse, type ResolvedAddress, type Transport } from '../src/share/fetcher.js';
import { parseSharePreviewRequest } from '../src/share/share-preview-request.js';
import { SharePreviewService, type ShareReport } from '../src/share/share-preview-service.js';
import { imageBytes } from './helpers/share-fixtures.js';
import { testConfig } from './helpers/fixtures.js';

const PUBLIC_ADDRESS: ResolvedAddress = { address: '93.184.215.14', family: 4 };
const KIB = 1024;

interface FakeResponse {
  status?: number;
  headers?: Record<string, string>;
  body?: Uint8Array | string;
}

/** A fake web: URL to response, or a function of the request. Records every request. */
class FakeWeb {
  readonly requests: HopRequest[] = [];
  readonly addresses = new Map<string, ResolvedAddress[]>();
  private readonly routes = new Map<string, FakeResponse | ((request: HopRequest) => FakeResponse | Promise<FakeResponse>)>();

  /** Serves a URL. */
  on(url: string, response: FakeResponse | ((request: HopRequest) => FakeResponse | Promise<FakeResponse>)): this {
    this.routes.set(url, response);
    return this;
  }

  /** The transport: answers from the routes, cutting bodies at maxBytes like the real one. */
  readonly transport: Transport = async (request) => {
    this.requests.push(request);
    const route = this.routes.get(request.url.href);
    if (route === undefined) {
      throw new TransportError('connect', `connect ECONNREFUSED (${request.url.href})`);
    }
    const answer = typeof route === 'function' ? await route(request) : route;
    const body = typeof answer.body === 'string' ? new TextEncoder().encode(answer.body) : answer.body ?? new Uint8Array();
    const complete = body.byteLength <= request.maxBytes;
    const response: HopResponse = {
      status: answer.status ?? 200,
      headers: Object.fromEntries(Object.entries(answer.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value])),
      body: complete ? body : body.subarray(0, request.maxBytes),
      complete,
    };
    return response;
  };

  /** The resolver: configured answers, or one public address. */
  readonly resolver = async (hostname: string): Promise<ResolvedAddress[]> => this.addresses.get(hostname) ?? [PUBLIC_ADDRESS];
}

const HTML = { 'Content-Type': 'text/html; charset=utf-8' };
const PNG = { 'Content-Type': 'image/png' };

/** A page with the given head markup. */
function page(head: string, body = ''): FakeResponse {
  return { headers: HTML, body: `<!doctype html><html><head>${head}</head><body>${body}</body></html>` };
}

/** A complete, correct set of tags around an image URL. */
function goodHead(image = 'https://cdn.example.com/card.png', extra = ''): string {
  return `<title>Example page</title>
    <link rel="canonical" href="https://example.com/">
    <meta property="og:title" content="Example page">
    <meta property="og:description" content="A short description.">
    <meta property="og:url" content="https://example.com/">
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="Example">
    <meta property="og:image" content="${image}">
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta property="og:image:alt" content="A card">
    <meta name="twitter:card" content="summary_large_image">${extra}`;
}

/** Builds the service over a fake web. */
function serviceFor(web: FakeWeb, options: { blockPrivate?: boolean; policy?: UrlPolicy; settings?: Record<string, string> } = {}): SharePreviewService {
  const policy = options.policy ?? new UrlPolicy('open', 'all', () => [], () => 1);
  const settings = testConfig(options.settings).share;
  return new SharePreviewService(new ShareFetcher(web.transport, web.resolver, policy, options.blockPrivate ?? true), policy, settings, '9.9.9');
}

/** Checks a URL through a fresh service. */
async function check(web: FakeWeb, query: string, options: Parameters<typeof serviceFor>[1] = {}): Promise<ShareReport> {
  return serviceFor(web, options).check(parseSharePreviewRequest(new URLSearchParams(query)));
}

/** The levels a check ID reported, keyed by platform ("*" for page-wide entries). */
function levels(report: ShareReport, id: Check['id']): Record<string, string> {
  const result: Record<string, string> = {};
  for (const entry of report.checks.filter((candidate) => candidate.id === id)) {
    for (const platform of entry.platforms ?? ['*']) {
      result[platform] = entry.level;
    }
  }
  return result;
}

/** Asserts a check ID reported a level, page-wide or for one platform. */
function assertLevel(report: ShareReport, id: Check['id'], level: string, platform = '*'): void {
  assert.equal(levels(report, id)[platform], level, `${id} for ${platform}: ${JSON.stringify(report.checks.filter((entry) => entry.id === id))}`);
}

/** Asserts that a promise rejects with a ServiceError of the given code, returning it. */
async function rejectsWith(promise: Promise<unknown>, code: ServiceError['code']): Promise<ServiceError> {
  let caught: unknown = null;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof ServiceError, `expected a ServiceError, got ${String(caught)}`);
  assert.equal(caught.code, code, caught.message);
  return caught;
}

test('a well-tagged page with a 1200x630 PNG has no errors or warnings', async () => {
  const web = new FakeWeb()
    .on('https://example.com/', page(goodHead()))
    .on('https://cdn.example.com/card.png', { headers: PNG, body: imageBytes.png(1200, 630) });
  const report = await check(web, 'url=https://example.com/');
  assert.deepEqual(report.checks.filter((entry) => entry.level === 'error' || entry.level === 'warning'), []);
  assert.equal(report.summary.errors, 0);
  assert.equal(report.image?.format, 'png');
  assert.equal(report.platforms.facebook.card, 'large');
  assert.equal(report.platforms.x.card, 'large');
  assert.equal(report.platforms.x.title_from, 'og:title');
  assert.equal(report.platforms.facebook.crop?.axis, 'height');
  assert.equal(report.user_agent, 'websnapper/9.9.9 (+https://github.com/headwalluk/websnapper)');
  assert.deepEqual(report.tags['og:title'], ['Example page']);
});

test('a page with only a <title> reports the missing tags and the fallback', async () => {
  const web = new FakeWeb().on('https://example.com/', page('<title>Just a title</title><meta name="description" content="Plain.">'));
  const report = await check(web, 'url=https://example.com/');
  assertLevel(report, 'og-title', 'error');
  assert.equal(report.checks.find((entry) => entry.id === 'og-title')?.value, 'Just a title');
  assertLevel(report, 'og-image', 'error');
  assertLevel(report, 'og-description', 'warning');
  assertLevel(report, 'twitter-card', 'warning');
  assert.equal(report.image, null);
  assert.equal(report.platforms.facebook.title_from, '<title>');
  assert.equal(report.platforms.facebook.description_from, 'description');
  assert.equal(report.platforms.facebook.card, 'none');
});

test('duplicates, name= for og:*, tags in <body> and double encoding are flagged', async () => {
  const web = new FakeWeb()
    .on('https://example.com/', page(
      `${goodHead()}<meta property="og:title" content="Another title"><meta name="og:type" content="article">`,
      '<meta property="og:locale" content="en_GB"><meta property="og:description" content="Fish &amp;amp; chips">',
    ))
    .on('https://cdn.example.com/card.png', { headers: PNG, body: imageBytes.png(1200, 630) });
  const report = await check(web, 'url=https://example.com/');
  assertLevel(report, 'duplicate-tags', 'warning');
  assert.match(report.checks.find((entry) => entry.id === 'duplicate-tags')?.value ?? '', /og:title/);
  assertLevel(report, 'property-attribute', 'warning');
  assertLevel(report, 'tags-in-head', 'warning');
  assert.equal(report.checks.find((entry) => entry.id === 'tags-in-head')?.value, 'og:locale, og:description');
  assertLevel(report, 'text-encoding', 'warning');
  assert.equal(report.platforms.facebook.title, 'Example page');
});

test('a relative og:image is an error, but is still fetched against the page URL', async () => {
  const web = new FakeWeb()
    .on('https://example.com/blog/post', page(goodHead('card.png')))
    .on('https://example.com/blog/card.png', { headers: PNG, body: imageBytes.png(1200, 630) });
  const report = await check(web, 'url=https://example.com/blog/post');
  assertLevel(report, 'image-url', 'error');
  assertLevel(report, 'image-fetch', 'pass');
  assert.equal(report.image?.url, 'https://example.com/blog/card.png');
});

test('format support differs per platform: WebP, SVG and animated GIF', async () => {
  const webp = await check(new FakeWeb()
    .on('https://example.com/', page(goodHead('https://example.com/card.webp')))
    .on('https://example.com/card.webp', { headers: { 'Content-Type': 'image/webp' }, body: imageBytes.webpLossy(1200, 630) }), 'url=https://example.com/');
  assertLevel(webp, 'image-format', 'pass', 'facebook');
  assertLevel(webp, 'image-format', 'pass', 'whatsapp');
  assertLevel(webp, 'image-format', 'pass', 'x');

  const svg = await check(new FakeWeb()
    .on('https://example.com/', page(goodHead('https://example.com/card.svg')))
    .on('https://example.com/card.svg', { headers: { 'Content-Type': 'image/svg+xml' }, body: imageBytes.svg() }), 'url=https://example.com/');
  assertLevel(svg, 'image-format', 'error', 'x');
  assertLevel(svg, 'image-format', 'warning', 'facebook');
  assert.equal(svg.platforms.x.card, 'none');

  const gif = await check(new FakeWeb()
    .on('https://example.com/', page(goodHead('https://example.com/card.gif')))
    .on('https://example.com/card.gif', { headers: { 'Content-Type': 'image/gif' }, body: imageBytes.gif(1200, 630, true) }), 'url=https://example.com/');
  assertLevel(gif, 'image-format', 'info', 'facebook');
  assertLevel(gif, 'image-format', 'info', 'x');
});

test('size rules: too small, square, very large, too wide', async () => {
  const sized = (width: number, height: number): Promise<ShareReport> => check(new FakeWeb()
    .on('https://example.com/', page(goodHead()))
    .on('https://cdn.example.com/card.png', { headers: PNG, body: imageBytes.png(width, height) }), 'url=https://example.com/');

  const tiny = await sized(150, 150);
  assertLevel(tiny, 'image-minimum', 'error', 'facebook');
  assert.equal(tiny.platforms.whatsapp.card, 'small');
  assertLevel(tiny, 'image-recommended', 'warning', 'whatsapp');

  const small = await sized(400, 300);
  assert.equal(small.platforms.facebook.card, 'small');
  assert.equal((await sized(400, 210)).platforms.facebook.card, 'small');
  assert.equal((await sized(500, 262)).platforms.facebook.card, 'large');

  const square = await sized(5000, 5000);
  assertLevel(square, 'image-maximum', 'warning', 'x');
  assertLevel(square, 'image-recommended', 'warning', 'facebook');
  assert.deepEqual(square.platforms.facebook.crop, { ratio: 1.91, axis: 'height', percent: 47.6 });
  assertLevel(square, 'image-declared-size', 'warning');

  const banner = await sized(2500, 500);
  assert.deepEqual(banner.platforms.whatsapp.crop, { ratio: 4, axis: 'width', percent: 20 });
  assert.equal(banner.platforms.facebook.crop?.axis, 'width');
});

test('WhatsApp keeps the image\'s own shape from 1:1 to 4:1, and shows a thumbnail below 300 px', async () => {
  const whatsapp = async (width: number, height: number): Promise<ShareReport['platforms']['whatsapp']> => {
    const report = await check(new FakeWeb()
      .on('https://example.com/', page(goodHead()))
      .on('https://cdn.example.com/card.png', { headers: PNG, body: imageBytes.png(width, height) }), 'url=https://example.com/');
    return report.platforms.whatsapp;
  };
  const wide = await whatsapp(1200, 630);
  assert.equal(wide.card, 'large');
  assert.equal(wide.crop?.percent, 0);
  assert.equal((await whatsapp(1080, 1080)).crop?.percent, 0);
  assert.deepEqual((await whatsapp(630, 1200)).crop, { ratio: 1, axis: 'height', percent: 47.5 });
  assert.equal((await whatsapp(300, 200)).card, 'large');
  const narrow = await whatsapp(299, 200);
  assert.equal(narrow.card, 'small');
  assert.equal(narrow.crop?.ratio, 1);
  assert.match(narrow.reason ?? '', /Below 300 px wide/);
});

test('X needs summary_large_image for the large card', async () => {
  const head = goodHead().replace('<meta name="twitter:card" content="summary_large_image">', '');
  const report = await check(new FakeWeb()
    .on('https://example.com/', page(head))
    .on('https://cdn.example.com/card.png', { headers: PNG, body: imageBytes.png(1200, 630) }), 'url=https://example.com/');
  assert.equal(report.platforms.x.card, 'small');
  assert.equal(report.platforms.x.crop?.ratio, 1);
});

test('file size: over the read cap, over WhatsApp\'s limit, and under it', async () => {
  const withBytes = (bytes: number): Promise<ShareReport> => {
    const body = new Uint8Array(bytes);
    body.set(imageBytes.png(1200, 630));
    return check(new FakeWeb()
      .on('https://example.com/', page(goodHead()))
      .on('https://cdn.example.com/card.png', { headers: PNG, body }), 'url=https://example.com/');
  };
  assertLevel(await withBytes(12 * KIB * KIB), 'image-file-size', 'error');
  const big = await withBytes(700 * KIB);
  assertLevel(big, 'image-file-size', 'error', 'whatsapp');
  assertLevel(big, 'image-file-size', 'pass', 'facebook');
  assert.equal(big.platforms.whatsapp.card, 'none');
  assertLevel(big, 'image-minimum', 'pass', 'whatsapp');
  assert.equal(big.platforms.facebook.card, 'large');
  assertLevel(await withBytes(400 * KIB), 'image-file-size', 'pass', 'whatsapp');
});

test('image problems are findings, not errors: 404, wrong Content-Type, not an image, mixed content', async () => {
  const missing = await check(new FakeWeb()
    .on('https://example.com/', page(goodHead()))
    .on('https://cdn.example.com/card.png', { status: 404, body: 'nope' }), 'url=https://example.com/');
  assertLevel(missing, 'image-fetch', 'error');
  assert.match(missing.image?.error ?? '', /404 Not Found/);

  const mislabelled = await check(new FakeWeb()
    .on('https://example.com/', page(goodHead()))
    .on('https://cdn.example.com/card.png', { headers: { 'Content-Type': 'image/jpeg' }, body: imageBytes.png(1200, 630) }), 'url=https://example.com/');
  assertLevel(mislabelled, 'image-type', 'warning');

  const notImage = await check(new FakeWeb()
    .on('https://example.com/', page(goodHead()))
    .on('https://cdn.example.com/card.png', { headers: HTML, body: '<h1>Soft 404</h1>' }), 'url=https://example.com/');
  assertLevel(notImage, 'image-type', 'error');

  const mixed = await check(new FakeWeb()
    .on('https://example.com/', page(goodHead('http://cdn.example.com/card.png')))
    .on('http://cdn.example.com/card.png', { headers: PNG, body: imageBytes.png(1200, 630) }), 'url=https://example.com/');
  assertLevel(mixed, 'image-mixed-content', 'warning');
});

test('redirects are followed manually and reported', async () => {
  const web = new FakeWeb()
    .on('http://example.com/', { status: 301, headers: { Location: 'https://example.com/' } })
    .on('https://example.com/', { status: 302, headers: { Location: '/home' } })
    .on('https://example.com/home', { status: 307, headers: { Location: 'https://www.example.com/home' } })
    .on('https://www.example.com/home', page(goodHead()))
    .on('https://cdn.example.com/card.png', { headers: PNG, body: imageBytes.png(1200, 630) });
  const report = await check(web, 'url=http://example.com/');
  assert.equal(report.final_url, 'https://www.example.com/home');
  assert.deepEqual(report.redirects.map((redirect) => redirect.status), [301, 302, 307]);
  assertLevel(report, 'page-redirects', 'warning');
});

test('too many redirects, a redirect into the LAN, and a private DNS answer are refused', async () => {
  const loop = new FakeWeb();
  for (let hop = 0; hop < 7; hop += 1) {
    loop.on(`https://example.com/${hop}`, { status: 302, headers: { Location: `/${hop + 1}` } });
  }
  await rejectsWith(check(loop, 'url=https://example.com/0'), 'upstream_error');

  const intoLan = new FakeWeb().on('https://example.com/', { status: 302, headers: { Location: 'http://127.0.0.1:8490/health' } });
  const refused = await rejectsWith(check(intoLan, 'url=https://example.com/'), 'url_blocked');
  assert.match(refused.message, /127\.0\.0\.1, a private or reserved address/);
  assert.equal(intoLan.requests.length, 1);

  const rebound = new FakeWeb().on('https://evil.example/', page(goodHead()));
  rebound.addresses.set('evil.example', [PUBLIC_ADDRESS, { address: '::ffff:192.168.1.1', family: 6 }]);
  await rejectsWith(check(rebound, 'url=https://evil.example/'), 'url_blocked');
  assert.equal(rebound.requests.length, 0);
});

test('the fetcher connects to the address it vetted, and the guard can be turned off', async () => {
  const web = new FakeWeb().on('https://example.com/', page('<title>x</title>'));
  await check(web, 'url=https://example.com/');
  assert.deepEqual(web.requests[0]?.address, PUBLIC_ADDRESS);

  const lan = new FakeWeb().on('http://nas.lan/', page('<title>nas</title>'));
  lan.addresses.set('nas.lan', [{ address: '192.168.1.20', family: 4 }]);
  await rejectsWith(check(lan, 'url=http://nas.lan/'), 'url_blocked');
  const allowed = await check(lan, 'url=http://nas.lan/', { blockPrivate: false });
  assert.equal(allowed.fallbacks.title, 'nas');
  assert.equal(lan.requests.at(-1)?.address, null);
});

test('the URL policy applies to every hop and to the image', async () => {
  const policy = new UrlPolicy('block-list', 'all', () => [{ id: 7, pattern: 'blocked\\.example', note: '', createdAt: 0 }], () => 1);
  policy.refresh();
  const web = new FakeWeb()
    .on('https://example.com/', { status: 301, headers: { Location: 'https://blocked.example/' } })
    .on('https://example.com/page', page(goodHead('https://blocked.example/card.png')));
  await rejectsWith(check(web, 'url=https://example.com/', { policy }), 'url_blocked');
  const report = await check(web, 'url=https://example.com/page', { policy });
  assertLevel(report, 'image-fetch', 'error');
  assert.match(report.image?.error ?? '', /Blocked by rule 7/);
});

test('a crawler refused by user agent gets the crawler wording; errors are 502', async () => {
  const web = new FakeWeb().on('https://example.com/', (request) => (
    request.headers['User-Agent']?.startsWith('Twitterbot') === true ? { status: 403, body: 'no bots' } : page(goodHead())
  ));
  const refused = await rejectsWith(check(web, 'url=https://example.com/&ua=twitterbot'), 'upstream_error');
  assert.equal(refused.details.upstreamStatus, 403);
  assert.match(refused.message, /Refused \(403 Forbidden\) when sent as twitterbot from a non-X address/);

  const broken = new FakeWeb().on('https://example.com/', { status: 500, body: 'oops' });
  const failed = await rejectsWith(check(broken, 'url=https://example.com/'), 'upstream_error');
  assert.equal(failed.message, 'Target returned 500 Internal Server Error.');
  await rejectsWith(check(new FakeWeb(), 'url=https://example.com/'), 'upstream_error');
});

test('a page that never answers times out', async () => {
  const web = new FakeWeb().on('https://example.com/', (request) => new Promise((unusedResolve, reject) => {
    // AbortSignal.timeout doesn't keep the process alive; a real request's socket would.
    const keepAlive = setInterval(() => undefined, 1000);
    request.signal.addEventListener('abort', () => {
      clearInterval(keepAlive);
      reject(new TransportError('aborted', 'aborted'));
    }, { once: true });
  }));
  const settings = { WEBSNAPPER_SHARE_FETCH_TIMEOUT_MS: '500', WEBSNAPPER_SHARE_TIMEOUT_MS: '1000' };
  await rejectsWith(check(web, 'url=https://example.com/', { settings }), 'upstream_timeout');
});

test('a non-HTML page and tags past WhatsApp\'s 300 KB are reported', async () => {
  const json = await check(new FakeWeb().on('https://example.com/', { headers: { 'Content-Type': 'application/json' }, body: '{}' }), 'url=https://example.com/');
  assertLevel(json, 'page-html', 'error');
  assert.equal(json.checks.some((entry) => entry.id === 'og-title'), false);

  const padding = `<script>${'x'.repeat(400 * KIB)}</script>`;
  const late = await check(new FakeWeb()
    .on('https://example.com/', page(`${padding}${goodHead()}`))
    .on('https://cdn.example.com/card.png', { headers: PNG, body: imageBytes.png(1200, 630) }), 'url=https://example.com/');
  assertLevel(late, 'page-size', 'error', 'whatsapp');
  assertLevel(late, 'page-size', 'pass', 'facebook');
  assert.equal(late.platforms.whatsapp.card, 'none');
  assert.match(late.platforms.whatsapp.reason ?? '', /past the first 300 KB/);
  assert.equal(late.platforms.whatsapp.title, null);
  assert.equal(late.platforms.facebook.card, 'large');

  const split = await check(new FakeWeb()
    .on('https://example.com/', page(`<title>Early title</title>${padding}${goodHead()}`))
    .on('https://cdn.example.com/card.png', { headers: PNG, body: imageBytes.png(1200, 630) }), 'url=https://example.com/');
  assert.equal(split.platforms.whatsapp.title, 'Early title');
});

test('a DNS lookup that never answers is cut off by the time limit', async () => {
  const web = Object.assign(new FakeWeb(), { resolver: () => new Promise<ResolvedAddress[]>(() => undefined) });
  // Keeps the process alive as a real lookup would.
  const keepAlive = setInterval(() => undefined, 1000);
  const settings = { WEBSNAPPER_SHARE_FETCH_TIMEOUT_MS: '500', WEBSNAPPER_SHARE_TIMEOUT_MS: '1000' };
  try {
    const failed = await rejectsWith(check(web, 'url=https://example.com/', { settings }), 'upstream_timeout');
    assert.match(failed.message, /did not resolve within 500 ms/);
  } finally {
    clearInterval(keepAlive);
  }
});

test('thousands of distinct or repeated tags are handled in linear time', async () => {
  const TAG_COUNT = 25_000;
  const distinct = Array.from({ length: TAG_COUNT }, (unusedValue, index) => `<meta name="og:${index}" content="">`).join('');
  const repeated = '<meta name="og:a" content="">'.repeat(TAG_COUNT);
  for (const head of [distinct, repeated]) {
    const startedAt = performance.now();
    await check(new FakeWeb().on('https://example.com/', page(head)), 'url=https://example.com/');
    assert.ok(performance.now() - startedAt < 1000, `took ${Math.round(performance.now() - startedAt)} ms`);
  }
});

test('read limits count bytes in the page\'s own encoding', async () => {
  const accents = 250 * KIB;
  const head = new TextEncoder().encode(goodHead());
  const body = new Uint8Array(accents + 12 + head.byteLength + 8);
  body.set(new TextEncoder().encode('<!--'), 0);
  body.fill(0xe9, 4, 4 + accents);
  body.set(new TextEncoder().encode('-->'), 4 + accents);
  body.set(head, 12 + accents);
  const report = await check(new FakeWeb()
    .on('https://example.com/', { headers: { 'Content-Type': 'text/html; charset=windows-1252' }, body })
    .on('https://cdn.example.com/card.png', { headers: PNG, body: imageBytes.png(1200, 630) }), 'url=https://example.com/');
  assert.equal(report.platforms.whatsapp.card, 'large');
});

test('a page in another charset is decoded', async () => {
  const latin1 = Uint8Array.from([...new TextEncoder().encode('<head><meta property="og:title" content="Caf'), 0xe9, ...new TextEncoder().encode('"></head>')]);
  const report = await check(new FakeWeb().on('https://example.com/', { headers: { 'Content-Type': 'text/html; charset=iso-8859-1' }, body: latin1 }), 'url=https://example.com/');
  assert.equal(report.platforms.facebook.title, 'Café');
});

test('request parameters are validated together', () => {
  assert.equal(parseSharePreviewRequest(new URLSearchParams('url=https://example.com/')).crawler, 'websnapper');
  assert.throws(() => parseSharePreviewRequest(new URLSearchParams('url=ftp://example.com/&ua=googlebot&format=png')), (error: unknown) => {
    assert.ok(error instanceof ServiceError);
    for (const fragment of ['Unknown parameter "format"', 'http or https', 'ua must be one of']) {
      assert.ok(error.message.includes(fragment), `missing "${fragment}" in: ${error.message}`);
    }
    return true;
  });
});
