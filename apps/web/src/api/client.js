/**
 * The only place that talks to the backend: addresses, sign-in, JSON, errors and retries.
 */
const TIMEOUT_MS = 30_000;
const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 600;

/** Answers that may be different a moment later. Only reading can be repeated after a server error. */
const isWorthRepeating = (isRead, status) => status === 429 || (isRead && [0, 502, 503, 504].includes(status));

const FALLBACK_TEXT = Object.freeze({
  0: 'The server cannot be reached. Check your connection and try again.',
  400: 'The request was not understood by the server.',
  401: 'Your session has ended. Sign in again.',
  403: 'You do not have access to this.',
  404: 'This does not exist any more.',
  409: 'Somebody changed this in the meantime. Reload and try again.',
  413: 'This is too large to send.',
  422: 'Some of the values are not valid.',
  429: 'Too many requests at once. Wait a moment and try again.',
});
const LOOK_FIRST = 'Look whether the change is there before you try again.';

/**
 * A request that failed. `status` is 0 if there was no answer. `isUncertain` says that the request was meant to
 * change something, and that the change may have been stored before the answer got lost.
 */
export class ApiError extends Error {
  /** @param {{ status: number, code?: string, message?: string, details?: unknown, requestId?: string, isUncertain?: boolean, cause?: unknown }} options */
  constructor({ status, code = 'UNKNOWN', message, details = null, requestId = null, isUncertain = false, cause }) {
    super(message || FALLBACK_TEXT[status] || 'Something went wrong on the server. Try again.', { cause });
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
    this.isUncertain = isUncertain;
  }
}

const wait = (ms, signal) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });

const addressOf = (baseUrl, path, query = {}) => {
  const given = Object.entries(query).filter(([, value]) => value !== undefined && value !== null && value !== '');
  return `${baseUrl}${path}${given.length > 0 ? `?${new URLSearchParams(given.map(([name, value]) => [name, String(value)]))}` : ''}`;
};

/** The error of an answer. API Gateway has answers of its own, without the envelope of the backend. */
function errorOf({ status, body }, isRead) {
  if (status === 0) return new ApiError({ status, code: 'NETWORK', ...(isRead ? {} : { isUncertain: true, message: `The server did not answer. Check your connection. ${LOOK_FIRST}` }) });
  const { code, message, details, requestId } = body?.error ?? {};
  // Other errors of the backend say for sure that nothing was changed.
  const isUncertain = !isRead && status >= 500 && (code === undefined || code === 'INTERNAL_ERROR');
  return new ApiError({ status, code: code ?? (status === 429 ? 'THROTTLED' : 'UNKNOWN'), message: isUncertain ? `Something went wrong on the server. ${LOOK_FIRST}` : status === 401 ? undefined : message, details, requestId, isUncertain });
}

/**
 * @param {{
 *   baseUrl: string,
 *   getAccessToken: (options?: { forceRefresh?: boolean }) => Promise<string|null>,
 *   onSessionExpired: () => void,
 *   fetch?: typeof globalThis.fetch,
 *   retryDelayMs?: number
 * }} options
 */
export function createApiClient({ baseUrl, getAccessToken, onSessionExpired, fetch = (...args) => globalThis.fetch(...args), retryDelayMs = RETRY_DELAY_MS }) {
  const sessionExpired = () => {
    onSessionExpired();
    return new ApiError({ status: 401, code: 'SESSION_EXPIRED' });
  };

  /** One request. @returns {Promise<{ status: number, body: any }>} `status` 0 means that there was no answer. */
  async function send(method, address, { body, signal, token, isRead }) {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    try {
      const response = await fetch(address, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      const text = await response.text();
      if (text === '') return { status: response.status, body: null };
      try {
        return { status: response.status, body: JSON.parse(text) };
      } catch (cause) {
        if (response.ok) throw new ApiError({ status: response.status, code: 'INVALID_ANSWER', message: 'The server sent an answer that cannot be read.', isUncertain: !isRead, cause });
        return { status: response.status, body: null };
      }
    } catch (error) {
      if (error instanceof ApiError || signal?.aborted) throw error;
      return { status: 0, body: null };
    }
  }

  /**
   * @param {'GET'|'POST'|'PATCH'|'DELETE'} method
   * @param {string} path  Below `/api/v1`.
   * @param {{ body?: object, query?: object, signal?: AbortSignal, isRead?: boolean }} [options]  `isRead`: the request changes nothing, which is also true for some POSTs.
   * @returns {Promise<any>} The JSON of the answer, `null` if it is empty.
   */
  return async function request(method, path, { body, query, signal, isRead = method === 'GET' } = {}) {
    const address = addressOf(baseUrl, path, query);
    let token = await getAccessToken().catch((cause) => Promise.reject(new ApiError({ status: 0, code: 'NETWORK', cause })));
    if (!token) throw sessionExpired();
    let isRefreshed = false;
    for (let retries = 0; ; ) {
      const answer = await send(method, address, { body, signal, token, isRead });
      if (answer.status >= 200 && answer.status < 300) return answer.body;
      if (answer.status === 401) {
        // The token may have been revoked or the clock of this computer may be wrong. One new token decides.
        token = isRefreshed ? null : await getAccessToken({ forceRefresh: true }).catch(() => null);
        if (!token) throw sessionExpired();
        isRefreshed = true;
        continue;
      }
      if (retries < MAX_RETRIES && isWorthRepeating(isRead, answer.status)) {
        retries += 1;
        await wait(retryDelayMs * 2 ** (retries - 1), signal);
        continue;
      }
      throw errorOf(answer, isRead);
    }
  };
}
