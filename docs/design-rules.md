# Design rules

Read this when a `shadcn/*` lint error points you here. Robert approved these rules. The lint config enforces them.

## Why the rules exist

The app looked inconsistent because every feature invented its own sizes, button looks and colors. The lint rules now carry the design system. A screen is correct when it uses the shared components and tokens as they are. A component gets a variant only when the meaning applies app wide (an emphasis level, destructive, link, a size step), never for one feature or one page's taste.

## How to fix a violation

1. Use an existing variant, size, token or scale class.
2. If nothing fits, conform. Take the standard look and accept the visual change. Small shifts are fine. Overflow, clipping, misalignment and unreadable contrast are bugs, so fix those by truncating, abbreviating or wrapping.
3. Never suppress a violation with a disable comment or a suppressions file. Neither works. `npm run lint` runs the `shadcn/*` rules a second time through `eslint.design.config.js`, which ignores every disable and inline config comment, and ESLint refuses to load beside an `eslint-suppressions.json`.
4. Never add a variant, size, class exception or lint override without Robert's approval.

Every PR that changes a screen carries before and after screenshots.

## Type

- Four app sizes by role. `text-xs` (12px) for meta such as captions, timestamps and badges. `text-sm` (14px) for body, helper text, controls and table cells. `text-xl` (20px) for titles of panels, sheets, cards and sections. `text-3xl` (30px) for page headings and headline stats.
- No other Tailwind text size. No micro size. Text that was 9px or 10px moves to `text-xs`, and a grid that overflows gets truncation or an abbreviation.
- `text-base` (16px) stays only inside inputs in `src/lib/components/ui` so iOS does not zoom. Use those components for form fields. `local/require-touch-text-size` fails a raw `input`, `select` or `textarea` with `text-sm` or `text-xs`.
- Two display sizes. `text-display` (48px) is for page titles such as the dashboard date. `text-hero` (80px) is for the one big number on a report or dashboard and for public page headlines.
- `eyebrow` is the one label style, defined once in `src/app.css` (mono, uppercase, muted, 11px, 0.08em tracking). Do not make eyebrow variants.
- Fonts. `font-heading` is Barlow Condensed for headings. `font-body` is Source Serif 4 for body text and is the document default. `font-mono` is IBM Plex Mono for eyebrows and data. `font-serif` points at Source Serif 4.

## Components

- Button variants are `default`, `accent`, `outline`, `ghost`, `destructive`, `link` and `cell`. `cell` is the bare button that fills a grid or table cell. `accent` (amber) is the single main call to action on app, public and auth pages. No `secondary`, `ghost-destructive` or `destructive-solid`.
- Button sizes are `sm`, `default`, `lg`, `icon-sm`, `icon` and `none`. No `xs`, `icon-xs`, `icon-lg`, compact, inline or brand sizes.
- Dialogs and sheets share one header, body and footer look with 20px titles. The help drawer is a standard light sheet.
- Tables use one standard cell padding plus `density="compact"`. No per-table padding.
- `CalendarDayCell` owns weekend, holiday and today shading and the today mark. Calendar views use it.
- The operational matrix has one built-in look inside `ui/`. Report pages use it too.
- Feature wrappers (section nav count badge, onboarding packet accordion, fact row, report option list) use plain `Badge`, `Accordion` and `Label` with no new variants. They stay out of `ui/`.

## Touch and viewport

