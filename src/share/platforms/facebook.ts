import { LANDSCAPE, MIB, OG_DESCRIPTION, OG_IMAGE, OG_TITLE, type PlatformSpec, type Source } from './platform-spec.js';

const FACEBOOK_IMAGES: Source = { url: 'https://developers.facebook.com/docs/sharing/webmasters/images', kind: 'official' };
const FACEBOOK_WEBMASTERS: Source = { url: 'https://developers.facebook.com/docs/sharing/webmasters', kind: 'official' };
const FACEBOOK_CRAWLER: Source = { url: 'https://developers.facebook.com/docs/sharing/webmasters/web-crawlers', kind: 'official' };
const FACEBOOK_OBSERVED: Source = { url: 'Facebook on desktop web, 2026-12-13, with tools/share-test-kit', kind: 'observed' };

/** Facebook posts on the web. */
export const FACEBOOK_SPEC: PlatformSpec = {
  label: 'Facebook',
  verified: { on: '2026-12-13', by: 'real shares' },
  titleFrom: OG_TITLE,
  descriptionFrom: OG_DESCRIPTION,
  imageFrom: OG_IMAGE,
  titleMaxChars: null,
  descriptionMaxChars: null,
  card: { minimum: { width: 200, height: 200 }, large: { width: 500, height: 262 }, ratio: LANDSCAPE, smallRatio: 1, requiresTag: null },
  maximum: null,
  maxBytes: 8 * MIB,
  htmlReadBytes: MIB,
  recommended: { width: 1200, height: 630 },
  formats: { jpeg: 'supported', png: 'supported', webp: 'supported', gif: 'first-frame' },
  notes: [
    'Without og:image:width and og:image:height, the first share may show no image until the crawl finishes.',
    'Shares are cached; refresh with the Sharing Debugger after a fix.',
    'The large card starts between 400x210 (small) and 500x262 (large), though Meta documents 600x315. Use 600x315 or more to be safe.',
    'Posts show the description only on the small card; the Sharing Debugger shows it on the large one too.',
  ],
  sources: {
    minimum: FACEBOOK_IMAGES, large: FACEBOOK_OBSERVED, recommended: FACEBOOK_IMAGES, maxBytes: FACEBOOK_IMAGES,
    formats: FACEBOOK_WEBMASTERS, webp: FACEBOOK_OBSERVED, ratio: FACEBOOK_OBSERVED, htmlReadBytes: FACEBOOK_CRAWLER, userAgent: FACEBOOK_CRAWLER,
  },
};
