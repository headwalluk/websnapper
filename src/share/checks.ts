import { IMAGE_MIME_TYPES, type ImageProbe } from './image-probe.js';
import { DESCRIPTION_FIELD, firstValue, metadataWithin, resolveField, valuesOf, type PageMetadata } from './metadata.js';
import { PLATFORM_IDS, PLATFORM_SPECS, type PlatformId } from './platforms/index.js';
import { KIB, type FormatSupport, type PlatformSpec, type RatioRange, type Size } from './platforms/platform-spec.js';

export const CHECK_LEVELS = ['error', 'warning', 'info', 'pass'] as const;
export type CheckLevel = (typeof CHECK_LEVELS)[number];
export type CheckGroup = 'fetch' | 'core' | 'twitter' | 'image';

/** Every check ID and its group. IDs are a public contract: docs/api.md lists them. */
export const CHECK_GROUPS = {
  'page-https': 'fetch',
  'page-redirects': 'fetch',
  'page-html': 'fetch',
  'page-speed': 'fetch',
  'page-size': 'fetch',
  'og-title': 'core',
  'title-length': 'core',
  'og-description': 'core',
  'description-length': 'core',
  'og-image': 'core',
  'og-url': 'core',
  'og-type': 'core',
  'og-site-name': 'core',
  'og-image-dimensions': 'core',
  'og-image-alt': 'core',
  'duplicate-tags': 'core',
  'property-attribute': 'core',
  'tags-in-head': 'core',
  'image-url': 'core',
  'text-encoding': 'core',
  'twitter-card': 'twitter',
  'twitter-image': 'twitter',
  'image-fetch': 'image',
  'image-type': 'image',
  'image-format': 'image',
  'image-minimum': 'image',
  'image-maximum': 'image',
  'image-recommended': 'image',
  'image-file-size': 'image',
  'image-declared-size': 'image',
  'image-mixed-content': 'image',
} as const satisfies Record<string, CheckGroup>;
export type CheckId = keyof typeof CHECK_GROUPS;

export interface Check {
  id: CheckId;
  group: CheckGroup;
  level: CheckLevel;
  message: string;
  value?: string;
  platforms?: PlatformId[];
}

export interface PageInspection {
  requestedUrl: URL;
  finalUrl: URL;
  redirects: { url: string; status: number }[];
  status: number;
  elapsedMs: number;
  contentType: string | null;
  isHtml: boolean;
  /** False when the body was cut off at readLimitBytes. */
  complete: boolean;
  readLimitBytes: number;
  /** Byte offset where the last social tag starts; null when there are none. */
  lastTagByte: number | null;
}

export interface ImageInspection {
  /** The tag the image URL came from. */
  field: string;
  declared: string;
  /** The absolute URL fetched; null when the declared value isn't a usable URL. */
  url: string | null;
  status: number | null;
  contentType: string | null;
  bytes: number | null;
  /** False when the image was larger than the fetch cap. */
  complete: boolean;
  readLimitBytes: number;
  probe: ImageProbe | null;
  /** Why the image could not be fetched, when it couldn't. */
  error: string | null;
}

export interface Inspection {
  page: PageInspection;
  metadata: PageMetadata;
  image: ImageInspection | null;
}

export type CardKind = 'large' | 'small' | 'none';

export interface PlatformView {
  title: { value: string; from: string } | null;
  description: { value: string; from: string } | null;
  image: { value: string; from: string } | null;
  card: CardKind;
  /** Why the card has no image, or what is assumed. */
  reason: string | null;
  /** Width:height the image is cropped to in this card. */
  ratio: number | null;
  minimum: Size;
  crop: { axis: 'width' | 'height'; percent: number } | null;
  formatSupport: FormatSupport | null;
  /** Whether the probed image is the one this platform uses. */
  imageChecked: boolean;
}

