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
- `text-base` (16px) stays only inside inputs so iOS does not zoom. Components in `src/lib/components/ui` carry it. A raw `input`, `select` or `textarea` with `text-sm` or `text-xs` adds `pointer-coarse:text-base`, which `local/require-touch-text-size` checks.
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
