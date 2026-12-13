import { isIP } from 'node:net';
import { ServiceError } from '../errors.js';
import type { UrlPolicy } from '../guard/url-policy.js';
import { normaliseAddress, parseAddressList } from '../net/address-list.js';

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

/** Resolves a host name to every address it has. */
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

export interface HopRequest {
  url: URL;
  headers: Record<string, string>;
  /** The vetted address to connect to, or null to let the transport resolve the host itself. */
  address: ResolvedAddress | null;
  /** Stop reading the body after this many bytes. */
  maxBytes: number;
  signal: AbortSignal;
}

export interface HopResponse {
  status: number;
  /** Header names lower-cased; repeated headers joined with ", ". */
  headers: Record<string, string>;
  /** The decoded body, up to maxBytes. Empty for redirects. */
  body: Uint8Array;
  /** False when reading stopped at maxBytes with more to come. */
  complete: boolean;
}

export const TRANSPORT_FAILURES = ['dns', 'connect', 'tls', 'timeout', 'aborted', 'protocol'] as const;
export type TransportFailure = (typeof TRANSPORT_FAILURES)[number];

/** A request that got no HTTP response. */
export class TransportError extends Error {
  readonly failure: TransportFailure;

  constructor(failure: TransportFailure, message: string) {
    super(message);
    this.name = 'TransportError';
    this.failure = failure;
  }
}

/** Sends one GET without following redirects. Throws TransportError when no response arrives. */
export type Transport = (request: HopRequest) => Promise<HopResponse>;

export interface FetchOptions {
  userAgent: string;
  accept: string;
  maxBytes: number;
  timeoutMs: number;
  /** Fires when the whole check is abandoned (client gone, or the overall deadline). */
  signal: AbortSignal;
}

export interface FetchResult {
  finalUrl: URL;
  redirects: { url: string; status: number }[];
  response: HopResponse;
  elapsedMs: number;
}

export const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Private, loopback, link-local, CGNAT, multicast, documentation and other reserved ranges.
 * IPv4-mapped IPv6 is unmapped before matching, so the IPv4 ranges cover it.
 */
export const RESERVED_RANGES = parseAddressList([
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24',
  '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24',
  '224.0.0.0/4', '240.0.0.0/4',
  '::/128', '::1/128', '64:ff9b::/96', '64:ff9b:1::/48', '100::/64', '2001::/23', '2001:db8::/32', '2002::/16',
  'fc00::/7', 'fe80::/10', 'fec0::/10', 'ff00::/8',
]).list;

