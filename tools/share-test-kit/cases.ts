import { escapeHtml } from '../../src/http/responses.js';

export type KitImageFormat = 'png' | 'jpeg' | 'webp' | 'svg';

export interface KitImage {
  width: number;
  height: number;
  format: KitImageFormat;
  /** Grow the file (with noise) to at least this many bytes. */
  targetBytes?: number;
}

export interface KitCase {
  slug: string;
  /** What the case tests, shown on the page and in the predictions. */
  purpose: string;
  /** Background colour of the test image, so cases are easy to tell apart in screenshots. */
  colour: string;
  image: KitImage | null;
  /** og:image as a relative URL. */
  relativeImage?: boolean;
  /** Leave out og:image:width and og:image:height. */
  omitDimensions?: boolean;
  /** Put the social tags in <body>. */
  tagsInBody?: boolean;
  /** Bytes of script before the social tags. */
  paddingBytes?: number;
  /** No OpenGraph or Twitter tags at all: only <title> and the meta description. */
  noSocialTags?: boolean;
  /** Leave out the robots noindex tag every other page has. */
  indexable?: boolean;
}

const KIB = 1024;
const SITE_NAME = 'websnapper share tests';
/** Fixed seed, so regenerated images are byte-for-byte the same. */
const NOISE_SEED = 20261210;
const WIDE = { width: 1200, height: 630 };

/** The test cases, each sitting on one threshold that matters for Facebook, WhatsApp or LinkedIn. */
export const KIT_CASES: readonly KitCase[] = [
  { slug: '01-baseline', purpose: 'Every tag right, a 1200x630 JPEG: the large card everywhere', colour: '#2563eb', image: { ...WIDE, format: 'jpeg' } },
  { slug: '02-facebook-just-large', purpose: '600x315, exactly Facebook\'s large-image threshold', colour: '#16a34a', image: { width: 600, height: 315, format: 'png' } },
  { slug: '03-facebook-just-small', purpose: '599x314, one pixel under Facebook\'s large threshold: expect a small image', colour: '#65a30d', image: { width: 599, height: 314, format: 'png' } },
  { slug: '04-tiny', purpose: '199x199, under Facebook\'s 200x200 minimum and WhatsApp\'s 300 px width: expect no image there; LinkedIn thumbnail', colour: '#dc2626', image: { width: 199, height: 199, format: 'png' } },
  { slug: '05-whatsapp-just-narrow', purpose: '299x200, one pixel under WhatsApp\'s 300 px minimum width', colour: '#ea580c', image: { width: 299, height: 200, format: 'png' } },
  { slug: '06-whatsapp-just-wide-enough', purpose: '300x200, exactly WhatsApp\'s minimum width', colour: '#d97706', image: { width: 300, height: 200, format: 'png' } },
  { slug: '07-square', purpose: '1080x1080 square: how much does each landscape card crop?', colour: '#7c3aed', image: { width: 1080, height: 1080, format: 'jpeg' } },
  { slug: '08-portrait', purpose: '630x1200 portrait: heavy crop in landscape cards', colour: '#9333ea', image: { width: 630, height: 1200, format: 'jpeg' } },
  { slug: '09-too-wide', purpose: '2000x480 (4.17:1), past WhatsApp\'s 4:1 limit', colour: '#0891b2', image: { width: 2000, height: 480, format: 'jpeg' } },
  { slug: '10-webp', purpose: '1200x630 WebP: format support (Facebook and LinkedIn don\'t document it)', colour: '#0d9488', image: { ...WIDE, format: 'webp' } },
  { slug: '11-svg', purpose: '1200x630 SVG: format support', colour: '#0f766e', image: { ...WIDE, format: 'svg' } },
  { slug: '12-whatsapp-350kb', purpose: '1200x630 JPEG over 300 KB: WhatsApp is reported to fail above about 300 KB', colour: '#be185d', image: { ...WIDE, format: 'jpeg', targetBytes: 350 * KIB } },
  { slug: '13-whatsapp-700kb', purpose: '1200x630 JPEG over 600 KB, WhatsApp\'s documented limit', colour: '#9d174d', image: { ...WIDE, format: 'jpeg', targetBytes: 700 * KIB } },
  { slug: '14-no-dimensions', purpose: 'No og:image:width/height: Facebook may show no image on the first share', colour: '#4f46e5', image: { ...WIDE, format: 'jpeg' }, omitDimensions: true },
  { slug: '15-tags-after-350kb', purpose: 'Social tags after 350 KB of HTML: past WhatsApp\'s 300 KB read', colour: '#475569', image: { ...WIDE, format: 'jpeg' }, paddingBytes: 350 * KIB },
  { slug: '16-tags-in-body', purpose: 'Social tags in <body>, not <head>', colour: '#64748b', image: { ...WIDE, format: 'jpeg' }, tagsInBody: true },
  { slug: '17-relative-image', purpose: 'og:image as a relative URL', colour: '#78716c', image: { ...WIDE, format: 'jpeg' }, relativeImage: true },
  { slug: '18-no-social-tags', purpose: 'No OpenGraph tags: only <title> and the meta description', colour: '#a8a29e', image: null, noSocialTags: true },
  { slug: '19-indexable', purpose: 'The same as 01 but without the robots noindex tag: does LinkedIn fetch the image now?', colour: '#1d4ed8', image: { ...WIDE, format: 'jpeg' }, indexable: true },
  { slug: '20-facebook-400', purpose: '400x210: Facebook\'s large card starts somewhere between 299 and 599 px wide', colour: '#4d7c0f', image: { width: 400, height: 210, format: 'png' } },
  { slug: '21-facebook-500', purpose: '500x262: Facebook\'s large card starts somewhere between 299 and 599 px wide', colour: '#3f6212', image: { width: 500, height: 262, format: 'png' } },
];

