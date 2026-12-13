import type { ImageKind } from './image-probe.js';

/**
 * Platform figures for share preview. Every figure names its source; "secondary" means no
 * official source was found, "observed" that it was measured from a real share. Verify against the source and a real share before relying on one.
 */
export const SPECS_VERIFIED_ON = '2026-12-13';

export const PLATFORM_IDS = ['facebook', 'whatsapp', 'linkedin', 'instagram', 'x'] as const;
export type PlatformId = (typeof PLATFORM_IDS)[number];

/** How a platform treats an image format. */
export type FormatSupport = 'supported' | 'first-frame' | 'unsupported' | 'undocumented';

export interface Size {
  width: number;
  height: number;
}

export interface Source {
  /** A URL, or for an observed figure where and when it was seen. */
  url: string;
  kind: 'official' | 'secondary' | 'observed';
}

/** The width:height shapes a card shows uncropped; an image outside them is cropped to the nearer end. */
export interface RatioRange {
  min: number;
  max: number;
}

export interface CardRule {
  /** Below this, no image is shown. */
  minimum: Size;
  /** At or above this (and above the minimum), the large layout; between the two, a small one. Null: always large. */
  large: Size | null;
  /** Shapes the large image may have; min equals max where the platform uses one fixed shape. */
  ratio: RatioRange;
  /** Width:height the small image is cropped to, when a small layout exists. */
  smallRatio: number | null;
  /** A tag the large layout needs; without it, the small layout with its own minimum. */
  requiresTag: { key: string; value: string; otherwise: { minimum: Size; ratio: number } } | null;
}

export interface PlatformSpec {
  id: PlatformId;
  label: string;
  /** Tag lookup order for each field; "<title>" and "description" are the HTML fallbacks. */
  titleFrom: readonly string[];
  descriptionFrom: readonly string[];
  imageFrom: readonly string[];
  /** Characters beyond which the platform's markup guidance says text is cut; null when no source gives one. */
  titleMaxChars: number | null;
  descriptionMaxChars: number | null;
  card: CardRule;
  /** Largest image, in pixels, where a source gives one. */
  maximum: Size | null;
  maxBytes: number;
  /** Bytes above which previews are reported to fail in practice, below the documented cap. */
  practicalMaxBytes: number | null;
  /** Bytes of HTML the crawler reads; tags beyond this are not seen. */
  htmlReadBytes: number | null;
  recommended: Size;
  /** Documented support; JPEG and PNG are assumed supported where a platform documents nothing. */
  formats: Partial<Record<ImageKind, FormatSupport>>;
  notes: readonly string[];
  sources: Record<string, Source>;
}

const KIB = 1024;
const MIB = KIB * KIB;
const LANDSCAPE: RatioRange = { min: 1.91, max: 1.91 };
const OG_TITLE = ['og:title', '<title>'];
const OG_DESCRIPTION = ['og:description', 'description'];
const OG_IMAGE = ['og:image'];

const FACEBOOK_IMAGES: Source = { url: 'https://developers.facebook.com/docs/sharing/webmasters/images', kind: 'official' };
const FACEBOOK_WEBMASTERS: Source = { url: 'https://developers.facebook.com/docs/sharing/webmasters', kind: 'official' };
const FACEBOOK_CRAWLER: Source = { url: 'https://developers.facebook.com/docs/sharing/webmasters/web-crawlers', kind: 'official' };
const X_LARGE_CARD: Source = { url: 'https://developer.x.com/en/docs/x-for-websites/cards/overview/summary-card-with-large-image', kind: 'official' };
const X_SUMMARY_CARD: Source = { url: 'https://developer.x.com/en/docs/x-for-websites/cards/overview/summary', kind: 'official' };
const X_MARKUP: Source = { url: 'https://developer.x.com/en/docs/x-for-websites/cards/overview/markup', kind: 'official' };
const LINKEDIN_IMAGES: Source = { url: 'https://www.linkedin.com/help/linkedin/answer/a566445', kind: 'official' };
const LINKEDIN_SHARING: Source = { url: 'https://www.linkedin.com/help/linkedin/answer/a521928', kind: 'official' };
const WHATSAPP_PREVIEWS: Source = { url: 'https://developers.facebook.com/docs/whatsapp/link-previews', kind: 'official' };
const WHATSAPP_OBSERVED: Source = { url: 'WhatsApp Web, 2026-12-13, with tools/share-test-kit', kind: 'observed' };
const FACEBOOK_OBSERVED: Source = { url: 'Facebook post on desktop web, 2026-12-13', kind: 'observed' };
const INSTAGRAM_GUIDE: Source = { url: 'https://link.boo/guides/instagram-link-preview-not-showing', kind: 'secondary' };