- Full height is `h-dvh`, `min-h-dvh` or `max-h-dvh`. Lint rejects `h-screen`, `min-h-screen` and `max-h-screen`, because 100vh runs under mobile browser toolbars.
- `viewport-fit=cover` is on, so the page reaches the screen edges and iOS reports real insets.
- A phone is a screen under 768px wide, or a touch screen at most 500px tall and at least 560px wide (a phone on its side). `max-md:` and `md:` mean exactly that. In script, use `new IsMobile()`. Do not write a `48rem` or `768px` media query of your own. `lg:` and wider variants measure width alone.
- `short-touch:` is the second half alone, a phone on its side. An upright phone whose keyboard shrinks the viewport to 380px or 300px tall is under 560px wide and is not one, so its navigation and toolbars stay put while it types. `short-coarse:` is the same height and touch test without the width. Only the Calendar's sticky headers use it, so they still shrink in that viewport; use `short-touch:` everywhere else.
- On a phone ordinary pages scroll the document and the app header stays pinned. Do not add an inner vertical scroller; release a desktop one with `max-md:overflow-visible`. A grid that has to stay bounded, such as a virtualized matrix, gets a screen of its own with `max-md:fill-below-header`.
- An element that touches a screen edge still adds that inset, so it is ready for edge to edge. Use `pt-safe`, `pr-safe`, `pb-safe` and `pl-safe`, or add `var(--safe-bottom)` (and its siblings) inside `calc()` when the element already has padding.
- `body` already carries the side insets, so content in the normal flow needs nothing. A `fixed` element does.
- On a phone on its side the tab bar is a rail on the left edge, and it scrolls and keeps the current tab in view when the screen is too short for all five. `--tab-bar-height` is then 0 and `--nav-rail-width` is the rail's width without its inset. A `fixed` element that sits at the left edge adds `var(--safe-left)` and `var(--nav-rail-width)`. One at the bottom adds `var(--tab-bar-height)`, which is 0 beside the rail.
- Read the insets from `--safe-*`, never `env()` directly. Desktop and headless Chromium report 0 for `env()`, so a check there sets the property, for example `--safe-bottom: 34px` on `<html>`.
- `--header-height` in `src/app.css` is the app header's height. A phone on its side shortens it to one 44px control and its line.
- On Personnel, Calendar and Training a phone on its side puts the page's own toolbar in that header where the title would be. Wrap the toolbar in `HeaderToolbar` and give it the room it needs in rem; do not move it with script and do not render a second copy. Whatever must not flash is hidden with `short-touch:hidden` or `short-touch:sr-only`, not with a script that runs after the page shows. The toolbar itself stays hidden until it has measured which controls fit.
- The browser bar color (`theme-color`) follows the app theme. A page with a dark top in both themes marks that element `data-dark-top`, as the public nav, the sign-in header and the phone admin header do. A hidden element does not count.

## Touch sizes

On a touch screen (`pointer-coarse`) controls are at least 44px tall and text fields are 16px. Screens driven by a mouse keep the compact sizes. The components in `src/lib/components/ui` already do this, so a height class does not make a control compact on touch. The 44px minimum wins. A `Button` with `size="none"` or `variant="cell"` has no minimum.

## Inline styles

Do not set `style="..."` for appearance. Pass a dynamic value as a CSS custom property and read it in a class. User-picked colors go the same way.

```svelte
<div class="h-2 w-(--bar-width) rounded-full bg-primary" style:--bar-width="{pct}%"></div>
```

## Arbitrary values

Use Tailwind v4 scale classes. `w-[440px]` becomes `w-110`, `p-[13px]` becomes `p-3.25`, and the lint message names the replacement. Whole-pixel and rem values always have one.

Still allowed outside `src/lib/components/ui`:

- Grid templates, such as `grid-cols-[minmax(0,1fr)_auto]` and `grid-rows-[auto_1fr]`.
- Values that contain `calc(` or `var(`, such as `top-[calc(var(--banner-height,0px)+4rem)]`.

## Dark surfaces

Dark areas are dark-theme islands. The dark tokens apply to any element marked dark, and standard components inside it inherit them. Do not create `chrome-*` variants or hand-pick dark colors. Dark stays on the sidebar, top bar, bulk action bar, public pages and auth pages.

## Approved exceptions

Every exception is in `eslint.config.js`. This is the complete list.

| Exception                                                                                                                                     | Reason                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `no-restyle` allows `layout` and `truncate`                                                                                                   | Placement and truncation are not appearance.                                                                                            |
| `no-arbitrary-values` allows `grid-cols-*`, `grid-rows-*`                                                                                     | Grid templates have no scale equivalent.                                                                                                |
| `no-arbitrary-values` allows `*calc(*` and `*var(*`                                                                                           | Computed and token-driven values have no scale equivalent.                                                                              |
| `no-unknown-classes` allows `cn-*`, `toaster`, `calendar`, `calendar-body`, `calendar-grid`, `virtual-row`, `virtual-row--*`, `personnel-row` | Marker classes from shadcn-svelte components and svelte-sonner, and hooks that verify-trooptotask recipes select on. None carry styles. |
| `no-restyle`, `no-arbitrary-values` and `require-static-classes` are off in `src/lib/components/ui/**`                                        | Components own their appearance.                                                                                                        |
| `no-restricted-syntax` allows `border-l-<color>` in `GroupEditor`, `GroupTreeEditor`, `WhatsNewPage` and `ScopedAccess`                       | A colored left stripe marks a selected row. A static card or callout uses `Alert` or `Card`, not a stripe.                              |
| `no-restricted-syntax` allows `border-l-<color>` in `InboxQueue`, `inboxTones.ts`, `TrainingRecordItem` and `patterns/readiness-items/**`     | A colored left stripe marks row status: inbox tone, an expanded training record, ranked readiness rows.                                 |

## Proposing a new exception

Do not add one yourself. Tell Robert what you need, the screen it affects, and why the standard look fails. If Robert approves, add it to `eslint.config.js` and to the table above with its reason in the same PR.
