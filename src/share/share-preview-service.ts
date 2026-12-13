import { STATUS_CODES } from 'node:http';
import type { Config } from '../config.js';
import { ServiceError } from '../errors.js';
import type { UrlPolicy } from '../guard/url-policy.js';
import { runChecks, platformView, type Check, type CheckLevel, type ImageInspection, type Inspection } from './checks.js';
import { TransportError, type FetchResult, type ShareFetcher } from './fetcher.js';
import { findTags } from './html-tags.js';
import { PROBE_BYTES, probeImage } from './image-probe.js';
import { collectMetadata, firstValue, valuesByKey, DESCRIPTION_FIELD } from './metadata.js';
import { CRAWLERS, websnapperUserAgent, type CrawlerId } from './crawlers.js';
import { PLATFORM_IDS, PLATFORM_SPECS, type PlatformId } from './platforms/index.js';
import type { SharePreviewRequest } from './share-preview-request.js';

/** Bytes of HTML read; Facebook's crawler reads this much. */
export const PAGE_READ_BYTES = 1024 * 1024;
/** Bytes of image read; anything larger is reported as too large for every platform. */
export const IMAGE_READ_BYTES = 10 * 1024 * 1024;
const PAGE_ACCEPT = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8';
const IMAGE_ACCEPT = 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5';
const HTML_CONTENT_TYPE_PATTERN = /^\s*(text\/html|application\/xhtml\+xml)\b/i;
const CHARSET_PATTERN = /charset\s*=\s*["']?([\w.:-]+)/i;
const META_CHARSET_SNIFF_BYTES = 1024;
const DOUBLE_BYTE_ENCODINGS = new Set(['shift_jis', 'euc-jp', 'euc-kr', 'gbk', 'gb18030', 'big5']);
const NON_ASCII_PATTERN = /[^\p{ASCII}]/gu;
const FIRST_ERROR_STATUS = 400;
/** Crop ratios are reported to two decimal places. */
const RATIO_PRECISION = 100;
const REFUSAL_STATUSES = new Set([401, 403, 429]);
const EGRESS_NOTE = 'Fetched from the websnapper host. A site that treats its address specially (trusted, rate-limited or banned) '
  + 'answers it differently from the real crawlers.';

export interface PlatformReport {
  label: string;
  title: string | null;
  title_from: string | null;
  description: string | null;
  description_from: string | null;
  image_url: string | null;
  image_from: string | null;
  card: 'large' | 'small' | 'none';
  reason: string | null;
  crop: { ratio: number; axis: 'width' | 'height'; percent: number } | null;
  notes: readonly string[];
  /** When the platform's figures were last checked, and against what. */
  verified_on: string;
  verified_by: string;
}

/** The JSON body of GET /v1/share-preview. Shape: docs/api.md#get-v1share-preview */
export interface ShareReport {
  url: string;
  final_url: string;
  fetched_as: CrawlerId;
  user_agent: string;
  redirects: { url: string; status: number }[];
  status: number;
  timing_ms: number;
  content_type: string | null;
  tags: Record<string, string[]>;
  fallbacks: { title: string | null; description: string | null; canonical: string | null };
  image: {
    url: string | null;
    from: string;
    status: number | null;
    content_type: string | null;
    format: string | null;
    width: number | null;
    height: number | null;
    animated: boolean;
    bytes: number | null;
    error: string | null;
  } | null;
  checks: Check[];
  platforms: Record<PlatformId, PlatformReport>;
  summary: Record<'errors' | 'warnings' | 'infos' | 'passes', number>;
  egress: string;
}

/** Anything that can check a URL's share metadata; the HTTP layer depends only on this. */
export interface ShareChecker {
  check(request: SharePreviewRequest, signal?: AbortSignal): Promise<ShareReport>;
}

/** How many bytes text took in the page's own encoding; double-byte East Asian encodings are counted as two per character. */
function encodedLength(text: string, encoding: string): number {
  let length = text.length;
  if (encoding === 'utf-8') {
    length = Buffer.byteLength(text);
  } else if (encoding.startsWith('utf-16')) {
    length = text.length * 2;
  } else if (DOUBLE_BYTE_ENCODINGS.has(encoding)) {
    length = text.length + (text.match(NON_ASCII_PATTERN)?.length ?? 0);
  } else {
    // Single-byte encodings: one byte per character.
  }
  return length;
}

/** Decodes a page using its Content-Type charset, then a meta charset near the top, then UTF-8. */
function decodeHtml(body: Uint8Array, contentType: string | null): { html: string; encoding: string } {
  const declared = CHARSET_PATTERN.exec(contentType ?? '')?.[1]
    ?? CHARSET_PATTERN.exec(new TextDecoder('latin1').decode(body.subarray(0, META_CHARSET_SNIFF_BYTES)))?.[1];
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(declared ?? 'utf-8');
  } catch (error) {
    if (!(error instanceof RangeError)) {
      throw error;
    }
    // An unknown label: read it as UTF-8, as browsers do for most pages.
    decoder = new TextDecoder('utf-8');
  }
  return { html: decoder.decode(body), encoding: decoder.encoding };
}

