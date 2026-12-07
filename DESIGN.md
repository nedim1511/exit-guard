# ExitGuards Design System

ExitGuards is a high-contrast, atmospheric dark fintech mobile app for inspecting real full-position exit quotes on Solana. Every screen leads with one centered hero figure, soft ambient status lighting, crisp rounded surfaces, pill CTAs, and thin visual retention meters so users immediately see what is happening.

## Stack & Native Implementation

- **UI Stack**: React Native `0.88.0` + Expo `58` + Expo Router (`Stack`) + `react-native-reanimated` `4.7.1` + `expo-haptics`.
- **Atmosphere & Surfaces**: Deep obsidian canvas (`#090D10`) with a soft top radial `AmbientGlow` (emerald `#5EE08D` for healthy/default, amber `#F5B841` for moderate slippage, coral `#F46A78` for severe slippage) and matte dark cards (`#13181E`) with `1px` crisp borders.
- **Controls**: Full-pill buttons (`borderRadius: 999`, `56dp` primary height) with a soft emerald glow on primary CTAs, pill segmented controls, `TokenAvatar` circles, `NeuProgressBar` value-retention bars, and a glowing circular `StatusRing` on receipts.

## Colour Tokens (Dark Theme Only)

| Token | Value | Role |
| --- | --- | --- |
| `surface` | `#090D10` | Deep obsidian base canvas |
| `card` | `#13181E` | Matte dark card & sheet surface |
| `surfaceInset` | `#0E1318` | Recessed wells, segmented tracks, collapsible detail containers |
| `surfaceElevated` | `#1A212A` | Secondary pill buttons, active segmented pills, skeletons |
| `border` | `rgba(255, 255, 255, 0.075)` | Subtle card and container rim |
| `textPrimary` | `#F7FAF8` | Primary headings, symbols, hero figures |
| `textSecondary` | `#98A4AD` | Supporting labels and body copy |
| `textMuted` | `#68747E` | Footers and secondary metadata |
| `accent` / `success` | `#5EE08D` | Luminous emerald-mint primary CTA, verified state, clean exit (<5% gap) |
| `textOnAccent` | `#06170D` | High-contrast label text on primary emerald pill buttons |
| `warning` | `#F5B841` | Moderate exit loss (5–15%), expiring/expired quotes |
| `error` | `#F46A78` | High exit slippage (>=15%), failed transactions, errors |

## Mobile-First Typography

Single system sans-serif typeface with `fontVariant: ['tabular-nums']` on all numbers:

| Token | Size / Line Height | Weight | Usage |
| --- | --- | --- | --- |
| `hero` | `42 / 48` | `700` | Centered portfolio real exit total, detail payout, confirmed receipt amount |
| `display` | `36 / 42` | `700` | Large secondary figures |
| `heading` | `26 / 32` | `700` | Receipt headlines, prominent reserve figures |
| `title` | `21 / 27` | `700` | Brand title, section headers, 2-tile stat figures |
| `subtitle` | `18 / 24` | `600` | Card headers, confirmation rows |
| `bodyStrong` | `16 / 22` | `600` | Button labels, delta callouts |
| `body` | `16 / 23` | `400` | Hero captions, explanations |
| `label` | `14 / 19` | `500` | Tile labels, compact metadata |
| `caption` | `13 / 18` | `500` | Inline row labels, footers |
