# ExitGuards Design System

ExitGuards is a calm, minimal, high-trust Android financial instrument for inspecting real full-position exit truth on Solana. Every visual decision serves clarity under pressure: one focal point per screen, one primary action, high-contrast tabular numbers, and restrained dark neumorphism.

## Stack & Native Implementation

- **UI Stack**: React Native `0.88.0` + Expo `58` + Expo Router (`Stack`) + `react-native-reanimated` `4.7.1` + `expo-haptics`.
- **Shadows**: Built directly on React Native `0.88` native CSS `boxShadow` (`offsetX`, `offsetY`, `blurRadius`, `spreadDistance`, `color`, `inset`). Zero third-party shadow libraries added.
- **Icons**: Minimal uniform-stroke (`1.75dp`) geometric primitives in `mobile/theme/neu.tsx` — no emoji, no mixed icon sets, no added dependencies.

## Colour Tokens (Dark Theme Only)

All foreground colours meet **WCAG AA (>= 4.5:1)** contrast on the base surface `#20232A`.

| Token | Value | Role | Contrast vs `#20232A` |
| --- | --- | --- | --- |
| `surface` | `#20232A` | Base canvas and raised card/button fill (never pure black) | — |
| `surfaceInset` | `#1B1E24` | Recessed wells, pressed states, selected tabs, inputs | — |
| `surfaceOverlay` | `rgba(10, 12, 16, 0.72)` | Modal sheet scrim | — |
| `hairline` | `rgba(255, 255, 255, 0.06)` | Subtle list row divider & top-left rim hint | — |
| `textPrimary` | `#ECEFF4` | Primary headings, symbols, flat numeric figures | 13.5:1 |
| `textSecondary` | `#A3ACB9` | Supporting labels, metadata, helper copy | 6.6:1 |
| `textMuted` | `#8590A0` | Captions, timestamps, pool metadata | 4.8:1 |
| `accent` | `#6BA8FF` | Single product accent: primary CTA, active tabs, active watch | 6.6:1 |
| `textOnAccent` | `#12161E` | Label text inside primary accent buttons | 7.5:1 (on `#6BA8FF`) |
| `success` | `#47C98A` | Semantic only: verified settlement, API online, low exit gap (<5%) | 7.5:1 |
| `warning` | `#E6A845` | Semantic only: moderate exit gap (5–15%), expired quote/tx | 7.4:1 |
| `error` | `#EA6B78` | Semantic only: severe exit gap (>=15%), failed tx, errors | 4.8:1 |

**Accent choice note**: Green and red are strictly reserved for gain/loss and status semantics, so the single product accent is a calm cool blue (`#6BA8FF`). A faint accent glow is permitted on at most one primary/active element per screen.

## Typography

Single typeface (Android system sans-serif / Roboto) across all copy, addresses, and figures. Hierarchy comes from size and weight rather than colour. Every numeric figure uses `fontVariant: ['tabular-nums']`.

| Token | Size / Line Height | Weight | Tracking | Usage |
| --- | --- | --- | --- | --- |
| `display` | `32 / 38` | `700` | `-0.8` | Hero numeric figure (Exit Quote, Credited Amount), brand wordmark |
| `title` | `20 / 26` | `600` | `-0.3` | Screen/sheet titles, token header symbol |
| `bodyStrong` | `15 / 21` | `600` | `-0.1` | Button labels, list symbols, emphasized flat values |
| `body` | `14 / 20` | `400` | `0` | Explanations, status copy, secondary values |
| `caption` | `12 / 16` | `500` | `+0.2` | Field labels, timestamps, disclaimers, compact metadata |

## Spacing & Radii

- **Grid**: Strict `4dp` base unit (`4, 8, 12, 16, 20, 24, 32`).
- **Screen horizontal margin**: `20dp` everywhere.
- **Section rhythm**: `24dp` between distinct sections, `16dp` internal card padding, `12dp` between grouped controls.
- **Touch targets**: Minimum `48dp` height (or hit slop to `48dp`) on all interactive controls.
- **Radii**: `20dp` (`lg`) for primary cards and bottom sheets, `16dp` (`md`) for buttons, segmented controls, and inputs, `999dp` (`pill`) for status dots/compact chips.

## Depth Tokens (Single Top-Left Light Source)

Exactly three depth levels, defined once in `mobile/theme/tokens.ts` and rendered through `mobile/theme/neu.tsx`:

1. **`raised`**: Base fill `#20232A` + soft top-left highlight (`-5dp, -5dp, blur 12dp, rgba(255,255,255,0.055)`) + soft bottom-right shadow (`6dp, 6dp, blur 14dp, rgba(7,9,13,0.68)`). Used only for primary cards, buttons, toggles, and sheets.
   - `raisedAccent` (single primary action per screen): adds a faint accent glow (`0dp, 4dp, blur 18dp, rgba(107,168,255,0.24)`).
2. **`flat`**: Transparent / base `#20232A` with zero shadows. Used for all scrolling list rows (holdings, reserve snapshots), metadata tables, and body text. Never applies blurred shadows inside long lists.
3. **`inset`**: Recessed fill `#1B1E24` + top-left inner shadow (`4dp, 4dp, blur 8dp, rgba(7,9,13,0.72), inset`) + bottom-right inner highlight (`-3dp, -3dp, blur 7dp, rgba(255,255,255,0.045), inset`). Used for pressed buttons, selected tabs/toggles, text input wells, and progress tracks.

## Motion Tokens

All motion is purposeful, `120–260ms`, non-looping, and honours Android's system reduced-motion setting (`useReducedMotion`).

| Token | Value | Purpose |
| --- | --- | --- |
| `pressInMs` | `120ms` | Signature tactile press: raised → inset + subtle `0.985` scale + light haptic |
| `releaseSpring` | `damping: 18, stiffness: 260, mass: 0.8` | Tactile spring return on button release |
| `stateMs` | `220ms` | Skeleton → content reveal, banner entrance, disclosure expand/collapse |
| `sheetMs` | `260ms` | Confirmation bottom sheet & scrim reveal |
| `skeleton` | Static `inset` blocks | Matches final layout geometry cleanly with zero decorative looping |

## Ambiguous Choices Noted

- **Alerts & Deep-Link Test Controls on Home**: Kept directly reachable via a quiet single-row utility strip so existing unit tests and FakeWallet E2E scripts continue to work without extra steps, while moving the verbose FCM status diagnostics and secondary Remote Push action behind a progressive disclosure toggle.
- **No external icon library**: Minimal geometric icons (chevron, checkmark, external arrow, refresh dot) are rendered natively with `View` primitives to avoid adding dependencies or mixing icon families.
- **Predictive back**: Enabled via `android.predictiveBackGestureEnabled: true` in `mobile/app.json`.
