/** A service has supplied a minimum delay before the next delivery attempt. */
export class RetryAfterError extends Error {
  constructor(message: string, readonly retryAfterSeconds: number) {
    super(message);
  }
}
