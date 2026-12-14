import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { isUnsafeMethod } from '../../src/plugins/csrf.js';
import { testConfig } from '../helpers/config.js';

type JsonSchema = {
  type?: string;
  properties?: Record<string, unknown>;
  additionalProperties?: unknown;
  required?: string[];
};
type Operation = {
  summary?: string;
  security?: Record<string, string[]>[];
  parameters?: { in: string }[];
  requestBody?: { content: Record<string, { schema: JsonSchema }> };
  responses: Record<string, { content?: Record<string, { schema: JsonSchema }> }>;
};
type Spec = {
  paths: Record<string, Record<string, Operation>>;
  components: { securitySchemes: Record<string, { type: string; in: string; name: string }> };
};

/**
 * Phase 4 acceptance criterion: OpenAPI documents every endpoint with its auth requirement and
 * error responses. The full route table is built (lazy PostgreSQL and Redis clients, never
 * queried), and the generated document is checked against `app.routeAuth`, the table that
 * deny-by-default authentication enforces.
 */
// The clients point at a closed port and are never used; building the routes needs them.
const app: FastifyInstance = buildApp({ config: testConfig() });
let spec: Spec;
const operations: { key: string; method: string; op: Operation }[] = [];

/** `/api/v1/projects/{projectId}` and `/api/v1/projects/` → the routeAuth spelling. */
const routeKey = (method: string, path: string) =>
  `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1').replace(/(.)\/$/, '$1')}`;

/** Public routes registered before the authenticate plugin, so absent from `routeAuth`. */
const BEFORE_AUTHENTICATE = new Map([['GET /api/v1/meta', 'none']]);
const authOf = (key: string) => app.routeAuth.get(key) ?? BEFORE_AUTHENTICATE.get(key);

beforeAll(async () => {
  await app.ready();
  spec = app.swagger() as unknown as Spec;
  for (const [path, ops] of Object.entries(spec.paths)) {
    if (!path.startsWith('/api/v1')) continue;
    for (const [method, op] of Object.entries(ops)) {
      operations.push({ key: routeKey(method, path), method: method.toUpperCase(), op });
    }
  }
});
afterAll(async () => {
  await app.close();
});

describe('OpenAPI document', () => {
  it('documents every API route (HEAD aside) and nothing else', () => {
    const routes = [...app.routeAuth.keys(), ...BEFORE_AUTHENTICATE.keys()]
      .filter((key) => !key.startsWith('HEAD '))
      .sort();
    expect(routes.length).toBeGreaterThan(30);
    expect(operations.map((o) => o.key).sort()).toEqual(routes);
  });

  it('declares the session cookie and the CSRF header', () => {
    expect(spec.components.securitySchemes).toMatchObject({
      sessionCookie: { type: 'apiKey', in: 'cookie', name: 'fs_sid' },
      csrfToken: { type: 'apiKey', in: 'header', name: 'x-csrf-token' },
    });
  });

  it("states each route's auth requirement as enforced", () => {
    for (const { key, method, op } of operations) {
      const auth = authOf(key);
      const session = isUnsafeMethod(method)
        ? { sessionCookie: [], csrfToken: [] }
        : { sessionCookie: [] };
      const expected = auth === 'none' ? [] : auth === 'optional' ? [{}, session] : [session];
      expect(op.security, key).toEqual(expected);
    }
  });

  it('documents the error responses every route can give, with the error envelope', () => {
    for (const { key, method, op } of operations) {
      const codes = Object.keys(op.responses);
      const auth = authOf(key);
      // The global rate limit applies to every route.
      expect(codes, key).toContain('429');
      if (auth === 'required') expect(codes, key).toContain('401');
      // Writes: validation (400) and the CSRF checks (403).
      if (isUnsafeMethod(method))
        expect(codes, key).toEqual(expect.arrayContaining(['400', '403']));
      // Path or query input can be invalid.
      if ((op.parameters ?? []).length > 0) expect(codes, key).toContain('400');

      for (const code of codes.filter((c) => Number(c) >= 400)) {
        const schema = op.responses[code]?.content?.['application/json']?.schema;
        expect(schema?.properties, `${key} ${code}`).toHaveProperty('error');
        expect(schema?.properties, `${key} ${code}`).toHaveProperty('success');
      }
    }
  });

  it('gives every route a summary', () => {
    for (const { key, op } of operations) expect(op.summary, key).toBeTruthy();
  });

  it('documents every request body as strict (no mass assignment)', () => {
    const withBody = operations.filter(({ op }) => op.requestBody);
    expect(withBody.length).toBeGreaterThan(15);
    for (const { key, op } of withBody) {
      const schema = op.requestBody?.content['application/json']?.schema;
      expect(schema?.type, key).toBe('object');
      expect(schema?.additionalProperties, key).toBe(false);
    }
  });
});
