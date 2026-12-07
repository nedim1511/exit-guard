import type { TextStyle, ViewStyle } from 'react-native'

export const Palette = {
  /** Deep obsidian canvas */
  surface: '#090D10',
  /** Matte dark glass card surface */
  card: '#13181E',
  cardPressed: '#1A2129',
  /** Subtle recessed wells & tracks */
  surfaceInset: '#0E1318',
  surfaceElevated: '#1A212A',
  scrim: 'rgba(4, 7, 10, 0.82)',

  border: 'rgba(255, 255, 255, 0.075)',
  borderStrong: 'rgba(255, 255, 255, 0.14)',
  hairline: 'rgba(255, 255, 255, 0.065)',

  textPrimary: '#F7FAF8',
  textSecondary: '#98A4AD',
  textMuted: '#68747E',
  textOnAccent: '#06170D',

  /** Luminous emerald-mint primary accent */
  accent: '#5EE08D',
  accentPressed: '#49CC79',
  accentSubtle: 'rgba(94, 224, 141, 0.14)',
  accentBorder: 'rgba(94, 224, 141, 0.34)',

  success: '#5EE08D',
  successSubtle: 'rgba(94, 224, 141, 0.14)',
  successBorder: 'rgba(94, 224, 141, 0.32)',

  warning: '#F5B841',
  warningSubtle: 'rgba(245, 184, 65, 0.15)',
  warningBorder: 'rgba(245, 184, 65, 0.32)',

  error: '#F46A78',
  errorSubtle: 'rgba(244, 106, 120, 0.15)',
  errorBorder: 'rgba(244, 106, 120, 0.32)',
} as const

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  base: 16,
  screen: 20,
  lg: 24,
  xl: 32,
} as const

export const Radii = {
  sm: 12,
  md: 18,
  lg: 24,
  sheet: 28,
  pill: 999,
} as const

export const TouchTarget = {
  minHeight: 48,
  primaryHeight: 56,
} as const

export const Typography: Record<
  'hero' | 'display' | 'heading' | 'title' | 'subtitle' | 'bodyStrong' | 'body' | 'label' | 'caption',
  TextStyle
> = {
  hero: {
    fontSize: 42,
    lineHeight: 48,
    fontWeight: '700',
    letterSpacing: -1.2,
    color: Palette.textPrimary,
  },
  display: {
    fontSize: 36,
    lineHeight: 42,
    fontWeight: '700',
    letterSpacing: -0.9,
    color: Palette.textPrimary,
  },
  heading: {
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '700',
    letterSpacing: -0.5,
    color: Palette.textPrimary,
  },
  title: {
    fontSize: 21,
    lineHeight: 27,
    fontWeight: '700',
    letterSpacing: -0.35,
    color: Palette.textPrimary,
  },
  subtitle: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '600',
    letterSpacing: -0.2,
    color: Palette.textPrimary,
  },
  bodyStrong: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    letterSpacing: -0.1,
    color: Palette.textPrimary,
  },
  body: {
    fontSize: 16,
    lineHeight: 23,
    fontWeight: '400',
    letterSpacing: 0,
    color: Palette.textSecondary,
  },
  label: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '500',
    letterSpacing: 0,
    color: Palette.textSecondary,
  },
  caption: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
    letterSpacing: 0.1,
    color: Palette.textMuted,
  },
}

export const TabularNums: TextStyle = {
  fontVariant: ['tabular-nums'],
}

export type DepthLevel = 'raised' | 'flat' | 'inset'

export const Depth: Record<DepthLevel, ViewStyle> = {
  raised: {
    backgroundColor: Palette.card,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  flat: {
    backgroundColor: 'transparent',
  },
  inset: {
    backgroundColor: Palette.surfaceInset,
    borderWidth: 1,
    borderColor: Palette.hairline,
  },
}

export const RaisedAccentDepth: ViewStyle = {
  backgroundColor: Palette.accent,
  boxShadow: [
    {
      offsetX: 0,
      offsetY: 8,
      blurRadius: 24,
      spreadDistance: -4,
      color: 'rgba(94, 224, 141, 0.36)',
    },
  ],
}

export const PressedAccentDepth: ViewStyle = {
  backgroundColor: Palette.accentPressed,
}

export const Motion = {
  pressInMs: 100,
  stateMs: 200,
  sheetMs: 240,
  releaseSpring: {
    damping: 20,
    stiffness: 280,
    mass: 0.8,
  },
} as const
