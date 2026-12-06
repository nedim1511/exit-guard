import type { TextStyle, ViewStyle } from 'react-native'

export const Palette = {
  surface: '#20232A',
  surfaceInset: '#1B1E24',
  surfaceElevated: '#242830',
  scrim: 'rgba(10, 12, 16, 0.72)',
  hairline: 'rgba(255, 255, 255, 0.06)',
  rimLight: 'rgba(255, 255, 255, 0.045)',

  textPrimary: '#ECEFF4',
  textSecondary: '#A3ACB9',
  textMuted: '#8590A0',
  textOnAccent: '#12161E',

  accent: '#6BA8FF',
  accentSubtle: 'rgba(107, 168, 255, 0.14)',

  success: '#47C98A',
  successSubtle: 'rgba(71, 201, 138, 0.13)',

  warning: '#E6A845',
  warningSubtle: 'rgba(230, 168, 69, 0.13)',

  error: '#EA6B78',
  errorSubtle: 'rgba(234, 107, 120, 0.14)',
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
  md: 16,
  lg: 20,
  sheet: 24,
  pill: 999,
} as const

export const TouchTarget = {
  minHeight: 48,
} as const

export const Typography: Record<'display' | 'title' | 'bodyStrong' | 'body' | 'caption', TextStyle> = {
  display: {
    fontSize: 32,
    lineHeight: 38,
    fontWeight: '700',
    letterSpacing: -0.8,
    color: Palette.textPrimary,
  },
  title: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '600',
    letterSpacing: -0.3,
    color: Palette.textPrimary,
  },
  bodyStrong: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '600',
    letterSpacing: -0.1,
    color: Palette.textPrimary,
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '400',
    letterSpacing: 0,
    color: Palette.textSecondary,
  },
  caption: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    letterSpacing: 0.2,
    color: Palette.textMuted,
  },
}

export const TabularNums: TextStyle = {
  fontVariant: ['tabular-nums'],
}

export type DepthLevel = 'raised' | 'flat' | 'inset'

/**
 * Exactly three neumorphic depth tokens driven by a single top-left light source.
 * Uses native React Native 0.88 CSS boxShadow (no third-party shadow dependencies).
 */
export const Depth: Record<DepthLevel, ViewStyle> = {
  raised: {
    backgroundColor: Palette.surface,
    boxShadow: [
      {
        offsetX: -5,
        offsetY: -5,
        blurRadius: 12,
        spreadDistance: 0,
        color: 'rgba(255, 255, 255, 0.055)',
      },
      {
        offsetX: 6,
        offsetY: 6,
        blurRadius: 14,
        spreadDistance: 0,
        color: 'rgba(7, 9, 13, 0.68)',
      },
    ],
  },
  flat: {
    backgroundColor: 'transparent',
  },
  inset: {
    backgroundColor: Palette.surfaceInset,
    boxShadow: [
      {
        offsetX: 4,
        offsetY: 4,
        blurRadius: 8,
        spreadDistance: 0,
        color: 'rgba(7, 9, 13, 0.72)',
        inset: true,
      },
      {
        offsetX: -3,
        offsetY: -3,
        blurRadius: 7,
        spreadDistance: 0,
        color: 'rgba(255, 255, 255, 0.045)',
        inset: true,
      },
    ],
  },
}

/**
 * Single-primary-action-per-screen raised accent surface with a restrained accent glow.
 */
export const RaisedAccentDepth: ViewStyle = {
  backgroundColor: Palette.accent,
  boxShadow: [
    {
      offsetX: -4,
      offsetY: -4,
      blurRadius: 10,
      spreadDistance: 0,
      color: 'rgba(255, 255, 255, 0.06)',
    },
    {
      offsetX: 5,
      offsetY: 6,
      blurRadius: 14,
      spreadDistance: 0,
      color: 'rgba(7, 9, 13, 0.65)',
    },
    {
      offsetX: 0,
      offsetY: 4,
      blurRadius: 18,
      spreadDistance: -2,
      color: 'rgba(107, 168, 255, 0.24)',
    },
  ],
}

export const PressedAccentDepth: ViewStyle = {
  backgroundColor: '#5B98EE',
  boxShadow: [
    {
      offsetX: 3,
      offsetY: 3,
      blurRadius: 7,
      spreadDistance: 0,
      color: 'rgba(12, 24, 48, 0.45)',
      inset: true,
    },
  ],
}

export const Motion = {
  pressInMs: 120,
  stateMs: 220,
  sheetMs: 260,
  releaseSpring: {
    damping: 18,
    stiffness: 260,
    mass: 0.8,
  },
} as const
