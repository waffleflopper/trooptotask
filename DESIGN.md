# Design system: TroopToTask

[PRODUCT.md](PRODUCT.md) owns users, brand voice and product principles. Tokens live in `src/app.css`, and component styles live in their source under `src/lib/components/ui`.

## Overview

**Creative North Star: "The Operations Center"**

TroopToTask should feel like a disciplined operations center: warm paper surfaces, hard-working controls, dense information, visible state, and no decorative noise. Its references are printed orders, technical manuals and accountability forms, translated into a modern web interface.

Structure carries meaning. Grids, rules, labels and alignment show hierarchy and operational order. A visual choice must improve scanning or trust before it adds flourish.

## Color

**The One Accent Rule.** Ops amber (`--accent`) is the only saturated accent outside functional status colors. If amber covers more than about 10% of a normal product screen, the screen is using signal as decoration.

**The Tinted Neutral Rule.** New neutrals must carry the warm TroopToTask hue. Do not introduce `#000`, `#fff`, or achromatic gray.

**The Shared Token Rule.** Route code uses Tailwind tokens such as `bg-background`, `bg-card`, `text-muted-foreground`, `border`, and `rounded-lg`. It must not create local color systems.

## Typography

- **Display** (Barlow Condensed 800) is for public hero titles and rare high-impact titles. Avoid it in dense controls.
- **Headings** use the Barlow Condensed weights that the shared header and title components set.
- **Body** text in the workspace uses the default sans stack (`--font-sans`). Source Serif 4 (`font-body`) sets public, sign-in and admin pages and editorial dialogs. Cap prose at 65-75ch.

**The Three Voices Rule.** Barlow Condensed is structure, the body face is content, and IBM Plex Mono is data. Do not mix fonts inside one UI role to create emphasis.

**The Product Scale Rule.** Product UI uses fixed sizes and tight ratios. Do not use fluid viewport-scaled type inside authenticated workspaces, tables, toolbars, forms, or panels.

## Elevation

TroopToTask is flat. Depth comes from surface shifts, borders, sticky positioning and overlay layering.

**The Flat Formation Rule.** If an element is in normal page flow, it has no shadow.

**The Overlay Only Rule.** Floating layers may use shadow, but border, backdrop, placement and focus must still make the interaction clear.

## Components

- **Buttons.** The primary button is for the main page action only. Use `outline` for secondary actions, `secondary` for grouped view modes and lower-emphasis commands, and `ghost` for toolbar, icon and low-emphasis actions.
- **Badges.** Badges are labels unless explicitly rendered as links. Do not make status labels behave like controls by accident.
- **Breadcrumbs.** Shared breadcrumb primitives sit in the app header area. Do not duplicate app breadcrumbs inside route content.
- **Mobile.** Collapse structure through the shared sidebar, sheet, toolbar overflow and responsive route layout. Do not invent route-specific mobile chrome.

## Don'ts

- **Don't** use `#000`, `#fff`, achromatic gray, gradient text or decorative glassmorphism.
- **Don't** add colored side-stripe borders.
