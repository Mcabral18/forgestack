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

## Not yet measured: staging hardware

Render free instances cannot run the script directly. Once login exists (Phase 2b), measure the real cost there from the request logs of `POST /api/v1/auth/login` (response time minus the database round trips), and add the numbers here. If p95 exceeds ~250 ms, lower `PASSWORD_HASH_CONCURRENCY` before lowering `m` or `t`, and never go below the baseline (production config refuses it).

## Exercise (optional)

Plot hash time against memory for the rows above, and compare the curve with a second machine.