/** The message for a page the target refused or failed to serve. */
function upstreamMessage(status: number, crawler: CrawlerId): string {
  const reason = STATUS_CODES[status] ?? '';
  const statusText = `${status}${reason === '' ? '' : ` ${reason}`}`;
  return crawler !== 'websnapper' && REFUSAL_STATUSES.has(status)
    ? `Refused (${statusText}) when sent as ${crawler} from a non-${CRAWLERS[crawler].platform} address. Some sites check `
      + `a crawler's IP address or reverse DNS, so the real ${CRAWLERS[crawler].platform} crawler may still get through.`
    : `Target returned ${statusText}.`;
}

/** Fetches a page and its share image, runs the checks and builds the report. Never uses Chromium. */
export class SharePreviewService implements ShareChecker {
  private readonly fetcher: ShareFetcher;
  private readonly policy: UrlPolicy;
  private readonly settings: Config['share'];
  private readonly version: string;

  constructor(fetcher: ShareFetcher, policy: UrlPolicy, settings: Config['share'], version: string) {
    this.fetcher = fetcher;
    this.policy = policy;
    this.settings = settings;
    this.version = version;
  }

  /** Checks one URL within the overall time limit. */
  async check(request: SharePreviewRequest, signal?: AbortSignal): Promise<ShareReport> {
    this.policy.refresh();
    const verdict = this.policy.evaluate(request.url.href, true);
    if (!verdict.allowed) {
      throw new ServiceError('url_blocked', verdict.reason);
    }
    const deadline = AbortSignal.timeout(this.settings.timeoutMs);
    const combined = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
    try {
      return await this.inspect(request, combined);
    } catch (error) {
      if (!(error instanceof TransportError)) {
        throw error;
      }
      throw signal?.aborted === true
        ? new ServiceError('upstream_error', 'The check was abandoned.', {}, { cause: error })
        : new ServiceError('upstream_timeout', `The check did not finish within ${this.settings.timeoutMs} ms.`, {}, { cause: error });
    }
  }

  /** The user agent for a crawler choice. */
  private userAgent(crawler: CrawlerId): string {
    return crawler === 'websnapper' ? websnapperUserAgent(this.version) : CRAWLERS[crawler].userAgent;
  }

  /** Fetches and inspects the page and its image. */
  private async inspect(request: SharePreviewRequest, signal: AbortSignal): Promise<ShareReport> {
    const userAgent = this.userAgent(request.crawler);
    const page = await this.fetcher.fetch(request.url, {
      userAgent, accept: PAGE_ACCEPT, maxBytes: PAGE_READ_BYTES, timeoutMs: this.settings.fetchTimeoutMs, signal,
    });
    const status = page.response.status;
    if (status >= FIRST_ERROR_STATUS) {
      throw new ServiceError('upstream_error', upstreamMessage(status, request.crawler), { upstreamStatus: status });
    }
    const contentType = page.response.headers['content-type'] ?? null;
    const isHtml = HTML_CONTENT_TYPE_PATTERN.test(contentType ?? '');
    const { html, encoding } = isHtml ? decodeHtml(page.response.body, contentType) : { html: '', encoding: 'utf-8' };
    const metadata = collectMetadata(html, findTags(html), (text) => encodedLength(text, encoding));
    const ogImage = firstValue(metadata, 'og:image');
    const twitterImage = firstValue(metadata, 'twitter:image');
    const imageField = ogImage === null ? 'twitter:image' : 'og:image';
    const declaredImage = ogImage ?? twitterImage;
    const inspection: Inspection = {
      page: {
        requestedUrl: request.url,
        finalUrl: page.finalUrl,
        redirects: page.redirects,
        status,
        elapsedMs: page.elapsedMs,
        contentType,
        isHtml,
        complete: page.response.complete,
        readLimitBytes: PAGE_READ_BYTES,
        lastTagByte: metadata.entries.at(-1)?.byteOffset ?? null,
      },
      metadata,
      image: declaredImage === null ? null : await this.inspectImage(imageField, declaredImage, page, userAgent, signal),
    };
    return this.report(request, userAgent, page, inspection);
  }