/** File name of a case's image. */
export function imageFileName(image: KitImage): string {
  return `card.${image.format === 'jpeg' ? 'jpg' : image.format}`;
}

/** The title a case's page declares. */
export function caseTitle(kitCase: KitCase): string {
  return `websnapper test ${kitCase.slug}`;
}

/** The social tags for a case, as HTML. */
function socialTags(kitCase: KitCase, pageUrl: string): string {
  const image = kitCase.image;
  const imageUrl = image === null ? null : kitCase.relativeImage === true ? imageFileName(image) : new URL(imageFileName(image), pageUrl).href;
  const tags: [string, string][] = [
    ['og:title', caseTitle(kitCase)],
    ['og:description', kitCase.purpose],
    ['og:url', pageUrl],
    ['og:type', 'website'],
    ['og:site_name', SITE_NAME],
  ];
  if (image !== null && imageUrl !== null) {
    tags.push(['og:image', imageUrl]);
    if (kitCase.omitDimensions !== true) {
      tags.push(['og:image:width', String(image.width)], ['og:image:height', String(image.height)]);
    }
    tags.push(['og:image:alt', `Test image ${image.width}x${image.height} ${image.format.toUpperCase()}`]);
  }
  const lines = tags.map(([property, content]) => `<meta property="${property}" content="${escapeHtml(content)}">`);
  lines.push('<meta name="twitter:card" content="summary_large_image">');
  return lines.join('\n  ');
}

/** The HTML page for a case. */
export function casePage(kitCase: KitCase, pageUrl: string): string {
  const tags = kitCase.noSocialTags === true ? '' : socialTags(kitCase, pageUrl);
  const padding = kitCase.paddingBytes === undefined ? '' : `<script>/*${'x'.repeat(kitCase.paddingBytes)}*/</script>\n  `;
  const headTags = kitCase.tagsInBody === true ? '' : tags;
  const bodyTags = kitCase.tagsInBody === true ? tags : '';
  const robotsTag = kitCase.indexable === true ? '' : '  <meta name="robots" content="noindex">\n';
  const image = kitCase.image;
  const imageHtml = image === null ? '<p>No image.</p>' : `<img src="${imageFileName(image)}" width="${Math.min(image.width, 600)}" alt="">`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
${robotsTag}  <title>${escapeHtml(caseTitle(kitCase))}</title>
  <meta name="description" content="${escapeHtml(kitCase.purpose)}">
  ${padding}${headTags}
</head>
<body>
  ${bodyTags}
  <h1>${escapeHtml(caseTitle(kitCase))}</h1>
  <p>${escapeHtml(kitCase.purpose)}</p>
  ${imageHtml}
  <p><a href="../">All cases</a></p>
</body>
</html>
`;
}

/** The index page listing every case. */
export function indexPage(): string {
  const items = KIT_CASES.map((kitCase) => `<li><a href="${kitCase.slug}/">${kitCase.slug}</a>: ${escapeHtml(kitCase.purpose)}</li>`);
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="robots" content="noindex"><title>${SITE_NAME}</title></head>
<body>
  <h1>${SITE_NAME}</h1>
  <p>Pages for comparing websnapper's share-preview predictions with what each platform shows.</p>
  <ol>
    ${items.join('\n    ')}
  </ol>
</body>
</html>
`;
}

