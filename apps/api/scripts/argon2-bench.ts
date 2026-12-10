/**
 * Argon2id parameter benchmark (ROADMAP Phase 2, STACK.md §11.4).
 *
 *   pnpm --filter @forgestack/api bench:argon2
 *
 * For each (m, t, p) it measures single-hash latency (sequential) and the latency of each hash
 * while CONCURRENCY hashes run at once (the libuv threadpool is shared, like under a login burst).
 * Prints a Markdown table to paste into perf/results/argon2-params.md.
 */
import argon2 from 'argon2';
import { availableParallelism, cpus, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';

const SAMPLES = Number(process.argv[2] ?? 20);
const CONCURRENCY = 4;

const CANDIDATES: [memoryKiB: number, time: number, parallelism: number][] = [
  [19_456, 2, 1], // OWASP baseline
  [19_456, 3, 1],
  [32_768, 2, 1],
  [47_104, 1, 1], // OWASP alternative (m=46 MiB, t=1)
  [65_536, 2, 1],
  [65_536, 3, 1],
];

function percentile(sorted: number[], p: number): number {
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? Number.NaN;
}

async function timeHash(options: {
  memoryCost: number;
  timeCost: number;
  parallelism: number;
}): Promise<number> {
  const start = performance.now();
  await argon2.hash('correct horse battery staple', { ...options, type: argon2.argon2id });
  return performance.now() - start;
}

const rows: string[] = [];
for (const [memoryCost, timeCost, parallelism] of CANDIDATES) {
  const options = { memoryCost, timeCost, parallelism };
  await timeHash(options); // warm-up

  const sequential: number[] = [];
  for (let i = 0; i < SAMPLES; i++) sequential.push(await timeHash(options));
  sequential.sort((a, b) => a - b);

  const concurrent: number[] = [];
  for (let round = 0; round < Math.ceil(SAMPLES / CONCURRENCY); round++) {
    concurrent.push(
      ...(await Promise.all(Array.from({ length: CONCURRENCY }, () => timeHash(options)))),
    );
  }
  concurrent.sort((a, b) => a - b);

  const fmt = (n: number) => n.toFixed(0);
  rows.push(
    `| ${memoryCost} (${(memoryCost / 1024).toFixed(0)} MiB) | ${timeCost} | ${parallelism} | ${fmt(percentile(sequential, 50))} | ${fmt(percentile(sequential, 95))} | ${fmt(percentile(concurrent, 50))} | ${fmt(percentile(concurrent, 95))} | ${((memoryCost * CONCURRENCY) / 1024).toFixed(0)} MiB |`,
  );
}

console.log(
  `Machine: ${cpus()[0]?.model ?? 'unknown CPU'}, ${availableParallelism()} logical CPUs, ${(totalmem() / 2 ** 30).toFixed(0)} GiB RAM`,
);
console.log(
  `Node ${process.version}, argon2 samples per row: ${SAMPLES}, concurrency: ${CONCURRENCY}\n`,
);
console.log(
  '| m (KiB) | t | p | p50 alone (ms) | p95 alone (ms) | p50 ×4 (ms) | p95 ×4 (ms) | Memory ×4 |',
);
console.log(
  '| ------- | - | - | -------------- | -------------- | ----------- | ----------- | --------- |',
);
for (const row of rows) console.log(row);