const SLOW_RESPONSE_MS = 3000;
/** Formats every platform takes, assumed where a platform documents none. */
const BASELINE_FORMATS = new Set(['jpeg', 'png']);
const REDIRECT_WARNING_HOPS = 2;
/** Crops up to this share of an edge pass as "about the right ratio". */
const CROP_TOLERANCE_PERCENT = 5;
const PERCENT = 100;
const TWITTER_CARD_TYPES = new Set(['summary', 'summary_large_image', 'app', 'player']);
/** Keys that may legitimately repeat: arrays in the OpenGraph protocol. */
const REPEATABLE_PREFIXES = ['og:image', 'og:video', 'og:audio', 'og:locale:alternate', 'article:tag', 'article:author'];
const STILL_ENCODED_PATTERN = /&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/i;
const MARKUP_PATTERN = /<\/?[a-z][^>]*>/i;
const TEXT_FIELDS = ['og:title', 'og:description', 'twitter:title', 'twitter:description'];
const MIME_ALIASES: Record<string, string> = { 'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg', 'image/vnd.microsoft.icon': 'image/x-icon' };

/** Formats a byte count for messages. */
function sizeText(bytes: number): string {
  return bytes >= KIB * KIB ? `${(bytes / KIB / KIB).toFixed(1)} MB` : `${Math.round(bytes / KIB)} KB`;
}

/** Names a minimum size for messages; a height of 1 means only the width matters. */
function sizeName(size: Size): string {
  return size.height === 1 ? `${size.width} px wide` : `${size.width}x${size.height}`;
}

/** The shape a card gives an image: its own when the range allows it, otherwise the nearer end. */
function shapeWithin(range: RatioRange, width: number, height: number): number {
  return Math.min(range.max, Math.max(range.min, width / height));
}

/** Whether the image is over the platform's file-size limit, or over the fetch cap. */
function isTooHeavy(spec: PlatformSpec, image: ImageInspection): boolean {
  return !image.complete || (image.bytes ?? 0) > spec.maxBytes;
}

/** How much of the image a card of the given ratio crops away, and from which edge. */
export function cropFor(width: number, height: number, ratio: number): PlatformView['crop'] {
  const imageRatio = width / height;
  const percent = imageRatio > ratio ? (1 - ratio / imageRatio) * PERCENT : (1 - imageRatio / ratio) * PERCENT;
  return { axis: imageRatio > ratio ? 'width' : 'height', percent: Math.round(percent * 10) / 10 };
}

