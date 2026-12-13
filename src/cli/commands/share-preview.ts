import { createSharePreviewService, createUrlPolicy } from '../../runtime.js';
import { PLATFORM_IDS } from '../../share/platforms/index.js';
import { parseSharePreviewRequest } from '../../share/share-preview-request.js';
import type { ShareReport } from '../../share/share-preview-service.js';
import { stringFlag } from '../args.js';
import type { Command, CommandContext, CommandResult } from '../command.js';
import { ExitCode } from '../exit-codes.js';
import { serviceErrorResult, table, usageResult, withDatabase } from '../helpers.js';

const LEVEL_WIDTH = 'warning'.length;

/** Lays out a report for a terminal: findings first, then what each platform would show. */
function reportText(report: ShareReport): string {
  const findings = report.checks.filter((check) => check.level !== 'pass');
  const findingLines = findings.map((check) => {
    const platforms = check.platforms === undefined ? '' : ` [${check.platforms.join(', ')}]`;
    return `  ${check.level.padEnd(LEVEL_WIDTH)}  ${check.id}${platforms}: ${check.message}${check.value === undefined ? '' : ` (${check.value})`}`;
  });
  const platformRows = PLATFORM_IDS.map((platform) => {
    const view = report.platforms[platform];
    const crop = view.crop === null ? '-' : `${view.crop.percent}% of ${view.crop.axis}`;
    return [view.label, view.card, crop, view.title ?? '-'];
  });
  const { errors, warnings, infos, passes } = report.summary;
  return [
    `${report.final_url} (${report.status}, ${report.timing_ms} ms, as ${report.fetched_as})`,
    report.image === null ? 'No share image.' : `Image: ${report.image.url ?? report.image.from} ${report.image.format ?? '?'} `
      + `${report.image.width ?? '?'}x${report.image.height ?? '?'}, ${report.image.bytes ?? '?'} bytes`,
    '',
    `${errors} error(s), ${warnings} warning(s), ${infos} note(s), ${passes} passed`,
    ...findingLines,
    '',
    table(['Platform', 'Card', 'Crop', 'Title'], platformRows),
  ].join('\n');
}

/** Checks a URL's share metadata through the same service the server uses. */
async function sharePreview(context: CommandContext): Promise<CommandResult> {
  const url = context.args.words[1];
  if (url === undefined) {
    return usageResult(`Usage: ${sharePreviewCommand.usage}`);
  }
  return withDatabase(context.config, async (database) => {
    const parameters = new URLSearchParams({ url });
    const crawler = stringFlag(context.args, 'ua');
    if (crawler !== undefined) {
      parameters.set('ua', crawler);
    }
    let result: CommandResult;
    try {
      const policy = createUrlPolicy(context.config, database);
      const report = await createSharePreviewService(context.config, policy).check(parseSharePreviewRequest(parameters));
      result = { exitCode: ExitCode.success, data: { ...report }, text: reportText(report) };
    } catch (error) {
      result = serviceErrorResult(error);
    }
    return result;
  });
}

export const sharePreviewCommand: Command = {
  path: ['share-preview'],
  summary: 'Check a URL\'s social share tags and image, without the HTTP server.',
  usage: 'websnapper share-preview <url> [--ua websnapper|facebookexternalhit|twitterbot|linkedinbot|slackbot|whatsapp] [--json]',
  run: sharePreview,
};
