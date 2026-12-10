import { ServiceError } from '../errors.js';
import { checkParameterNames, targetUrl } from '../services/snapshot-request.js';
import { CRAWLER_IDS, type CrawlerId } from './platform-specs.js';

const KNOWN_PARAMETERS = new Set(['url', 'ua']);

export interface SharePreviewRequest {
  url: URL;
  /** Whose user agent the fetches are sent with. */
  crawler: CrawlerId;
}

/** Validates share-preview parameters, reporting every problem at once as invalid_request. */
export function parseSharePreviewRequest(parameters: URLSearchParams): SharePreviewRequest {
  const problems: string[] = [];
  checkParameterNames(parameters, KNOWN_PARAMETERS, problems);
  const url = targetUrl(parameters, problems);
  const crawlerValue = parameters.get('ua') ?? 'websnapper';
  const crawler = CRAWLER_IDS.find((candidate) => candidate === crawlerValue);
  if (crawler === undefined) {
    problems.push(`ua must be one of ${CRAWLER_IDS.join(', ')}; got "${crawlerValue}".`);
  }
  if (problems.length > 0) {
    throw new ServiceError('invalid_request', problems.join(' '));
  }
  return { url, crawler: crawler ?? 'websnapper' };
}
