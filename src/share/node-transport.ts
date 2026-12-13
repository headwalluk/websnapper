import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LookupFunction } from 'node:net';
import { pipeline, type Duplex, type Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { TransportError, type HopRequest, type HopResponse, type ResolvedAddress, type Resolver, type Transport, type TransportFailure } from './fetcher.js';

const ACCEPT_ENCODING = 'gzip, deflate, br';
const DNS_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL', 'EAI_NONAME']);
const CONNECT_CODES = new Set(['ERR_STREAM_PREMATURE_CLOSE', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT', 'EPIPE', 'ECONNABORTED']);
const TLS_CODE_PATTERN = /^(ERR_TLS_|ERR_SSL_|CERT_|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO_|ERR_OSSL_)/;
const REDIRECT_STATUS_MIN = 300;
const REDIRECT_STATUS_MAX = 399;

/** Resolves every address of a host with the system resolver. */
export const systemResolver: Resolver = async (hostname) => {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((result) => ({ address: result.address, family: result.family === 6 ? 6 : 4 }));
};

/** A lookup that always answers with the vetted address, so a second DNS answer can't swap it. */
function pinnedLookup(address: ResolvedAddress): LookupFunction {
  return (unusedHostname, options, callback) => {
    if (options.all === true) {
      callback(null, [{ address: address.address, family: address.family }]);
    } else {
      callback(null, address.address, address.family);
    }
  };
}

/** Classifies a socket, DNS or TLS error. */
function failureOf(error: unknown): TransportFailure {
  const code = (error as { code?: unknown }).code;
  const codeText = typeof code === 'string' ? code : '';
  let failure: TransportFailure = 'protocol';
  if (error instanceof Error && error.name === 'AbortError') {
    failure = 'aborted';
  } else if (DNS_CODES.has(codeText)) {
    failure = 'dns';
  } else if (CONNECT_CODES.has(codeText)) {
    failure = 'connect';
  } else if (TLS_CODE_PATTERN.test(codeText)) {
    failure = 'tls';
  } else {
    // Parser errors and anything unexpected.
  }
  return failure;
}

/** Wraps a body stream in the decoder its Content-Encoding names; unknown encodings pass through. */
function decoded(source: Readable, contentEncoding: string): Readable {
  const encoding = contentEncoding.trim().toLowerCase();
  let decoder: Duplex | null = null;
  if (encoding === 'gzip' || encoding === 'x-gzip') {
    decoder = createGunzip();
  } else if (encoding === 'deflate') {
    decoder = createInflate();
  } else if (encoding === 'br') {
    decoder = createBrotliDecompress();
  } else {
    // identity, or an encoding we can't decode: the bytes as sent.
  }
  if (decoder !== null) {
    // pipeline ends the decoder when the source breaks off; the reader then gets the error.
    pipeline(source, decoder, (unusedError) => undefined);
  }
  return decoder ?? source;
}

/** Lower-cases header names and joins repeated values. */
function flatHeaders(response: IncomingMessage): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(response.headers)) {
    if (value !== undefined) {
      headers[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value;
    }
  }
  return headers;
}

/** Reads a body up to maxBytes, then stops the request. Rejects when the source breaks off early. */
export async function readBody(source: Readable, contentEncoding: string, maxBytes: number, stop: () => void): Promise<{ body: Uint8Array; complete: boolean }> {
  const chunks: Buffer[] = [];
  let total = 0;
  let complete = true;
  for await (const chunk of decoded(source, contentEncoding)) {
    const buffer = chunk as Buffer;
    const room = maxBytes - total;
    chunks.push(buffer.byteLength > room ? buffer.subarray(0, room) : buffer);
    total += Math.min(buffer.byteLength, room);
    if (buffer.byteLength > room) {
      complete = false;
      stop();
      break;
    }
  }
  return { body: new Uint8Array(Buffer.concat(chunks)), complete };
}

/** Sends one GET with node:http or node:https; never follows redirects. */
export function nodeTransport(ignoreTlsErrors: boolean): Transport {
  return (hop: HopRequest) => new Promise<HopResponse>((resolvePromise, rejectPromise) => {
    const send = hop.url.protocol === 'https:' ? httpsRequest : httpRequest;
    const request = send(hop.url, {
      method: 'GET',
      headers: { ...hop.headers, 'Accept-Encoding': ACCEPT_ENCODING },
      signal: hop.signal,
      agent: false,
      rejectUnauthorized: !ignoreTlsErrors,
      ...(hop.address === null ? {} : { lookup: pinnedLookup(hop.address) }),
    });
    request.on('error', (error) => rejectPromise(new TransportError(failureOf(error), error.message)));
    request.on('response', (response) => {
      const status = response.statusCode ?? 0;
      const headers = flatHeaders(response);
      if (status >= REDIRECT_STATUS_MIN && status <= REDIRECT_STATUS_MAX) {
        request.destroy();
        resolvePromise({ status, headers, body: new Uint8Array(), complete: true });
      } else {
        readBody(response, response.headers['content-encoding'] ?? '', hop.maxBytes, () => request.destroy())
          .then(({ body, complete }) => resolvePromise({ status, headers, body, complete }))
          .catch((error: unknown) => rejectPromise(new TransportError(hop.signal.aborted ? 'aborted' : failureOf(error), error instanceof Error ? error.message : String(error))));
      }
    });
    request.end();
  });
}
