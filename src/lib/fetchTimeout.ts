// A fetch that gives up. A hung request on a public form must end with a clear
// message and a way to retry, not an endless spinner. Aborting rejects with a
// TimeoutError; use `isTimeout(e)` to tell it from other failures.
export const FORM_TIMEOUT_MS = 30_000; // sign-ups also draw the PDF and send email, so they get longer
export const SLOW_FORM_TIMEOUT_MS = 60_000;

export async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, ms = FORM_TIMEOUT_MS): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new DOMException("Request timed out", "TimeoutError")), ms);
  try {
    return await fetch(input, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function isTimeout(e: unknown): boolean {
  return e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError");
}
