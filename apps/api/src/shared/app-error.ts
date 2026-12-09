import type { ErrorCode, ErrorDetail } from '@forgestack/shared';

/**
 * The only error type business code should throw for expected failures.
 * `message` must be safe to show to clients: no internal details.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details: readonly ErrorDetail[] | undefined;

  constructor(
    code: ErrorCode,
    statusCode: number,
    message: string,
    options?: { details?: readonly ErrorDetail[]; cause?: unknown },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = options?.details;
  }
}