/** Instagram shows link cards only in DMs, from Meta's shared crawler and cache; Meta documents no layout. */
const INSTAGRAM_SPEC: PlatformSpec = {
  id: 'instagram',
  label: 'Instagram (DMs)',
  titleFrom: OG_TITLE,
  descriptionFrom: OG_DESCRIPTION,
  imageFrom: OG_IMAGE,
  titleMaxChars: null,
  descriptionMaxChars: null,
  card: { minimum: { width: 200, height: 200 }, large: null, ratio: LANDSCAPE, smallRatio: null, requiresTag: null },
  maximum: null,
  maxBytes: 8 * MIB,
  practicalMaxBytes: null,
  htmlReadBytes: MIB,
  recommended: { width: 1200, height: 630 },
  formats: { jpeg: 'supported', png: 'supported', gif: 'first-frame' },
  notes: [
    'Only DMs show a link card. Stories, captions and bio links show the link as text.',
    'Fetched by Facebook\'s crawler into the same cache: the Sharing Debugger refreshes it. Messages already sent keep their old preview.',
    'Meta documents no Instagram layout; these figures follow Facebook\'s.',
  ],
  sources: {
    crawler: FACEBOOK_CRAWLER, htmlReadBytes: FACEBOOK_CRAWLER, formats: FACEBOOK_WEBMASTERS,
    minimum: INSTAGRAM_GUIDE, maxBytes: INSTAGRAM_GUIDE, recommended: INSTAGRAM_GUIDE,
  },
};

