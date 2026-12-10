# Argon2id parameters: benchmark record

|                 |                                                                                                                             |
| --------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Date**        | 2026-12-10                                                                                                                  |
| **Phase**       | 2 (Authentication), acceptance criterion "Argon2 parameters benchmarked"                                                    |
| **Script**      | [`apps/api/scripts/argon2-bench.ts`](../../apps/api/scripts/argon2-bench.ts) (`pnpm --filter @forgestack/api bench:argon2`) |
| **Target rule** | p95 hash time ≤ ~250 ms on the target hardware, and `concurrency × m` fits the memory budget (STACK.md §11.4, R2)           |

## Decision

**Keep the OWASP baseline: `m = 19456 KiB (19 MiB), t = 2, p = 1`, with `PASSWORD_HASH_CONCURRENCY = 4`.** These are the config defaults.

Why not stronger now: the staging API runs on Render's free tier (0.1 CPU, 512 MiB RAM). At concurrency 4, the baseline needs 76 MiB for Argon2 alone. The 64 MiB options would need 256 MiB, half the instance, and would run several times slower on 0.1 CPU. Production hardware should be benchmarked again before raising the parameters. Existing hashes upgrade on the next login through `needsRehash`.

## Results: developer machine

Intel Core i5-14600KF, 20 logical CPUs, 16 GiB RAM, Node 24.22.3, argon2 0.45.2, 20 samples per row. "×4" means four hashes running at the same time (shared libuv threadpool, like a login burst).

| m (KiB)        | t   | p   | p50 alone (ms) | p95 alone (ms) | p50 ×4 (ms) | p95 ×4 (ms) | Memory ×4 |
| -------------- | --- | --- | -------------- | -------------- | ----------- | ----------- | --------- |
| 19456 (19 MiB) | 2   | 1   | 18             | 19             | 25          | 27          | 76 MiB    |
| 19456 (19 MiB) | 3   | 1   | 24             | 25             | 33          | 38          | 76 MiB    |
| 32768 (32 MiB) | 2   | 1   | 31             | 32             | 45          | 50          | 128 MiB   |
| 47104 (46 MiB) | 1   | 1   | 34             | 37             | 49          | 52          | 184 MiB   |
| 65536 (64 MiB) | 2   | 1   | 92             | 94             | 117         | 125         | 256 MiB   |
| 65536 (64 MiB) | 3   | 1   | 126            | 132            | 152         | 161         | 256 MiB   |

## Results: staging (Render free, 0.1 CPU, 512 MiB)

Measured 2026-12-10 16:59 UTC from the developer machine (Portugal) against `https://forgestack-api.onrender.com`, instance awake, baseline parameters, `PASSWORD_HASH_CONCURRENCY = 4`. Script: [`apps/api/scripts/staging-hash-timing.ts`](../../apps/api/scripts/staging-hash-timing.ts) (`pnpm --filter @forgestack/api bench:hash-remote <api origin> 30`), 30 samples per row after a warm-up.

The script compares two login requests. A body that fails validation (400) does no database or hashing work. An unknown email (401) runs `verifyDummy`, the same Argon2 work as a real login, plus one user lookup and one audit insert. The difference estimates the hash cost on the server.

| Request                            | p50 (ms) | p95 (ms) |
| ---------------------------------- | -------- | -------- |
| baseline (400, no hash)            | 65       | 74       |
| unknown email (401, Argon2 verify) | 198      | 289      |
| unknown email ×4 at once           | 792      | 1200     |

**Reading:**

- One verify costs about **130 ms at p50 and up to about 215 ms at p95** on the server (difference of the rows above, including two small queries). That is inside the ~250 ms target, so the baseline stays.
- Four logins at once take about 4× as long each: with 0.1 CPU the hashes share one slow core, so concurrency adds no throughput, only waiting. Memory is not the limit (4 × 19 MiB = 76 MiB of 512 MiB).
- Bursts are therefore bounded by the per-IP and per-account login rate limits of Phase 3, not by lowering `m` or `t` (production config refuses anything below the baseline). If staging ever needs faster single logins under bursts, lower `PASSWORD_HASH_CONCURRENCY` and measure again.
- One run, one network path: treat the numbers as an order of magnitude, not a benchmark (see PERFORMANCE.md on not benchmarking free tiers).

## Exercise (optional)

Plot hash time against memory for the rows above, and compare the curve with a second machine.
