import { BrowserHost, chromiumLauncher } from './browser/browser-host.js';
import { SnapshotPool } from './browser/snapshot-pool.js';
import type { Config } from './config.js';
import { UrlPolicy } from './guard/url-policy.js';
import type { Logger } from './logger.js';
import { listRules } from './services/rule-service.js';
import { SnapshotService } from './services/snapshot-service.js';
import { ShareFetcher } from './share/fetcher.js';
import { nodeTransport, systemResolver } from './share/node-transport.js';
import { SharePreviewService } from './share/share-preview-service.js';
import { packageVersion } from './version.js';
import { dataVersion, type Database } from './store/database.js';

export interface SnapshotRuntime {
  host: BrowserHost;
  pool: SnapshotPool;
  policy: UrlPolicy;
  service: SnapshotService;
}

/** Builds the URL policy over the database's rules. */
export function createUrlPolicy(config: Config, database: Database): UrlPolicy {
  return new UrlPolicy(config.urlPolicy.mode, config.urlPolicy.scope, () => listRules(database), () => dataVersion(database));
}

export interface RuntimeOptions {
  /** False when the caller handles SIGINT/SIGTERM/SIGHUP and closes the browser itself (serve). */
  puppeteerHandlesSignals: boolean;
}

/** Wires the browser host, pool, policy and snapshot service together. Chromium launches lazily. */
export function createSnapshotRuntime(config: Config, database: Database, logger: Logger, options: RuntimeOptions = { puppeteerHandlesSignals: true }): SnapshotRuntime {
  const host = new BrowserHost(config.browser, logger.child('browser'), chromiumLauncher(options.puppeteerHandlesSignals));
  const pool = new SnapshotPool(config.pool.size, config.pool.queueMax, config.pool.queueTimeoutMs);
  const policy = createUrlPolicy(config, database);
  policy.refresh();
  const service = new SnapshotService(host, pool, policy, config, logger.child('snapshot'));
  return { host, pool, policy, service };
}

/** Builds the share-preview service over the real network. It never uses Chromium. */
export function createSharePreviewService(config: Config, policy: UrlPolicy): SharePreviewService {
  const fetcher = new ShareFetcher(nodeTransport(config.browser.ignoreTlsErrors), systemResolver, policy, config.share.blockPrivateAddresses);
  return new SharePreviewService(fetcher, policy, config.share, packageVersion());
}