  /** Fetches the share image and probes it. Fetch failures become part of the result, not errors. */
  private async inspectImage(field: string, declared: string, page: FetchResult, userAgent: string, signal: AbortSignal): Promise<ImageInspection> {
    const url = URL.canParse(declared, page.finalUrl) ? new URL(declared, page.finalUrl) : null;
    const inspection: ImageInspection = {
      field, declared, url: url?.href ?? null, status: null, contentType: null, bytes: null,
      complete: true, readLimitBytes: IMAGE_READ_BYTES, probe: null, error: null,
    };
    if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
      inspection.error = `${field} is not a usable http(s) URL.`;
    } else {
      try {
        const image = await this.fetcher.fetch(url, {
          userAgent, accept: IMAGE_ACCEPT, maxBytes: IMAGE_READ_BYTES, timeoutMs: this.settings.fetchTimeoutMs, signal,
        });
        inspection.url = image.finalUrl.href;
        inspection.status = image.response.status;
        inspection.contentType = image.response.headers['content-type'] ?? null;
        inspection.bytes = image.response.body.byteLength;
        inspection.complete = image.response.complete;
        inspection.probe = probeImage(image.response.body.subarray(0, PROBE_BYTES));
        if (image.response.status >= FIRST_ERROR_STATUS) {
          inspection.error = `The image returned ${image.response.status}${STATUS_CODES[image.response.status] === undefined ? '' : ` ${STATUS_CODES[image.response.status]}`}.`;
        }
      } catch (error) {
        if (!(error instanceof ServiceError)) {
          throw error;
        }
        inspection.error = `Could not fetch the image: ${error.message}`;
      }
    }
    return inspection;
  }

  /** Builds the JSON report from an inspection. */
  private report(request: SharePreviewRequest, userAgent: string, page: FetchResult, inspection: Inspection): ShareReport {
    const checks = runChecks(inspection);
    const count = (level: CheckLevel): number => checks.filter((check) => check.level === level).length;
    const platforms = Object.fromEntries(PLATFORM_IDS.map((platform) => {
      const spec = PLATFORM_SPECS[platform];
      const view = platformView(spec, inspection);
      const crop = view.crop === null || view.ratio === null ? null : { ratio: Math.round(view.ratio * RATIO_PRECISION) / RATIO_PRECISION, ...view.crop };
      const platformReport: PlatformReport = {
        label: spec.label,
        title: view.title?.value ?? null,
        title_from: view.title?.from ?? null,
        description: view.description?.value ?? null,
        description_from: view.description?.from ?? null,
        image_url: view.image === null || !URL.canParse(view.image.value, page.finalUrl) ? null : new URL(view.image.value, page.finalUrl).href,
        image_from: view.image?.from ?? null,
        card: view.card,
        reason: view.reason,
        crop,
        notes: spec.notes,
        verified_on: spec.verified.on,
        verified_by: spec.verified.by,
      };
      return [platform, platformReport];
    })) as Record<PlatformId, PlatformReport>;
    const image = inspection.image;
    return {
      url: request.url.href,
      final_url: page.finalUrl.href,
      fetched_as: request.crawler,
      user_agent: userAgent,
      redirects: page.redirects,
      status: inspection.page.status,
      timing_ms: page.elapsedMs,
      content_type: inspection.page.contentType,
      tags: Object.fromEntries(valuesByKey(inspection.metadata)),
      fallbacks: { title: inspection.metadata.title, description: firstValue(inspection.metadata, DESCRIPTION_FIELD), canonical: inspection.metadata.canonical },
      image: image === null ? null : {
        url: image.url,
        from: image.field,
        status: image.status,
        content_type: image.contentType,
        format: image.probe?.format ?? null,
        width: image.probe?.width ?? null,
        height: image.probe?.height ?? null,
        animated: image.probe?.animated ?? false,
        bytes: image.bytes,
        error: image.error,
      },
      checks,
      platforms,
      summary: { errors: count('error'), warnings: count('warning'), infos: count('info'), passes: count('pass') },
      egress: EGRESS_NOTE,
    };
  }
}