/** Waits for work that can't be cancelled, giving up when the signal fires. */
async function untilAborted<Result>(work: Promise<Result>, signal: AbortSignal): Promise<Result> {
  let onAbort = (): void => undefined;
  const aborted = new Promise<never>((unusedResolve, reject) => {
    onAbort = () => reject(new TransportError('aborted', 'Abandoned while waiting.'));
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) {
      onAbort();
    }
  });
  try {
    return await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/** Fetches URLs for share preview: manual redirects, URL policy and address checks on every hop. */
export class ShareFetcher {
  private readonly transport: Transport;
  private readonly resolver: Resolver;
  private readonly policy: UrlPolicy;
  private readonly blockPrivateAddresses: boolean;

  constructor(transport: Transport, resolver: Resolver, policy: UrlPolicy, blockPrivateAddresses: boolean) {
    this.transport = transport;
    this.resolver = resolver;
    this.policy = policy;
    this.blockPrivateAddresses = blockPrivateAddresses;
  }

  /** Fetches a URL, following up to MAX_REDIRECTS redirects. Failures are ServiceErrors. */
  async fetch(url: URL, options: FetchOptions): Promise<FetchResult> {
    const startedAt = performance.now();
    const deadline = AbortSignal.timeout(options.timeoutMs);
    const signal = AbortSignal.any([options.signal, deadline]);
    const redirects: FetchResult['redirects'] = [];
    let current = url;
    let response: HopResponse | null = null;
    while (response === null) {
      const address = await this.vet(current, signal, deadline, options.timeoutMs);
      const hop = await this.send({
        url: current,
        headers: { 'User-Agent': options.userAgent, Accept: options.accept },
        address,
        maxBytes: options.maxBytes,
        signal,
      }, deadline, options.timeoutMs);
      const location = hop.headers.location;
      if (!REDIRECT_STATUSES.has(hop.status) || location === undefined) {
        response = hop;
      } else if (redirects.length >= MAX_REDIRECTS) {
        throw new ServiceError('upstream_error', `More than ${MAX_REDIRECTS} redirects.`);
      } else if (!URL.canParse(location, current)) {
        throw new ServiceError('upstream_error', `Redirected to an invalid URL: "${location}".`);
      } else {
        redirects.push({ url: current.href, status: hop.status });
        current = new URL(location, current);
      }
    }
    return { finalUrl: current, redirects, response, elapsedMs: Math.round(performance.now() - startedAt) };
  }

  /** Applies the URL policy and the address guard to one hop; returns the address to connect to. */
  private async vet(url: URL, signal: AbortSignal, deadline: AbortSignal, timeoutMs: number): Promise<ResolvedAddress | null> {
    const verdict = this.policy.evaluate(url.href, true);
    if (!verdict.allowed) {
      throw new ServiceError('url_blocked', `${url.href} is refused by the URL policy. ${verdict.reason}`);
    }
    if (!this.blockPrivateAddresses) {
      return null;
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const literalFamily = isIP(hostname);
    let addresses: ResolvedAddress[];
    if (literalFamily === 4 || literalFamily === 6) {
      addresses = [{ address: hostname, family: literalFamily }];
    } else {
      addresses = await this.resolve(hostname, signal, deadline, timeoutMs);
    }
    const reserved = addresses.find((candidate) => RESERVED_RANGES.matches(candidate.address));
    if (reserved !== undefined) {
      throw new ServiceError('url_blocked', `${url.host} resolves to ${normaliseAddress(reserved.address)}, a private or reserved address. `
        + 'Share preview refuses those (WEBSNAPPER_SHARE_BLOCK_PRIVATE_ADDRESSES).');
    }
    const first = addresses[0];
    if (first === undefined) {
      throw new ServiceError('upstream_error', `Could not resolve ${hostname}.`);
    }
    return first;
  }

  /** Resolves a host name within the time limit, mapping failures to service errors. */
  private async resolve(hostname: string, signal: AbortSignal, deadline: AbortSignal, timeoutMs: number): Promise<ResolvedAddress[]> {
    try {
      return await untilAborted(this.resolver(hostname), signal);
    } catch (error) {
      if (deadline.aborted) {
        throw new ServiceError('upstream_timeout', `${hostname} did not resolve within ${timeoutMs} ms.`, {}, { cause: error });
      }
      if (signal.aborted && error instanceof TransportError) {
        throw error;
      }
      throw new ServiceError('upstream_error', `Could not resolve ${hostname}.`, {}, { cause: error });
    }
  }

  /** Sends one hop, mapping transport failures to service errors. */
  private async send(request: HopRequest, deadline: AbortSignal, timeoutMs: number): Promise<HopResponse> {
    try {
      return await this.transport(request);
    } catch (error) {
      if (!(error instanceof TransportError)) {
        throw error;
      }
      if (deadline.aborted || error.failure === 'timeout') {
        throw new ServiceError('upstream_timeout', `${request.url.host} did not answer within ${timeoutMs} ms.`, {}, { cause: error });
      }
      if (error.failure === 'aborted') {
        throw error;
      }
      throw new ServiceError('upstream_error', `Could not fetch ${request.url.host}: ${error.message}`, {}, { cause: error });
    }
  }
}