/** Works out what a platform would show for this page: fields, card layout and crop. */
export function platformView(spec: PlatformSpec, inspection: Inspection): PlatformView {
  const { image } = inspection;
  const metadata = spec.htmlReadBytes === null ? inspection.metadata : metadataWithin(inspection.metadata, spec.htmlReadBytes);
  const resolvedImage = resolveField(metadata, spec.imageFrom);
  const imageChecked = image !== null && resolvedImage !== null && resolvedImage.value === image.declared;
  const probe = imageChecked ? image.probe : null;
  const rule = spec.card;
  const needsTag = rule.requiresTag !== null && firstValue(metadata, rule.requiresTag.key)?.toLowerCase() !== rule.requiresTag.value;
  const layout: 'large' | 'small' = needsTag ? 'small' : 'large';
  let minimum = needsTag && rule.requiresTag !== null ? rule.requiresTag.otherwise.minimum : rule.minimum;
  const formatSupport = probe?.format === null || probe === null ? null
    : spec.formats[probe.format] ?? (BASELINE_FORMATS.has(probe.format) ? 'supported' : 'undocumented');
  let card: CardKind = layout;
  let reason: string | null = null;
  const width = probe?.width ?? null;
  const height = probe?.height ?? null;
  let ratio: number | null = null;
  if (needsTag && rule.requiresTag !== null) {
    ratio = rule.requiresTag.otherwise.ratio;
  } else if (width !== null && height !== null) {
    ratio = shapeWithin(rule.ratio, width, height);
  } else {
    // The shape depends on an image size nobody knows.
  }
  if (resolvedImage === null) {
    card = 'none';
    reason = spec.htmlReadBytes !== null && resolveField(inspection.metadata, spec.imageFrom) !== null
      ? `The image tag is past the first ${sizeText(spec.htmlReadBytes)} of HTML, which is all ${spec.label} reads.`
      : `No ${spec.imageFrom.join(' or ')}.`;
  } else if (!imageChecked) {
    reason = `${resolvedImage.from} was not fetched; the card assumes it is usable.`;
  } else if (image.error !== null || probe === null || probe.format === null) {
    card = 'none';
    reason = 'The image could not be used.';
  } else if (formatSupport === 'unsupported') {
    card = 'none';
    reason = `${spec.label} does not support ${probe.format.toUpperCase()}.`;
  } else if (isTooHeavy(spec, image)) {
    card = 'none';
    reason = `The image file is over ${spec.label}'s ${sizeText(spec.maxBytes)} limit.`;
  } else if (width === null || height === null) {
    reason = 'The image size is unknown; the card assumes it is large enough.';
  } else if (width < minimum.width || height < minimum.height) {
    card = 'none';
    reason = `${width}x${height} is below ${spec.label}'s minimum of ${sizeName(minimum)}.`;
  } else if (layout === 'large' && rule.large !== null && (width < rule.large.width || height < rule.large.height)) {
    card = 'small';
    ratio = rule.smallRatio ?? ratio;
    minimum = rule.minimum;
    reason = `Below ${sizeName(rule.large)}, so ${spec.label} shows a small image.`;
  } else if (needsTag && rule.requiresTag !== null) {
    reason = `Without ${rule.requiresTag.key}=${rule.requiresTag.value}, ${spec.label} shows the small card.`;
  } else {
    // Large enough for the layout chosen.
  }
  const crop = card !== 'none' && width !== null && height !== null && ratio !== null ? cropFor(width, height, ratio) : null;
  return {
    title: resolveField(metadata, spec.titleFrom),
    description: resolveField(metadata, spec.descriptionFrom),
    image: resolvedImage,
    card,
    reason,
    ratio: card === 'none' ? null : ratio,
    minimum,
    crop,
    formatSupport,
    imageChecked,
  };
}

/** Builds checks, keeping per-platform results apart and merging the platforms that pass. */
class CheckList {
  readonly checks: Check[] = [];

  /** Adds a page-wide result. */
  add(id: CheckId, level: CheckLevel, message: string, value?: string): void {
    this.checks.push({ id, group: CHECK_GROUPS[id], level, message, ...(value === undefined ? {} : { value }) });
  }

  /** Runs a per-platform evaluation: one entry per finding, one merged entry for the passes. */
  perPlatform(id: CheckId, passMessage: string, evaluate: (spec: PlatformSpec) => { level: CheckLevel; message: string } | null): void {
    const passing: PlatformId[] = [];
    for (const platform of PLATFORM_IDS) {
      const finding = evaluate(PLATFORM_SPECS[platform]);
      if (finding === null) {
        passing.push(platform);
      } else {
        this.checks.push({ id, group: CHECK_GROUPS[id], level: finding.level, message: finding.message, platforms: [platform] });
      }
    }
    if (passing.length > 0) {
      this.checks.push({ id, group: CHECK_GROUPS[id], level: 'pass', message: passMessage, platforms: passing });
    }
  }
}

