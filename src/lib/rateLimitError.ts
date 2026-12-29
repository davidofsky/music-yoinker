const DEFAULT_WAIT_MS = 60 * 1000;
const MAX_WAIT_MS = 24 * 60 * 60 * 1000;

class RateLimitError extends Error {
  public retryAt: number;

  constructor(message: string, retryAt: number) {
    super(message);
    this.retryAt = retryAt;
  }

  // The Retry-After header contains either seconds or a date
  public static fromHeader(message: string, retryAfter?: string): RateLimitError {
    const now = Date.now();
    const seconds = Number(retryAfter);
    const date = Date.parse(retryAfter ?? '');

    let wait = DEFAULT_WAIT_MS;
    if (seconds > 0) {
      wait = seconds * 1000;
    } else if (date > now) {
      wait = date - now;
    }

    return new RateLimitError(message, now + Math.min(wait, MAX_WAIT_MS));
  }
}

export default RateLimitError;
