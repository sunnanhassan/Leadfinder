---
inclusion: always
---
# Design language

Dark-first, minimalist, professional. Use our own name, logo and copy. Never copy another product's branding.

## Colors
Dark (default): canvas `#111110`, surface `#101010`, surfaceRaised `#232323`, text and primary `#FFFFFF`, textMuted `#ACACAB`, border `#2E2E2D`, on-primary `#111110`, focus ring `#FFFFFF`.
Accent `#E08B2E`: decorative only (badges, callouts, hover). Never a primary surface or body text.
Pure black `#000000` only for extreme contrast.
Light (derived): bg `#FBFBFB`, surface `#F1F1F1`, surfaceRaised `#E9E9E9`, text `#1D1D1D`, textMuted `#707070`, border `#D8D8D8`, accent `#707070`, accentFg `#FFFFFF`, focus ring `#8F8F8F`.
Hairline border: `1px solid rgba(255,255,255,0.08)`. Placeholder: `rgba(255,255,255,0.45)`. Theme toggle in the header.

## Fonts (self-host, open source)
- Red Hat Display: headlines and button-lg, weight 600/700, negative letter-spacing.
- Instrument Serif: feature copy, `display-xl` only.
- Instrument Sans: body, nav, inputs, 400/500/600.
- IBM Plex Mono: code.

## Type scale
display-xxl 155.9px/700/lh 0.95/ls -3.9px; display-xl serif 89.7px/400/lh 1; display-lg 76px/600/lh 1.06/ls -2.28px; display-md 52px/-1.3px; display-sm 46px/-1.15px; display-xs 42px/-1.05px; heading-md 30px/-0.6px; heading-sm 18px/-0.36px; body-lg 18px/1.56; body-md 16px/1.5; body-sm 15px/1.53; nav 14px/500; label-sm 13px/500; label-xs 10.5px/600 uppercase ls 0.95px; code-sm 13px; code-xs 12.5px.
Headline size by viewport: 36px mobile, 56px tablet, 76px desktop.

## Shape
- Inputs and form controls: 0px radius.
- Buttons, cards, badges: 4px radius.
- 9999px only for the dark filled pill button, badges and avatars. Never for primary CTAs.

## Buttons
- Primary: white bg, `#111110` text, 46px high (40px small), padding `12px 28px 12px 24px`, 4px radius, shadow `rgba(255,255,255,.8) 0 1px 0 inset, rgba(0,0,0,.13) 0 -1px 0 inset, rgba(255,255,255,.08) 0 1px 0`.
- Dark filled: `#151514` bg, white text, border `1px solid rgba(255,255,255,.15)`, 38px pill or 48px with 4px radius.

## Elevation and states
- No drop shadows. Use borders, inset highlights and opacity.
- Hover opacity 0.8 to 0.95, disabled 0.5 to 0.7, focus-visible `2px solid` outline. Table row hover `#1a1a19`.

## Spacing and layout
- Scale 4, 8, 12, 16, 20, 24, 28, 40. Section 48px. Band 56px between major sections.
- 6-column grid, content max 1152px. Hero background: 1px grid overlay at white 3% opacity.
- Minimum interactive height 40px. 12px gap between adjacent touch targets.

## Don'ts
No new accent colors. No borders heavier than 1px except focus. No serif for body. No rounded inputs. No pill primary buttons.

## Implementation
Tailwind v4 `@theme` tokens in `src/styles/global.css` with `.btn-primary`, `.btn-filled`, `.card`, `.badge`, `.input`, `.table-row`.

## Dashboard layout
Left sidebar: Workspace (Dashboard, Search, Campaigns, Lead lists), Account (Settings, Plans, Docs). Top bar: theme toggle and downloads icon. Dashboard cards: Leads remaining with usage bar, Leads found, Searches, 30-day chart, Recent searches, Campaigns. Search page: niche box, location box, country picker, depth control, history table with All, Completed, Running, Failed filters. New campaign modal: keyword, name, exact category, location tree, estimate, lead limit, start. Settings tabs: Account, API keys, Billing, Connections. Plans: monthly and yearly toggle plus add-on credits.