/** Checks on how the page itself was fetched. */
function pageChecks(list: CheckList, page: PageInspection): void {
  list.add('page-https', page.finalUrl.protocol === 'https:' ? 'pass' : 'warning',
    page.finalUrl.protocol === 'https:' ? 'Served over HTTPS.' : 'Served over plain HTTP.');
  const hops = page.redirects.length;
  let redirectLevel: CheckLevel = 'pass';
  if (hops > REDIRECT_WARNING_HOPS) {
    redirectLevel = 'warning';
  } else if (hops > 0) {
    redirectLevel = 'info';
  } else {
    // No redirects.
  }
  list.add('page-redirects', redirectLevel, hops === 0 ? 'No redirects.' : `${hops} redirect(s) before the page.`,
    hops === 0 ? undefined : [...page.redirects.map((redirect) => `${redirect.status} ${redirect.url}`), page.finalUrl.href].join(' -> '));
  list.add('page-html', page.isHtml ? 'pass' : 'error',
    page.isHtml ? 'The page is HTML.' : 'The page is not served as HTML, so crawlers read no tags from it.', page.contentType ?? '(none)');
  list.add('page-speed', page.elapsedMs > SLOW_RESPONSE_MS ? 'warning' : 'pass',
    page.elapsedMs > SLOW_RESPONSE_MS ? `Took ${page.elapsedMs} ms; slow pages can time out for crawlers.` : `Answered in ${page.elapsedMs} ms.`);
  if (!page.complete) {
    list.add('page-size', 'info', `Only the first ${sizeText(page.readLimitBytes)} of the page was read.`);
  }
  const lastTag = page.lastTagByte;
  list.perPlatform('page-size', 'Every social tag is within what the crawler reads.', (spec) => (
    spec.htmlReadBytes !== null && lastTag !== null && lastTag > spec.htmlReadBytes
      ? { level: 'error', message: `The last social tag starts ${sizeText(lastTag)} into the HTML; ${spec.label} reads only the first ${sizeText(spec.htmlReadBytes)}.` }
      : null
  ));
}

/** Checks on the presence, placement and form of the tags. */
function tagChecks(list: CheckList, metadata: PageMetadata, page: PageInspection): void {
  const has = (key: string): boolean => firstValue(metadata, key) !== null;
  list.add('og-title', has('og:title') ? 'pass' : 'error',
    has('og:title') ? 'og:title is set.' : 'No og:title. Platforms fall back to <title>, or show nothing.', metadata.title ?? undefined);
  list.perPlatform('title-length', 'The title fits.', (spec) => {
    const title = resolveField(metadata, spec.titleFrom);
    return spec.titleMaxChars !== null && title !== null && title.value.length > spec.titleMaxChars
      ? { level: 'warning', message: `${spec.label} cuts titles at ${spec.titleMaxChars} characters; this one has ${title.value.length}.` }
      : null;
  });
  const description = firstValue(metadata, DESCRIPTION_FIELD);
  list.add('og-description', has('og:description') ? 'pass' : 'warning',
    has('og:description') ? 'og:description is set.' : 'No og:description.', description ?? undefined);
  list.perPlatform('description-length', 'The description fits.', (spec) => {
    const text = resolveField(metadata, spec.descriptionFrom);
    return spec.descriptionMaxChars !== null && text !== null && text.value.length > spec.descriptionMaxChars
      ? { level: 'warning', message: `${spec.label} suggests at most ${spec.descriptionMaxChars} characters; this has ${text.value.length}.` }
      : null;
  });
  const twitterImage = firstValue(metadata, 'twitter:image');
  list.add('og-image', has('og:image') ? 'pass' : 'error', has('og:image') ? 'og:image is set.'
    : `No og:image.${twitterImage === null ? '' : ' Only X will use twitter:image.'}`);
  ogUrlCheck(list, metadata, page.finalUrl);
  list.add('og-type', has('og:type') ? 'pass' : 'warning', has('og:type') ? 'og:type is set.' : 'No og:type; "website" is assumed.');
  list.add('og-site-name', has('og:site_name') ? 'pass' : 'warning', has('og:site_name') ? 'og:site_name is set.' : 'No og:site_name.');
  if (has('og:image')) {
    const declared = has('og:image:width') && has('og:image:height');
    list.add('og-image-dimensions', declared ? 'pass' : 'warning', declared ? 'og:image:width and og:image:height are set.'
      : 'No og:image:width and og:image:height; Facebook may show no image on the first share.');
    list.add('og-image-alt', has('og:image:alt') ? 'pass' : 'info', has('og:image:alt') ? 'og:image:alt is set.' : 'No og:image:alt.');
  }
  duplicateChecks(list, metadata);
  const misnamed = metadata.entries.filter((entry) => entry.key.startsWith('og:') && entry.attribute === 'name');
  list.add('property-attribute', misnamed.length === 0 ? 'pass' : 'warning',
    misnamed.length === 0 ? 'og:* tags use property=.' : 'Some og:* tags use name= instead of property=; some crawlers ignore them.',
    misnamed.length === 0 ? undefined : [...new Set(misnamed.map((entry) => entry.key))].join(', '));
  const outside = metadata.entries.filter((entry) => !entry.inHead);
  list.add('tags-in-head', outside.length === 0 ? 'pass' : 'warning',
    outside.length === 0 ? 'Every tag is in <head>.' : 'Some tags are outside <head>; crawlers may ignore them.',
    outside.length === 0 ? undefined : [...new Set(outside.map((entry) => entry.key))].join(', '));
  imageUrlCheck(list, metadata);
  const encoded = TEXT_FIELDS.filter((key) => valuesOf(metadata, key).some((value) => STILL_ENCODED_PATTERN.test(value) || MARKUP_PATTERN.test(value)));
  list.add('text-encoding', encoded.length === 0 ? 'pass' : 'warning', encoded.length === 0 ? 'Text values are clean.'
    : 'Double-encoded entities or HTML markup in text values; they show literally.', encoded.length === 0 ? undefined : encoded.join(', '));
}

