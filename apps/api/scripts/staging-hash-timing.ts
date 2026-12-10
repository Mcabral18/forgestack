/**
 * Estimates the Argon2id cost on a deployed API from outside (ROADMAP Phase 2, Argon2 record):
 *
 *   pnpm --filter @forgestack/api bench:hash-remote https://forgestack-api.onrender.com [samples]
 *
 * Compares two login requests that differ only in the password hash:
 * - baseline: a body that fails validation (400) before any database or hashing work;
 * - hashed: an unknown email (401), which runs `verifyDummy`, the same Argon2 work as a real
 *   verify, plus one user lookup and one audit insert.
 * hashed − baseline ≈ Argon2 verify + two small queries. Run it only against staging: it adds
 * `auth.login.failure` audit rows (for a non-existent address). Not a load test.
 */
const base = process.argv[2];
const SAMPLES = Number(process.argv[3] ?? 30);
const CONCURRENCY = 4;
if (!base) {
  console.error('Usage: staging-hash-timing.ts <api origin> [samples]');
  process.exit(1);
}
const url = new URL('/api/v1/auth/login', base).href;
const origin = process.env['APP_ORIGIN'] ?? base;

async function time(body: unknown, expected: number): Promise<number> {
  const start = performance.now();
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify(body),
  });
  await response.arrayBuffer();
  const elapsed = performance.now() - start;
  if (response.status !== expected) throw new Error(`Expected ${expected}, got ${response.status}`);
  return elapsed;
}

const baseline = () => time({ email: 'not-an-email', password: 'x' }, 400);
const hashed = () =>
  time({ email: 'hash-timing@example.com', password: 'not the password of anyone' }, 401);

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] ?? Number.NaN;
}

async function sequential(run: () => Promise<number>): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < SAMPLES; i++) out.push(await run());
  return out;
}

async function concurrent(run: () => Promise<number>): Promise<number[]> {
  const out: number[] = [];
  for (let round = 0; round < Math.ceil(SAMPLES / CONCURRENCY); round++) {
    out.push(...(await Promise.all(Array.from({ length: CONCURRENCY }, run))));
  }
  return out;
}

// Warm up (wakes a sleeping instance, the database and TLS sessions).
for (let i = 0; i < 3; i++) {
  await baseline();
  await hashed();
}

const rows: [string, number[]][] = [
  ['baseline (400, no hash)', await sequential(baseline)],
  ['unknown email (401, Argon2 verify)', await sequential(hashed)],
  [`unknown email ×${CONCURRENCY} at once`, await concurrent(hashed)],
];
const fmt = (n: number) => n.toFixed(0);
console.log(`${new Date().toISOString()} · ${url} · ${SAMPLES} samples\n`);
console.log('| Request | p50 (ms) | p95 (ms) |\n| --- | --- | --- |');
for (const [label, values] of rows) {
  console.log(`| ${label} | ${fmt(percentile(values, 50))} | ${fmt(percentile(values, 95))} |`);
}