/** The HTML drawn into a test image: a label, a border, and the centred 1.91:1 and 1:1 crops outlined. */
export function imageMarkup(kitCase: KitCase, image: KitImage, noiseOpacity: number): string {
  const landscape = cropBox(image.width, image.height, 1.91);
  const square = cropBox(image.width, image.height, 1);
  const label = `${kitCase.slug.slice(0, 2)}  ${image.width}x${image.height} ${image.format.toUpperCase()}`;
  const fontPx = Math.max(10, Math.round(Math.min(image.width, image.height) / 9));
  const borderPx = Math.max(2, Math.round(fontPx / 6));
  const noise = noiseOpacity <= 0 ? '' : `<canvas id="noise" width="${image.width}" height="${image.height}" style="opacity:${noiseOpacity}"></canvas>
<script>
{
  const context = document.getElementById('noise').getContext('2d');
  const pixels = context.createImageData(${image.width}, ${image.height});
  let seed = ${NOISE_SEED};
  for (let index = 0; index < pixels.data.length; index += 1) {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    pixels.data[index] = index % 4 === 3 ? 255 : (seed >>> 16) & 255;
  }
  context.putImageData(pixels, 0, 0);
}
</script>`;
  return `<!doctype html><html><head><style>
  html, body { margin: 0; width: ${image.width}px; height: ${image.height}px; overflow: hidden; }
  body { background: ${kitCase.colour}; position: relative; font: bold ${fontPx}px sans-serif; color: #fff; }
  #noise { position: absolute; inset: 0; width: 100%; height: 100%; }
  .frame { position: absolute; inset: 0; border: ${borderPx}px solid #fff; }
  .crop { position: absolute; border: 2px dashed; }
  .landscape { border-color: #fde047; }
  .square { border-color: #000; }
  .cross { position: absolute; left: 50%; top: 50%; width: 24px; height: 24px; margin: -12px; border-radius: 50%; border: 3px solid #fff; }
  .label { position: absolute; left: 0; right: 0; top: 50%; transform: translateY(-50%); text-align: center; text-shadow: 0 2px 4px #000; }
  .corner { position: absolute; font-size: ${Math.max(8, Math.round(fontPx / 3))}px; margin: ${borderPx}px; padding: 4px 8px; }
</style></head><body>
  ${noise}
  <div class="crop landscape" style="left:${landscape.left}px;top:${landscape.top}px;width:${landscape.width}px;height:${landscape.height}px"></div>
  <div class="crop square" style="left:${square.left}px;top:${square.top}px;width:${square.width}px;height:${square.height}px"></div>
  <div class="frame"></div>
  <div class="cross"></div>
  <div class="label">${escapeHtml(label)}</div>
  <div class="corner" style="left:0;top:0">TL</div><div class="corner" style="right:0;top:0">TR</div>
  <div class="corner" style="left:0;bottom:0">BL</div><div class="corner" style="right:0;bottom:0">BR</div>
</body></html>`;
}

/** The largest centred box of the given ratio inside an image. */
function cropBox(width: number, height: number, ratio: number): { left: number; top: number; width: number; height: number } {
  const boxWidth = Math.min(width, Math.round(height * ratio));
  const boxHeight = Math.min(height, Math.round(width / ratio));
  return { left: Math.round((width - boxWidth) / 2), top: Math.round((height - boxHeight) / 2), width: boxWidth, height: boxHeight };
}

/** An SVG version of the test image, with the same frame, label and crop outlines. */
export function svgImage(kitCase: KitCase, image: KitImage): string {
  const landscape = cropBox(image.width, image.height, 1.91);
  const square = cropBox(image.width, image.height, 1);
  const fontPx = Math.round(Math.min(image.width, image.height) / 9);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${image.width}" height="${image.height}" viewBox="0 0 ${image.width} ${image.height}">
  <rect width="100%" height="100%" fill="${kitCase.colour}"/>
  <rect x="${landscape.left}" y="${landscape.top}" width="${landscape.width}" height="${landscape.height}" fill="none" stroke="#fde047" stroke-width="2" stroke-dasharray="8 6"/>
  <rect x="${square.left}" y="${square.top}" width="${square.width}" height="${square.height}" fill="none" stroke="#000" stroke-width="2" stroke-dasharray="8 6"/>
  <rect x="4" y="4" width="${image.width - 8}" height="${image.height - 8}" fill="none" stroke="#fff" stroke-width="8"/>
  <text x="50%" y="50%" fill="#fff" font-family="sans-serif" font-weight="bold" font-size="${fontPx}" text-anchor="middle" dominant-baseline="middle">${kitCase.slug.slice(0, 2)}  ${image.width}x${image.height} SVG</text>
</svg>
`;
}