/** og:url must be absolute and agree with the canonical link. */
function ogUrlCheck(list: CheckList, metadata: PageMetadata, finalUrl: URL): void {
  const ogUrl = firstValue(metadata, 'og:url');
  const canonical = metadata.canonical !== null && URL.canParse(metadata.canonical, finalUrl) ? new URL(metadata.canonical, finalUrl).href : null;
  if (ogUrl === null) {
    list.add('og-url', 'warning', 'No og:url.');
  } else if (!URL.canParse(ogUrl)) {
    list.add('og-url', 'warning', 'og:url is not an absolute URL.', ogUrl);
  } else if (canonical !== null && new URL(ogUrl).href !== canonical) {
    list.add('og-url', 'warning', 'og:url differs from <link rel="canonical">; shares may be counted against two URLs.', `${ogUrl} vs ${canonical}`);
  } else {
    list.add('og-url', 'pass', 'og:url is absolute and agrees with the canonical link.', ogUrl);
  }
}

/** Repeated single-value tags: differing values are a warning, identical ones a note. */
function duplicateChecks(list: CheckList, metadata: PageMetadata): void {
  const keys = [...new Set(metadata.entries.map((entry) => entry.key))]
    .filter((key) => !REPEATABLE_PREFIXES.some((prefix) => key === prefix || key.startsWith(`${prefix}:`)));
  const repeated = keys.filter((key) => valuesOf(metadata, key).length > 1);
  const conflicting = repeated.filter((key) => new Set(valuesOf(metadata, key)).size > 1);
  if (conflicting.length > 0) {
    list.add('duplicate-tags', 'warning', 'Tags repeated with different values; crawlers use the first.', conflicting.join(', '));
  } else if (repeated.length > 0) {
    list.add('duplicate-tags', 'info', 'Tags repeated with the same value.', repeated.join(', '));
  } else {
    list.add('duplicate-tags', 'pass', 'No repeated tags.');
  }
}

/** og:image must be an absolute URL. */
function imageUrlCheck(list: CheckList, metadata: PageMetadata): void {
  const declared = firstValue(metadata, 'og:image');
  if (declared === null) {
    return;
  }
  if (declared.startsWith('//')) {
    list.add('image-url', 'warning', 'og:image is protocol-relative; give the scheme.', declared);
  } else if (!URL.canParse(declared)) {
    list.add('image-url', 'error', 'og:image is a relative URL; crawlers need an absolute one.', declared);
  } else {
    list.add('image-url', 'pass', 'og:image is an absolute URL.', declared);
  }
}

