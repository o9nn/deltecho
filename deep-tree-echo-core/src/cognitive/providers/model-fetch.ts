/**
 * `fetch` for requests to a language model: patient with a busy server, but not
 * for ever. The desktop apps import this file by itself, so it depends on
 * nothing.
 */

/** The longest that anyone waits for an answer, retries included */
export const MODEL_TIMEOUT_MS = 5 * 60 * 1000;

export const MODEL_RETRIES = 2;

/** A server that asks for more patience than this is not worth waiting for */
const LONGEST_PAUSE_MS = 30_000;

/** Too busy, or broken in a way that tends to pass. 529 is Claude's "overloaded" */
const PASSING = [408, 429, 500, 502, 503, 504, 529];

function pauseBefore(retry: number, response: Response | undefined, firstPauseMs: number): number {
  const asked = Number(response?.headers?.get('retry-after') ?? NaN) * 1000;
  return asked >= 0 ? asked : firstPauseMs * 2 ** retry;
}

/**
 * AbortSignal.timeout, which the webviews of older systems lack. The time also
 * runs while the answer is read, so nobody stops the timer.
 */
function abortAfter(ms: number): AbortSignal {
  const controller = new AbortController();
  const timer: unknown = setTimeout(() => controller.abort(), ms);
  // Node would stay alive for it
  (timer as { unref?: () => void }).unref?.();
  return controller.signal;
}

/**
 * Send a request, and send it again when the server is busy or unreachable.
 *
 * The last response is returned as it is, so callers still check `ok`.
 *
 * @throws when the server stays unreachable, or the time is up
 */
export async function modelFetch(
  url: string,
  init: RequestInit,
  {
    timeoutMs = MODEL_TIMEOUT_MS,
    firstPauseMs = 1000,
  }: {
    /** For the whole answer. 0 sets no limit, for answers that are streamed */
    timeoutMs?: number;
    firstPauseMs?: number;
  } = {}
): Promise<Response> {
  const signal = timeoutMs ? abortAfter(timeoutMs) : undefined;
  for (let retry = 0; ; retry++) {
    let response: Response | undefined;
    let failure: unknown;
    try {
      response = await fetch(url, { ...init, ...(signal && { signal }) });
      if (!PASSING.includes(response.status)) return response;
    } catch (error) {
      if (signal?.aborted) throw new Error(`No answer from the model in ${timeoutMs / 1000} s`);
      failure = error;
    }

    const pause = pauseBefore(retry, response, firstPauseMs);
    if (retry === MODEL_RETRIES || pause > LONGEST_PAUSE_MS) {
      if (response) return response;
      throw failure;
    }
    // Lets go of the connection
    await response?.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
}
