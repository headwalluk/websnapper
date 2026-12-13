import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from 'puppeteer-core';
import { BrowserHost } from '../../src/browser/browser-host.js';
import { parseArgs, stringFlag } from '../../src/cli/args.js';
import { loadConfigFromEnvironment, type Config } from '../../src/config.js';
import { createLogger, type Logger } from '../../src/logger.js';
import { createSharePreviewService, createUrlPolicy } from '../../src/runtime.js';
import { PLATFORM_IDS, PLATFORM_SPECS } from '../../src/share/platforms/index.js';
import { parseSharePreviewRequest } from '../../src/share/share-preview-request.js';
import type { ShareReport } from '../../src/share/share-preview-service.js';
import { openDatabase } from '../../src/store/database.js';
import { caseTitle, casePage, imageFileName, imageMarkup, indexPage, KIT_CASES, svgImage, type KitCase, type KitImage } from './cases.js';

const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ENV_FILE_PATH = join(PROJECT_ROOT, '.env');
const USAGE = `Usage:
  npm run share-test-kit -- generate --base-url <https://host/path/> --out <directory>
  npm run share-test-kit -- predict --base-url <https://host/path/> --out <file.md>`;
/** Noise strengths tried in turn until a JPEG can reach its target size. */
const NOISE_OPACITIES = [0.35, 0.7, 1];
const MIN_QUALITY = 30;
const MAX_QUALITY = 100;
const DEFAULT_QUALITY = 85;
/** Crawlers such as Twitterbot obey robots.txt. It only counts when served from the host's root. */
const ROBOTS_TXT = 'User-agent: LinkedInBot\nAllow: /\n\nUser-agent: *\nAllow: /\n';

/** Renders one test image with Chromium, at its exact pixel size. */
async function renderImage(page: Page, kitCase: KitCase, image: KitImage, noiseOpacity: number, quality: number): Promise<Uint8Array> {
  await page.setViewport({ width: image.width, height: image.height, deviceScaleFactor: 1 });
  await page.setContent(imageMarkup(kitCase, image, noiseOpacity), { waitUntil: 'load' });
  const type = image.format === 'svg' ? 'png' : image.format;
  return page.screenshot({ type, ...(type === 'png' ? {} : { quality }) });
}

/** Renders a JPEG at the lowest quality whose file reaches the target size, adding noise as needed. */
async function renderToSize(page: Page, kitCase: KitCase, image: KitImage, targetBytes: number): Promise<Uint8Array> {
  let best: Uint8Array | null = null;
  for (const opacity of NOISE_OPACITIES) {
    let low = MIN_QUALITY;
    let high = MAX_QUALITY;
    while (low <= high) {
      const quality = Math.floor((low + high) / 2);
      const rendered = await renderImage(page, kitCase, image, opacity, quality);
      if (rendered.byteLength >= targetBytes) {
        best = rendered;
        high = quality - 1;
      } else {
        low = quality + 1;
      }
    }
    if (best !== null) {
      break;
    }
  }
  if (best === null) {
    throw new Error(`${kitCase.slug}: could not reach ${targetBytes} bytes even with full noise at quality ${MAX_QUALITY}.`);
  }
  return best;
}

/** Writes every case page and image, the index and robots.txt, under the output directory. */
async function generate(config: Config, logger: Logger, baseUrl: URL, outDirectory: string): Promise<void> {
  const host = new BrowserHost(config.browser, logger.child('browser'));
  try {
    await host.withContext(async (context) => {
      const page = await context.newPage();
      for (const kitCase of KIT_CASES) {
        const caseDirectory = join(outDirectory, kitCase.slug);
        await mkdir(caseDirectory, { recursive: true });
        const pageUrl = new URL(`${kitCase.slug}/`, baseUrl).href;
        await writeFile(join(caseDirectory, 'index.html'), casePage(kitCase, pageUrl));
        const image = kitCase.image;
        if (image !== null) {
          let bytes: Uint8Array | string;
          if (image.format === 'svg') {
            bytes = svgImage(kitCase, image);
          } else if (image.targetBytes !== undefined) {
            bytes = await renderToSize(page, kitCase, image, image.targetBytes);
          } else {
            bytes = await renderImage(page, kitCase, image, 0, DEFAULT_QUALITY);
          }
          await writeFile(join(caseDirectory, imageFileName(image)), bytes);
          logger.info(`${kitCase.slug}: ${imageFileName(image)} ${typeof bytes === 'string' ? Buffer.byteLength(bytes) : bytes.byteLength} bytes`);
        }
      }
    });
  } finally {
    await host.close();
  }
  await writeFile(join(outDirectory, 'index.html'), indexPage());
  await writeFile(join(outDirectory, 'robots.txt'), ROBOTS_TXT);
  logger.info(`Wrote ${KIT_CASES.length} cases to ${outDirectory}. Upload it so that ${baseUrl.href} serves its index.html.`);
}