/** twitter:card and twitter:image. */
function twitterChecks(list: CheckList, metadata: PageMetadata): void {
  const card = firstValue(metadata, 'twitter:card');
  if (card === null) {
    list.add('twitter-card', 'warning', 'No twitter:card; X shows at most the small summary card.');
  } else if (!TWITTER_CARD_TYPES.has(card.toLowerCase())) {
    list.add('twitter-card', 'warning', 'twitter:card is not a card type X knows.', card);
  } else {
    list.add('twitter-card', 'pass', 'twitter:card is valid.', card);
  }
  const twitterImage = firstValue(metadata, 'twitter:image');
  const ogImage = firstValue(metadata, 'og:image');
  if (twitterImage !== null && ogImage !== null && twitterImage !== ogImage) {
    list.add('twitter-image', 'info', 'twitter:image differs from og:image; X uses it, and only og:image was checked.', twitterImage);
  }
}

/** Checks on the fetched image: whether it arrived, then what it is. */
function imageChecks(list: CheckList, inspection: Inspection, image: ImageInspection): void {
  if (image.url === null || image.error !== null) {
    list.add('image-fetch', 'error', image.error ?? `${image.field} is not a usable URL.`, image.declared);
  } else {
    list.add('image-fetch', 'pass', `Fetched (${image.status ?? '?'}).`, image.url);
    const probe = image.probe;
    if (probe?.format === null || probe === null) {
      list.add('image-type', 'error', 'Not a recognised image format.', image.contentType ?? '(no Content-Type)');
    } else {
      probedImageChecks(list, inspection, image, image.url, probe);
    }
  }
}

