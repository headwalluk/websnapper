import { MIB, type PlatformSpec, type Source } from './platform-spec.js';

const X_LARGE_CARD: Source = { url: 'https://developer.x.com/en/docs/x-for-websites/cards/overview/summary-card-with-large-image', kind: 'official' };
const X_SUMMARY_CARD: Source = { url: 'https://developer.x.com/en/docs/x-for-websites/cards/overview/summary', kind: 'official' };
const X_MARKUP: Source = { url: 'https://developer.x.com/en/docs/x-for-websites/cards/overview/markup', kind: 'official' };

/** X cards, from X's documentation only; nobody has compared them with real posts. */
export const X_SPEC: PlatformSpec = {
  label: 'X',
  verified: { on: '2026-12-10', by: 'documentation' },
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
};