/** One row of the predictions table: what websnapper expects a platform to show. */
function predictionCell(report: ShareReport, platform: (typeof PLATFORM_IDS)[number]): string {
  const view = report.platforms[platform];
  const findings = report.checks
    .filter((check) => (check.level === 'error' || check.level === 'warning') && check.platforms?.includes(platform) === true)
    .map((check) => `${check.level} ${check.id}`);
  const crop = view.crop === null ? '' : `, ${view.crop.percent}% of ${view.crop.axis} cropped`;
  const reason = view.reason === null ? '' : ` (${view.reason})`;
  return `${view.card}${crop}${reason}${findings.length === 0 ? '' : `; ${findings.join(', ')}`}`.replace(/\|/g, '\\|');
}

/** Checks every hosted case and writes the predictions table for comparison with real shares. */
async function predict(config: Config, baseUrl: URL, outFile: string): Promise<void> {
  const database = openDatabase(config.databasePath);
  const sections: string[] = [];
  try {
    const service = createSharePreviewService(config, createUrlPolicy(config, database));
    for (const kitCase of KIT_CASES) {
      const pageUrl = new URL(`${kitCase.slug}/`, baseUrl).href;
      const report = await service.check(parseSharePreviewRequest(new URLSearchParams({ url: pageUrl })));
      const pageWide = report.checks.filter((check) => check.platforms === undefined && (check.level === 'error' || check.level === 'warning'));
      const rows = PLATFORM_IDS.map((platform) => `| ${PLATFORM_SPECS[platform].label} | ${predictionCell(report, platform)} | |`);
      sections.push([
        `## ${kitCase.slug}`,
        '',
        `${kitCase.purpose}. <${pageUrl}>`,
        '',
        `Page-wide: ${pageWide.length === 0 ? 'nothing' : pageWide.map((check) => `${check.level} ${check.id}`).join(', ')}.`,
        '',
        '| Platform | websnapper predicts | Observed |',
        '|---|---|---|',
        ...rows,
      ].join('\n'));
    }
  } finally {
    database.close();
  }
  const header = `# Share-preview predictions\n\nGenerated ${new Date().toISOString()} for ${baseUrl.href}. `
    + 'Share each page (Facebook Sharing Debugger, WhatsApp chat with yourself, LinkedIn Post Inspector) and fill in Observed. '
    + `Each page's og:title is "${caseTitle({ slug: '<case>' } as KitCase)}".`;
  await writeFile(outFile, `${[header, ...sections].join('\n\n')}\n`);
}

/** Runs the kit and resolves to the exit code. */
async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const [command] = args.words;
  const baseUrlText = stringFlag(args, 'base-url');
  const out = stringFlag(args, 'out');
  const baseUrl = baseUrlText !== undefined && URL.canParse(baseUrlText) ? new URL(baseUrlText.endsWith('/') ? baseUrlText : `${baseUrlText}/`) : null;
  const config = loadConfigFromEnvironment(ENV_FILE_PATH, PROJECT_ROOT);
  const logger = createLogger({ level: 'info', tag: 'share-test-kit', stderrOnly: true });
  let exitCode = 0;
  if (baseUrl === null || out === undefined || args.problems.length > 0) {
    console.error(USAGE);
    exitCode = 2;
  } else if (command === 'generate') {
    await generate(config, logger, baseUrl, resolve(out));
  } else if (command === 'predict') {
    await predict(config, baseUrl, resolve(out));
  } else {
    console.error(USAGE);
    exitCode = 2;
  }
  return exitCode;
}

process.exitCode = await main(process.argv.slice(2));
