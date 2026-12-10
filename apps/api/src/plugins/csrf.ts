import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { AppError } from '../shared/app-error.js';

/** Methods that may change state. `GET`/`HEAD`/`OPTIONS` handlers never do (STACK.md §11.3). */
const UNSAFE_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function isUnsafeMethod(method: string): boolean {
  return UNSAFE_METHODS.has(method);
}

export type CsrfRejection = 'fetch-site' | 'origin';

/**
 * Layer 2 of the CSRF defence (STACK.md §11.3), for every state-changing request:
 * - `Sec-Fetch-Site`, when present, must be `same-origin` (absent: older browsers, non-browser
 *   clients);
 * - `Origin`, when present, must equal the configured app origin exactly (`null` is rejected).
 * Returns why the request is refused, or null.
 */
export function checkRequestOrigin(
  headers: FastifyRequest['headers'],
  appOrigin: string,
): CsrfRejection | null {
  const fetchSite = headers['sec-fetch-site'];
  if (fetchSite !== undefined && fetchSite !== 'same-origin') return 'fetch-site';
  const origin = headers.origin;
  if (origin !== undefined && origin !== appOrigin) return 'origin';
  return null;
}

export function csrfError(): AppError {
  return new AppError('CSRF_INVALID', 403, 'The request could not be verified. Reload and retry.');
}

export type CsrfPluginOptions = { appOrigin: string };

/**
 * Rejects cross-site state-changing requests before the body is read (onRequest). The
 * per-session synchronizer token (layer 3) is checked by `authenticate`, because it needs the
 * session.
 */
export const csrfPlugin = fp<CsrfPluginOptions>(
  (app: FastifyInstance, options, done) => {
    app.addHook('onRequest', (request, _reply, next) => {
      if (isUnsafeMethod(request.method)) {
        const rejection = checkRequestOrigin(request.headers, options.appOrigin);
        if (rejection) {
          // The header values are attacker-controlled: log only which check failed.
          request.log.warn({ csrf: rejection }, 'Cross-site request rejected');
          next(csrfError());
          return;
        }
      }
      next();
    });
    done();
  },
  { name: 'csrf' },
);