export const PLATFORM_SPECS: Record<PlatformId, PlatformSpec> = {
  facebook: {
    id: 'facebook',
    label: 'Facebook',
    titleFrom: OG_TITLE,
    descriptionFrom: OG_DESCRIPTION,
    imageFrom: OG_IMAGE,
    titleMaxChars: null,
    descriptionMaxChars: null,
    card: { minimum: { width: 200, height: 200 }, large: { width: 600, height: 315 }, ratio: LANDSCAPE, smallRatio: 1, requiresTag: null },
    maximum: null,
    maxBytes: 8 * MIB,
    practicalMaxBytes: null,
    htmlReadBytes: MIB,
    recommended: { width: 1200, height: 630 },
    formats: { jpeg: 'supported', png: 'supported', webp: 'supported', gif: 'first-frame' },
    notes: [
      'Without og:image:width and og:image:height, the first share may show no image until the crawl finishes.',
      'Shares are cached; refresh with the Sharing Debugger after a fix.',
      'Posts show the domain and title but not the description; the Sharing Debugger does show it.',
    ],
    sources: {
      minimum: FACEBOOK_IMAGES, large: FACEBOOK_IMAGES, recommended: FACEBOOK_IMAGES, maxBytes: FACEBOOK_IMAGES,
      formats: FACEBOOK_WEBMASTERS, webp: FACEBOOK_OBSERVED, ratio: FACEBOOK_OBSERVED, htmlReadBytes: FACEBOOK_CRAWLER, userAgent: FACEBOOK_CRAWLER,
    },
  },
  x: {
    id: 'x',
    label: 'X',
    titleFrom: ['twitter:title', 'og:title'],
    descriptionFrom: ['twitter:description', 'og:description'],
    imageFrom: ['twitter:image', 'og:image'],
    titleMaxChars: 70,
    descriptionMaxChars: 200,
    card: {
      minimum: { width: 300, height: 157 }, large: null, ratio: { min: 2, max: 2 }, smallRatio: 1,
      requiresTag: { key: 'twitter:card', value: 'summary_large_image', otherwise: { minimum: { width: 144, height: 144 }, ratio: 1 } },
    },
    maximum: { width: 4096, height: 4096 },
    maxBytes: 5 * MIB,
    practicalMaxBytes: null,
    htmlReadBytes: null,
    recommended: { width: 1200, height: 600 },
    formats: { jpeg: 'supported', png: 'supported', webp: 'supported', gif: 'first-frame', svg: 'unsupported' },
    notes: [
      'twitter:card=summary_large_image gives the large card; summary, or no twitter:card, the small square card.',
      'X\'s documentation predates its current layout; the description may not be shown.',
      'Twitterbot obeys robots.txt: a page it is disallowed from gets no card.',
    ],
    sources: {
      minimum: X_LARGE_CARD, summary: X_SUMMARY_CARD, maxBytes: X_LARGE_CARD, formats: X_LARGE_CARD,
      lengths: X_MARKUP, fallbacks: X_MARKUP,
      userAgent: { url: 'https://radar.cloudflare.com/bots/directory/twitterbot', kind: 'secondary' },
    },
  },
  linkedin: {
    id: 'linkedin',
    label: 'LinkedIn',
    titleFrom: OG_TITLE,
    descriptionFrom: OG_DESCRIPTION,
    imageFrom: OG_IMAGE,
    titleMaxChars: null,
    descriptionMaxChars: null,
    card: { minimum: { width: 1, height: 1 }, large: { width: 201, height: 1 }, ratio: LANDSCAPE, smallRatio: 1, requiresTag: null },
    maximum: null,
    maxBytes: 5 * MIB,
    practicalMaxBytes: null,
    htmlReadBytes: null,
    recommended: { width: 1200, height: 627 },
    formats: { jpeg: 'supported', png: 'supported', gif: 'supported' },
    notes: [
      'Images 200 px wide or less show as a small thumbnail beside the title.',
      'Shares are cached; refresh with the Post Inspector. Only new posts change.',
    ],
    sources: {
      large: LINKEDIN_IMAGES, recommended: LINKEDIN_SHARING, maxBytes: LINKEDIN_SHARING,
      formats: { url: LINKEDIN_SHARING.url, kind: 'secondary' },
      fallbacks: { url: 'https://kinsta.com/blog/linkedin-debugger/', kind: 'secondary' },
      userAgent: { url: 'https://api.darkvisitors.com/agents/linkedinbot', kind: 'secondary' },
    },
  },
  whatsapp: {
    id: 'whatsapp',
    label: 'WhatsApp',
    titleFrom: OG_TITLE,
    descriptionFrom: OG_DESCRIPTION,
    imageFrom: OG_IMAGE,
    titleMaxChars: null,
    descriptionMaxChars: 80,
    card: { minimum: { width: 1, height: 1 }, large: { width: 300, height: 1 }, ratio: { min: 1, max: 4 }, smallRatio: 1, requiresTag: null },
    maximum: null,
    maxBytes: 600 * KIB,
    practicalMaxBytes: 300 * KIB,
    htmlReadBytes: 300 * KIB,
    recommended: { width: 1200, height: 630 },
    formats: { webp: 'supported' },
    notes: [
      'The <head> must be within the first 300 KB of the HTML.',
      'Previews are reported to fail above about 300 KB, below the documented 600 KB. WhatsApp Web showed a 360 KB image.',
      'The image keeps its own shape from 1:1 to 4:1. Below 300 px wide it is a small square thumbnail.',
    ],
    sources: {
      large: WHATSAPP_PREVIEWS, maxBytes: WHATSAPP_PREVIEWS, ratio: WHATSAPP_OBSERVED, smallRatio: WHATSAPP_OBSERVED, webp: WHATSAPP_OBSERVED,
      htmlReadBytes: WHATSAPP_PREVIEWS, userAgent: WHATSAPP_PREVIEWS, descriptionMaxChars: WHATSAPP_PREVIEWS,
    },
  },
  instagram: INSTAGRAM_SPEC,
};

export const CRAWLER_IDS = ['websnapper', 'facebookexternalhit', 'twitterbot', 'linkedinbot', 'slackbot', 'whatsapp'] as const;
export type CrawlerId = (typeof CRAWLER_IDS)[number];

/** User agents for the ua= parameter. The websnapper one is filled in with the version. */
export const CRAWLERS: Record<Exclude<CrawlerId, 'websnapper'>, { platform: string; userAgent: string }> = {
  facebookexternalhit: { platform: 'Facebook', userAgent: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)' },
  twitterbot: { platform: 'X', userAgent: 'Twitterbot/1.0' },
  linkedinbot: { platform: 'LinkedIn', userAgent: 'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)' },
  slackbot: { platform: 'Slack', userAgent: 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)' },
  whatsapp: { platform: 'WhatsApp', userAgent: 'WhatsApp/2.23.20.0 A' },
};

/** The default user agent: websnapper's own, with a link to the project. */
export function websnapperUserAgent(version: string): string {
  return `websnapper/${version} (+https://github.com/headwalluk/websnapper)`;
}
