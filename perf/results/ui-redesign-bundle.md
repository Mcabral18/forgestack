# UI redesign: bundle size record

|             |                                                                                       |
| ----------- | ------------------------------------------------------------------------------------- |
| **Date**    | 2026-12-14                                                                            |
| **Change**  | UI redesign (ROADMAP → "UI redesign"), criterion "bundle measured before and after"   |
| **Command** | `pnpm --filter ./apps/web build` (Vite 8 production build), sizes as Vite prints them |
| **Before**  | `main` at `db9065c`, built in a clean worktree with the same lockfile                 |
| **After**   | `feat/ui-redesign`                                                                    |

## Entry chunk (loaded on every page)

| Asset          | Before (raw / gzip)   | After (raw / gzip)    | Change (gzip) |
| -------------- | --------------------- | --------------------- | ------------- |
| `index-*.js`   | 471.23 kB / 144.93 kB | 507.83 kB / 156.40 kB | +11.47 kB     |
| `index-*.css`  | 20.13 kB / 4.84 kB    | 44.04 kB / 9.14 kB    | +4.30 kB      |
| **First load** | **149.77 kB**         | **165.54 kB**         | **+15.77 kB** |

What the entry chunk gained: the app shell (sidebar, top bar, command menu), the dialog, menu and toast primitives, the theme provider and the icons those use. `lucide-react` is imported one icon at a time, so only the icons in use are bundled.

## All JavaScript (every route chunk, gzip, summed)

| Before                  | After                   |
| ----------------------- | ----------------------- |
| 27 files, 171,348 bytes | 38 files, 196,824 bytes |

More, smaller chunks: shared UI pieces (`Card`, `Badge`, `Tabs`, `EmptyState`…) are split out and loaded with the pages that use them.

## Font (new)

Inter variable, self-hosted as WOFF2 subsets. The browser fetches a subset only when the page uses characters in its `unicode-range`; English and Portuguese text need only `latin` (48.4 kB). The other subsets (latin-ext 85.2 kB, cyrillic, greek, vietnamese) load only for text in those scripts. Fonts are cached for a year (`/assets/*`, immutable).

## Verdict

+15.8 kB gzip on first load (+10.5 %) for the shell, the design system and two themes. No bundle budget is set yet; bundle analysis in CI is planned in [PERFORMANCE.md](../../docs/PERFORMANCE.md).
