import createClient from 'openapi-fetch';

import type { Endpoint } from '@/net/endpoint';

import type { paths } from './schema';

// openapi-fetch needs a base URL; the real one is chosen per request (public
// or verified home URL), so requests are built against this placeholder and
// re-targeted in apiFetch.
const PLACEHOLDER = 'https://metareel.invalid';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export type ApiDeps = {
  endpoint: Endpoint;
  token: () => string | null;
  /** The server refused the session (expired or revoked). */
  onUnauthorized: () => void;
  fetch?: typeof fetch;
};

/**
 * Sends a request to the current server with the session token. The token
 * is the only credential: cookies are never stored or sent. When the home
 * URL fails at the network level, the request is retried once on the public
 * URL and the home URL is dropped until the next successful probe.
 */
export function makeApiFetch(deps: ApiDeps) {
  const doFetch = deps.fetch ?? fetch;
  return async (input: Request): Promise<Response> => {
    const base = deps.endpoint.base();
    if (!base) throw new ApiError(0, 'Not signed in');
    const path = input.url.startsWith(PLACEHOLDER) ? input.url.slice(PLACEHOLDER.length) : input.url;
    const headers = new Headers(input.headers);
    const token = deps.token();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    // JSON goes as text; a picture (an image/* upload) as its bytes, which
    // reading it as text would corrupt.
    const binary = (headers.get('Content-Type') ?? '').startsWith('image/');
    const body = input.method === 'GET' || input.method === 'HEAD' ? undefined : binary ? await input.arrayBuffer() : await input.text();
    // The caller's signal (React Query's, or signOut's timeout) is on the
    // Request openapi-fetch built; without passing it on, nothing is ever
    // cancelled.
    const signal = input.signal;
    const send = (b: string) => doFetch(b + path, { method: input.method, headers, body, credentials: 'omit', signal });

    let res: Response;
    try {
      res = await send(base);
    } catch (err) {
      // A cancelled request says nothing about the home URL: don't drop it
      // or retry elsewhere.
      if (signal?.aborted) throw err;
      const pub = deps.endpoint.getState().publicUrl;
      if (deps.endpoint.getState().route !== 'home' || !pub) throw err;
      deps.endpoint.homeFailed();
      res = await send(pub);
    }
    if (res.status === 401 && token) deps.onUnauthorized();
    return res;
  };
}

export type ApiFetch = ReturnType<typeof makeApiFetch>;

export function makeApi(apiFetch: ApiFetch) {
  return createClient<paths>({ baseUrl: PLACEHOLDER, fetch: apiFetch });
}

export type Api = ReturnType<typeof makeApi>;

/** A request built for apiFetch from a path ("/api/v1/me/watches") and a JSON body. */
export function apiRequest(method: string, path: string, body?: unknown): Request {
  return new Request(PLACEHOLDER + path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** A request built for apiFetch whose body is a picture's bytes (a disc photo). */
export function apiImageRequest(path: string, bytes: ArrayBuffer, contentType: string): Request {
  return new Request(PLACEHOLDER + path, { method: 'POST', headers: { 'Content-Type': contentType }, body: bytes });
}

/**
 * Unwraps an openapi-fetch result: the data, or an ApiError with the server's
 * message. A 204 or 205 has no data, so it unwraps to undefined rather than
 * failing: a delete that worked must not say it didn't. Any other success
 * with no body (a captive portal or a broken proxy answering 200) is an
 * error, not undefined data.
 */
export function unwrap<T>(r: { data?: T; error?: unknown; response: Response }): T {
  const emptyOk = r.response.status === 204 || r.response.status === 205;
  if (r.error !== undefined || (r.data === undefined && (!r.response.ok || !emptyOk))) {
    const msg =
      typeof r.error === 'object' && r.error && 'error' in r.error ? String((r.error as { error: unknown }).error) : r.response.statusText;
    throw new ApiError(r.response.status, msg || `HTTP ${r.response.status}`);
  }
  return r.data as T;
}
