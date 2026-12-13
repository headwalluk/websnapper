import { KIB, OG_DESCRIPTION, OG_IMAGE, OG_TITLE, type PlatformSpec, type Source } from './platform-spec.js';

const WHATSAPP_PREVIEWS: Source = { url: 'https://developers.facebook.com/docs/whatsapp/link-previews', kind: 'official' };
const WHATSAPP_OBSERVED: Source = { url: 'WhatsApp Web and Android, 2026-12-13, with tools/share-test-kit', kind: 'observed' };

/** WhatsApp messages on the web and Android. */
export const WHATSAPP_SPEC: PlatformSpec = {
  label: 'WhatsApp',
  verified: { on: '2026-12-13', by: 'real shares' },
  titleFrom: OG_TITLE,
  descriptionFrom: OG_DESCRIPTION,
  imageFrom: OG_IMAGE,
  titleMaxChars: null,
  descriptionMaxChars: 80,
  card: { minimum: { width: 1, height: 1 }, large: { width: 300, height: 1 }, ratio: { min: 1, max: 4 }, smallRatio: 1, requiresTag: null },
  maximum: null,
  maxBytes: 600 * KIB,
  htmlReadBytes: 300 * KIB,
  recommended: { width: 1200, height: 630 },
  formats: { webp: 'supported' },
  notes: [
    'The <head> must be within the first 300 KB of the HTML.',
    'The image keeps its own shape from 1:1 to 4:1. Below 300 px wide it is a small square thumbnail.',
    'WhatsApp Web crops a tall image to a square; the Android app shows more of it, to about 0.72:1.',
  ],
  sources: {
    large: WHATSAPP_PREVIEWS, maxBytes: WHATSAPP_PREVIEWS, ratio: WHATSAPP_OBSERVED, smallRatio: WHATSAPP_OBSERVED, webp: WHATSAPP_OBSERVED,
    htmlReadBytes: WHATSAPP_PREVIEWS, userAgent: WHATSAPP_PREVIEWS, descriptionMaxChars: WHATSAPP_PREVIEWS,
  },
};
