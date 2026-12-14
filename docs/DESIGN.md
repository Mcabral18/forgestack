# ForgeStack — Design system

How the web app looks and why. The tokens live in [`apps/web/src/index.css`](../apps/web/src/index.css) and the components in [`apps/web/src/components/ui/`](../apps/web/src/components/ui/).

## Contents

1. [Principles](#principles)
2. [Colour](#colour)
3. [Typography, spacing and shape](#typography-spacing-and-shape)
4. [Themes](#themes)
5. [Components](#components)
6. [Layout](#layout)
7. [Interaction and motion](#interaction-and-motion)
8. [Charts](#charts)
9. [Accessibility checklist](#accessibility-checklist)
10. [What we deliberately did not build](#what-we-deliberately-did-not-build)

---

## Principles

- **Quiet surfaces, one accent.** Graphite neutrals carry the layout. The ember orange accent marks the primary action, the current place and focus. Status colours (success, warning, danger, info) only ever mean status.
- **Show only what the API backs.** No invented metrics, trends or features. Every number on screen comes from an endpoint.
- **Tokens, not hex codes.** Components use semantic Tailwind classes (`bg-surface`, `text-fg-muted`, `border-line`, `bg-accent`). A hex value outside `index.css` is a bug.
- **Accessible by construction.** Contrast is computed, not judged by eye; every interaction works from the keyboard.

## Colour

Semantic tokens are CSS variables, mapped to Tailwind colours with `@theme inline`:

| Token                                   | Use                                                                       |
| --------------------------------------- | ------------------------------------------------------------------------- |
| `canvas`                                | Page background                                                           |
| `surface`, `surface-2`, `surface-hover` | Cards and panels; sunken areas (board columns, table heads); hover rows   |
| `line`, `line-strong`                   | Borders and dividers; hover borders                                       |
| `fg`, `fg-muted`, `fg-subtle`           | Primary text; secondary text; hints and timestamps                        |
| `accent`, `accent-hover`, `accent-fg`   | Primary buttons and active markers; text on an accent background          |
| `accent-soft`, `accent-text`            | Tinted backgrounds (badges, selected chips); accent-coloured text (links) |
| `success`, `warning`, `danger`, `info`  | Status text and icons; each has a `-soft` background                      |
| `overlay`                               | Dialog backdrop                                                           |
| `chart-1` … `chart-4`                   | Chart series only (see [Charts](#charts))                                 |

**Accent: "ember".** Light `#c2410c` (hover `#a2360a`), dark `#f97a3d`. Orange is warm and distinct from every status colour, and dark text on it in the dark theme keeps contrast high.

### Contrast (WCAG 2.2, computed)

Every text pair meets AA (4.5:1). Ratios computed from the token values (soft backgrounds in the dark theme are blended over `surface` first):

| Pair                               | Light | Dark  |
| ---------------------------------- | ----- | ----- |
| `fg` on `surface`                  | 17.74 | 15.74 |
| `fg-muted` on `surface`            | 7.09  | 7.56  |
| `fg-muted` on `surface-2`          | 6.40  | 7.22  |
| `fg-subtle` on `surface`           | 5.82  | 5.62  |
| `fg-subtle` on `surface-hover`     | 4.93  | 4.97  |
| `accent-fg` on `accent` (button)   | 5.18  | 7.16  |
| `accent-text` on `surface` (links) | 6.84  | 8.78  |
| `accent-text` on `accent-soft`     | 6.19  | 7.36  |
| `success` on `success-soft`        | 4.76  | 8.53  |
| `warning` on `warning-soft`        | 5.32  | 8.77  |
| `danger` on `danger-soft`          | 5.15  | 5.73  |
| `info` on `info-soft`              | 5.24  | 6.37  |
| text on `danger` (danger button)   | 5.63  | 7.06  |

## Typography, spacing and shape

- **Font:** Inter (variable), self-hosted from `@fontsource-variable/inter`, so the CSP keeps `font-src 'self'`. The browser downloads only the subsets a page needs (`unicode-range`). Mono: the system monospace stack, for ids, actions and versions.
- **Scale:** 11 px (overlines, counters), 12 px (meta), 13 px (body in dense UI), 14 px (inputs, buttons), 16 px (dialog titles), 20 px (page titles), 24 px (stat values). Numbers in tables and tiles use `tabular-nums`.
- **Spacing:** the Tailwind 4 px scale. Cards pad 16–20 px; page sections are 24 px apart.
- **Shape:** 6 px radius on controls, 8 px on cards in lists, 12 px on panels and dialogs, full on badges and avatars.
- **Elevation:** three shadows (`xs` resting cards, `sm` hover, `lg` menus and dialogs), tinted by `--shadow-color` per theme.

## Themes

- Light, dark, or system. The choice is a **UI preference** stored in `localStorage` (`fs-theme`), never anything secret ([SECURITY.md → Frontend storage](SECURITY.md#frontend-storage)).
- `public/theme-init.js` sets `data-theme` on `<html>` before the first paint, so there is no flash. It is an external file because the CSP allows no inline script.
- `ThemeProvider` (`lib/theme.tsx`) keeps it in sync and follows the operating system while set to "system".
- Dark mode is its own palette, not an inversion: darker graphite surfaces, a lighter accent and separately validated chart colours.

## Components

All in `components/ui/` unless noted.

| Component                       | Notes                                                                                                                                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`, `IconButton`          | Variants `primary`, `secondary`, `ghost`, `danger`; sizes `sm`, `md`. `loading` shows a spinner, disables the button and sets `aria-busy`. `IconButton` needs a `label` (name and tooltip). |
| `Badge`                         | Tones `neutral`, `accent`, `success`, `warning`, `danger`, `info`; optional dot. Status badges always carry text.                                                                           |
| `Card`, `CardHeader`            | The panel surface. `CardHeader` holds the section heading.                                                                                                                                  |
| `Dialog`                        | Modal (`dialog` or `alertdialog`), centred or as a side drawer. Moves focus in, traps Tab, closes on Escape and backdrop click, restores focus to the opener.                               |
| `ConfirmButton` (`components/`) | A destructive action behind an `alertdialog`; focus starts on Cancel.                                                                                                                       |
| `Menu`                          | WAI-ARIA menu button: arrows, Home/End, Escape, click outside. Items can be buttons, links or radio items.                                                                                  |
| `TabLinks`, `SegmentedControl`  | URL-backed tabs (`aria-current`); a small toggle group (`aria-pressed`).                                                                                                                    |
| `Toast` (`useToast`)            | Short confirmations in a polite live region, 4 s. Errors also stay inline where they happened.                                                                                              |
| `Skeleton`, `SkeletonRows`      | Loading placeholders shaped like the content.                                                                                                                                               |
| `EmptyState`                    | Icon, title, one line of help and the next action.                                                                                                                                          |
| `PageHeader`, `Breadcrumbs`     | Every page starts with where you are, what it is and what you can do.                                                                                                                       |
| `Avatar`                        | Initials, decorative; the name is always next to it.                                                                                                                                        |
| Form fields (`components/`)     | `FormField` (with a password show/hide toggle), `SelectField`, `TextAreaField`: labelled, errors linked with `aria-describedby`.                                                            |

## Layout

- **Public pages** (`app/PublicLayout`): landing, sign-in and sign-up, password reset, email links, status.
- **Signed-in app** (`app/AppShell`): a sidebar (240 px, or 64 px collapsed and remembered in `fs-sidebar`), a sticky top bar (search, notifications, theme) and the page. Below 1024 px the sidebar becomes a drawer behind a menu button.
- **Command menu** (Ctrl/⌘+K or the search button): jump to a section or an active project, create a project, change the theme, sign out. It searches only what the app already has; there is no server-side search.
- Breakpoints are Tailwind's (`sm` 640, `md` 768, `lg` 1024, `xl` 1280). Wide tables and the board scroll horizontally on small screens instead of squeezing.

## Interaction and motion

- Motion is CSS only and short (150–200 ms): fades, a small scale on dialogs and menus, slide-in drawers, a press effect on buttons.
- `prefers-reduced-motion: reduce` turns animations and transitions off globally.
- **Board drag and drop** uses native HTML5 events. A drop sends `PATCH /tasks/:id {status, version}`; a `409` shows a toast and reloads the board. Each card also has a **Move** menu, so the same thing works from the keyboard and on touch screens.
- Focus is always visible: a 2 px accent ring with an offset on `:focus-visible`.

## Charts

Used today on the dashboard: one thin stacked bar per project showing tasks by status.

- **Palette** (categorical, fixed order: to do, in progress, done, cancelled). Validated with the dataviz palette validator, which checks lightness, chroma, colour-vision deficiency separation and contrast:

  | Slot | Light     | Dark      |
  | ---- | --------- | --------- |
  | 1    | `#257de0` | `#338ced` |
  | 2    | `#f47230` | `#e76624` |
  | 3    | `#00b894` | `#00a888` |
  | 4    | `#f2a600` | `#d28e05` |

  Light on `#ffffff`: all checks pass; worst adjacent pair ΔE 11.8 under protanopia, 23.8 for normal vision. Three slots are under 3:1 against white, which the validator flags as needing labels or a table. Dark on `#121317`: all checks pass, including contrast; worst adjacent pair ΔE 11.1 (protan).

- **Relief for colour:** the bars are decorative (`aria-hidden`). The exact counts sit in the same table row, the legend names every colour, segments have a 2 px gap and a tooltip with the status and count.
- Chart colours never mean status, and status colours never appear in charts.

## Accessibility checklist

- [x] Text contrast ≥ 4.5:1 in both themes (table above).
- [x] Every control has a visible label or an accessible name; icon-only buttons use `IconButton`.
- [x] Dialogs, menus and the command menu work fully from the keyboard and return focus.
- [x] A skip link to the main content; one `h1` per page; landmarks for navigation and main.
- [x] Status is never colour alone (badges carry text; priorities have text and a bar glyph).
- [x] Reduced motion respected.
- [x] Drag and drop has a keyboard alternative.

## What we deliberately did not build

Things a generic "premium dashboard" brief asks for, left out because the API has nothing behind them: a workspace switcher, an activity feed beyond notifications, a global task page, KPI trends and sparklines, project deadlines, project search and sort, global search, "remember me", a terms checkbox, a password strength meter beyond the real rule (12+ characters), a help centre and list virtualisation (lists are paginated at 20–25 rows).