/** Checks on a recognised image, per platform where the rules differ. */
function probedImageChecks(list: CheckList, inspection: Inspection, image: ImageInspection, imageUrl: string, probe: ImageProbe): void {
  const format = probe.format ?? 'unknown';
  const servedAs = (image.contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const agrees = (MIME_ALIASES[servedAs] ?? servedAs) === (probe.format === null ? '' : IMAGE_MIME_TYPES[probe.format]);
  list.add('image-type', agrees ? 'pass' : 'warning', agrees ? `${format.toUpperCase()}, served as ${servedAs}.`
    : `The bytes are ${format.toUpperCase()} but it is served as "${servedAs || '(none)'}".`, `${format} / ${servedAs || '(none)'}`);
  const views = new Map(PLATFORM_IDS.map((platform) => [PLATFORM_SPECS[platform], platformView(PLATFORM_SPECS[platform], inspection)]));
  const viewOf = (spec: PlatformSpec): PlatformView | undefined => {
    const view = views.get(spec);
    return view?.imageChecked === true ? view : undefined;
  };
  list.perPlatform('image-format', `${format.toUpperCase()} is accepted.`, (spec) => formatFinding(spec, viewOf(spec), probe));
  list.perPlatform('image-minimum', 'Large enough to show.', (spec) => {
    const view = viewOf(spec);
    return view !== undefined && view.card === 'none' && view.formatSupport !== 'unsupported' && !isTooHeavy(spec, image) && view.reason !== null
      ? { level: 'error', message: view.reason }
      : null;
  });
  list.perPlatform('image-maximum', 'Within the largest size accepted.', (spec) => (
    spec.maximum !== null && viewOf(spec) !== undefined && probe.width !== null && probe.height !== null
      && (probe.width > spec.maximum.width || probe.height > spec.maximum.height)
      ? { level: 'warning', message: `${probe.width}x${probe.height} is over ${spec.label}'s maximum of ${spec.maximum.width}x${spec.maximum.height}.` }
      : null
  ));
  list.perPlatform('image-recommended', 'The recommended size and ratio.', (spec) => recommendedFinding(spec, viewOf(spec), probe));
  fileSizeCheck(list, image);
  if (image.field === 'og:image') {
    declaredSizeCheck(list, inspection.metadata, probe);
  }
  const mixed = inspection.page.finalUrl.protocol === 'https:' && new URL(imageUrl).protocol === 'http:';
  list.add('image-mixed-content', mixed ? 'warning' : 'pass', mixed ? 'A plain-HTTP image on an HTTPS page.' : 'The image scheme suits the page.');
}

/** How a platform treats the image's format. */
function formatFinding(spec: PlatformSpec, view: PlatformView | undefined, probe: ImageProbe): { level: CheckLevel; message: string } | null {
  const format = (probe.format ?? '').toUpperCase();
  let finding: { level: CheckLevel; message: string } | null = null;
  if (view === undefined) {
    finding = null;
  } else if (view.formatSupport === 'unsupported') {
    finding = { level: 'error', message: `${spec.label} does not accept ${format}.` };
  } else if (view.formatSupport === 'undocumented') {
    finding = { level: 'warning', message: `${spec.label} does not document ${format} support; JPEG or PNG is safe.` };
  } else if (view.formatSupport === 'first-frame' && probe.animated) {
    finding = { level: 'info', message: `${spec.label} shows only the first frame of an animated ${format}.` };
  } else {
    // Supported.
  }
  return finding;
}

/** Below the recommended size, or cropped noticeably by the card's ratio. */
function recommendedFinding(spec: PlatformSpec, view: PlatformView | undefined, probe: ImageProbe): { level: CheckLevel; message: string } | null {
  if (view === undefined || view.card === 'none' || probe.width === null || probe.height === null) {
    return null;
  }
  const problems: string[] = [];
  if (view.card === 'large' && (probe.width < spec.recommended.width || probe.height < spec.recommended.height)) {
    problems.push(`smaller than the recommended ${spec.recommended.width}x${spec.recommended.height}`);
  }
  if (view.card === 'small' && spec.card.large !== null) {
    problems.push(`below ${sizeName(spec.card.large)}, so it shows as a small thumbnail`);
  }
  if (view.crop !== null && view.crop.percent > CROP_TOLERANCE_PERCENT) {
    problems.push(`${view.crop.percent}% of the ${view.crop.axis} is cropped`);
  }
  return problems.length === 0 ? null : { level: 'warning', message: `${spec.label}: ${problems.join('; ')}.` };
}

/** File size against each platform's cap. */
function fileSizeCheck(list: CheckList, image: ImageInspection): void {
  const bytes = image.bytes ?? 0;
  if (!image.complete) {
    list.add('image-file-size', 'error', `Larger than ${sizeText(image.readLimitBytes)}; no platform will use it.`);
  } else {
    list.perPlatform('image-file-size', `${sizeText(bytes)} is within the limit.`, (spec) => {
      let finding: { level: CheckLevel; message: string } | null = null;
      if (bytes > spec.maxBytes) {
        finding = { level: 'error', message: `${sizeText(bytes)} is over ${spec.label}'s ${sizeText(spec.maxBytes)} limit.` };
      }
      return finding;
    });
  }
}

/** og:image:width and og:image:height against the real pixel size, when both are declared. */
function declaredSizeCheck(list: CheckList, metadata: PageMetadata, probe: ImageProbe): void {
  const width = Number(firstValue(metadata, 'og:image:width') ?? Number.NaN);
  const height = Number(firstValue(metadata, 'og:image:height') ?? Number.NaN);
  if (Number.isNaN(width) || Number.isNaN(height) || probe.width === null || probe.height === null) {
    return;
  }
  const agrees = width === probe.width && height === probe.height;
  list.add('image-declared-size', agrees ? 'pass' : 'warning', agrees ? 'og:image:width and og:image:height match the image.'
    : `Declared ${width}x${height}, but the image is ${probe.width}x${probe.height}.`);
}

/** Runs every check that applies to the inspection. */
export function runChecks(inspection: Inspection): Check[] {
  const list = new CheckList();
  pageChecks(list, inspection.page);
  if (inspection.page.isHtml) {
    tagChecks(list, inspection.metadata, inspection.page);
    twitterChecks(list, inspection.metadata);
    if (inspection.image !== null) {
      imageChecks(list, inspection, inspection.image);
    }
  }
  return list.checks;
}
