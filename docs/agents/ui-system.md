# UI system

Read a component's source and its consumers for its API.

## Where UI lives

`scripts/ui-foundation.ts` and `scripts/module-boundaries.json` enforce where UI lives and which way it imports. Add a `patterns/` composition only when current consumers justify it. Do not add a second primitive API or keep old-path re-exports.

`PRODUCT.md` and `DESIGN.md` describe the product and visual direction for design-heavy work.

## Default UI rules

- Use shared primitives before building route-local controls.
- Shared components are visually authoritative. Route code does not restyle them. Visual changes belong in tokens, shared component source or a shared variant.
- Route-level visual overrides are forbidden unless Robert explicitly approves that specific visual change. Routes vary only behavior, such as data, labels, columns and actions.
- For a component fit gap within authorized UI work, add the smallest shared API extension, update its consumers, and preserve their behavior. This needs no renewed approval.
- Feature operations own validation, authorization and saved state. A shared component does not decide feature policy.
- Do not migrate or redesign production routes unless the task asks for it.

## Consistent screens and interactions

Before building a screen, reuse the nearest page family's layout, forms, action placement and save/error behavior. Confirmed behavior takes precedence over an older mockup.

When no pattern fits, build the smallest reusable composition. If the visual direction is consequential and unsettled, ask Robert whether to prototype, use a supplied direction or research comparable products. Continue independent work while that decision is pending.

Preserve labels, keyboard and focus behavior, loading/empty/error states and save feedback. Inspect the rendered interaction against an analogous screen at 390 px, 1024 px and a wide desktop width, with long and short content.

## Choose a component

| Need                       | Use                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Buttons and links          | `Button`, with `href` for navigation. Plain content links stay anchors.                                                                                                        |
| Form fields                | `Field.*` around `Input`, `Textarea`, `Select`, `NativeSelect`, `Checkbox` or `RadioGroup`.                                                                                    |
| Searchable selection       | `Combobox.*`. Use `multiple` with chips only to pick a set of records inside a form.                                                                                           |
| Toolbar and report filters | A `WorkspaceToolbar` item or `ReportWorkspace.OptionChips`.                                                                                                                    |
| Small inline single choice | `ToggleGroup.*`, or `SegmentedFilter.Root` for a list filter. Use a toolbar `select` when options are many or data-driven.                                                     |
| Dialogs                    | `AppDialog.*` for content and forms, `ConfirmDialog` for confirmations. Raw `Dialog` and `AlertDialog` are their primitives.                                                   |
| Dates                      | `DatePicker` (ISO `YYYY-MM-DD` binding) and `ReportWorkspace.DateRangeField`. Not `input type="date"`.                                                                         |
| Tables                     | `DataTable.DataTable` for records, `Table.*` for static content, `OperationalMatrix.*` for sticky-axis or heat-map grids.                                                      |
| Tabs                       | `PageShell.Tabs` for route navigation, `Tabs.*` for in-page views.                                                                                                             |
| Page layout                | `PageShell.*`. `SectionNav` for an area with several pages. `TypeWorkspace.*` for list-detail type management.                                                                 |
| Reports and imports        | `ReportWorkspace.*` with `ReportChart` charts; `ImportFlow`.                                                                                                                   |
| Feedback                   | `toastStore` for transient results (one persistent exception, the [update notice](#composition-rules)); `Empty.*`, `Skeleton`, `Spinner` and `Alert` variants for page states. |
| Public pages               | `PublicShell` with `PublicHero`, `PublicSection` and `PublicRow`. Public files use Tailwind on central tokens with no `<style>` block.                                         |

## Composition rules

- **Toolbars.** Every route toolbar is one `WorkspaceToolbar`. Do not compose a toolbar from raw `ButtonGroup`, `Toggle`, `Select` or `InputGroup` controls. Use `menuOnly` for rare or destructive commands and display toggles. Keep a disabled action visible when it explains unavailable work, and give it a `disabledReason`.
- **Page commands.** Page commands go in the page's `WorkspaceToolbar`, not in `PageShell.Header`. The shell owns the page's only `main` landmark, so route content renders a `div` root. A settings page of display rows uses one untitled `PageShell.FactSection`.
- **Dialog saves.** Pass `busy` to `AppDialog.Root` while a save is in flight. Use `PendingSave` and a disabled `fieldset` so a repeated submit sends nothing, and keep the draft when the save fails. Set `showCloseButton={false}` when the footer has its own Close button.
- **Confirmations.** Return the mutation's promise from `onConfirm` and close the `ConfirmDialog` from the success path. Use `default` for archive, transfer or bulk changes that keep data. Use `secondary` only for a low-emphasis confirmation.
- **Destructive emphasis.** `Button variant="destructive-solid"` and `AppDialog.Root tone="destructive"` are only for typed-confirmation actions that cannot be undone: deleting the unit, permanently deleting archived records and transferring ownership. Every other destructive action uses the soft `destructive` tint, or `ghost-destructive` beside quieter actions.
- **Grid cells.** Use `Button variant="cell" size="none"` for a button that fills a grid or table cell.
- **Status badges.** Use `danger` for status such as blocked or overdue, and `destructive` for destructive UI state.
- **Field errors.** Render a validation error as `Field.Error` inside the control's `Field.Root`, so `aria-describedby` and `aria-invalid` follow it. A server-rendered form whose errors must be associated before hydration wires its IDs explicitly, as `AuthField` does. Use `NativeSelect` for forms that post before hydration.
- **Readiness tiers.** `patterns/readiness-band` presents tiers and does not calculate them. Each feature computes its tier in one place. Never re-derive a tier from a rounded display percent.
- **Streamed loads.** A rejected source renders `WorkspaceLoadError`. Pages do not throw from an `{#await}` catch, because no boundary catches a render-time throw and the loading state would stay up.
- **Toasts.** A toast reports a result and does not establish persistence. The one persistent toast is `UpdateAvailableNotice`. It is a toast, not a banner, so it never pushes layout.
- **Color.** Pair any color-only cell or swatch with a label or visible text.

## Tokens and theme

`src/app.css` is the only token source. Raw values live once in `:root` and once in `:root[data-theme='dark']`, and each `--color-*` mapping is declared once in `@theme inline`. Chrome tokens and the readiness ramp are the same in both themes and live only in `:root`. Do not add route-local color or theme tokens, or token aliases. Calendar sizing variables such as `--calendar-cell-width` stay inside Calendar.

- The status fills (`--success`, `--warning`, `--info`, `--destructive`) are not text colors. Status text uses `text-*-foreground`, which meets 4.5:1 on page and muted surfaces.
- Small amber text on paper, including links, uses `text-accent-text`, because `text-accent` is about 3:1 on the light card.
- Do not add new z-values. `src/app.css` defines the layers. A frame that fills the viewport below the banners uses the `below-banner` utility.

`themeStore` is the only theme source. The shadcn-svelte CLI is not installed and the registry is not pinned, so local `ui` families are adapted source, not regenerable stock.
