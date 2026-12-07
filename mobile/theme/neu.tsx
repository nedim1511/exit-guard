import React, { useEffect, useState } from 'react'
import type { ImageSourcePropType } from 'react-native'
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import {
  Depth,
  DepthLevel,
  Motion,
  Palette,
  PressedAccentDepth,
  Radii,
  RaisedAccentDepth,
  Spacing,
  TouchTarget,
  Typography,
} from '@/theme/tokens'

let hapticsModulePromise: Promise<typeof import('expo-haptics')> | null = null
function getHaptics() {
  if (!hapticsModulePromise) {
    hapticsModulePromise = import('expo-haptics')
  }
  return hapticsModulePromise
}

export function triggerLightHaptic() {
  void getHaptics()
    .then((Haptics) => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light))
    .catch(() => {})
}

export function triggerSuccessHaptic() {
  void getHaptics()
    .then((Haptics) => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success))
    .catch(() => {})
}

export function useSafeReducedMotion(): boolean {
  return Boolean(useReducedMotion())
}

const BRAND_LOGO_SOURCE: ImageSourcePropType = require('../assets/images/splash-icon.png')

export function BrandLogo({ size = 32, framed = false }: { size?: number; framed?: boolean }) {
  // Compensate for the adaptive-icon safe-zone margin baked into splash-icon.png
  const visualSize = Math.round(size * 1.45)

  if (framed) {
    const outer = Math.round(size * 1.48)
    return (
      <View
        style={[
          styles.logoFrame,
          {
            width: outer,
            height: outer,
            borderRadius: outer / 2,
          },
        ]}
      >
        <Image source={BRAND_LOGO_SOURCE} style={{ width: visualSize, height: visualSize }} resizeMode="contain" />
      </View>
    )
  }

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center', overflow: 'visible' }}>
      <Image source={BRAND_LOGO_SOURCE} style={{ width: visualSize, height: visualSize }} resizeMode="contain" />
    </View>
  )
}

export type GlowTone = 'emerald' | 'warning' | 'danger'

/**
 * Atmospheric top ambient aura (soft radial glow on the obsidian canvas).
 */
export function AmbientGlow({ tone = 'emerald' }: { tone?: GlowTone }) {
  const glowColor =
    tone === 'danger'
      ? 'rgba(244, 106, 120, 0.30)'
      : tone === 'warning'
        ? 'rgba(245, 184, 65, 0.28)'
        : 'rgba(94, 224, 141, 0.30)'

  return (
    <View pointerEvents="none" style={styles.ambientContainer}>
      <View
        style={[
          styles.ambientOrb,
          {
            boxShadow: [
              {
                offsetX: 0,
                offsetY: 110,
                blurRadius: 140,
                spreadDistance: 64,
                color: glowColor,
              },
            ],
          },
        ]}
      />
    </View>
  )
}

export interface NeuSurfaceProps {
  depth?: DepthLevel
  radius?: number
  style?: StyleProp<ViewStyle>
  children?: React.ReactNode
}

export function NeuSurface({ depth = 'raised', radius = Radii.lg, style, children }: NeuSurfaceProps) {
  return <View style={[Depth[depth], { borderRadius: radius }, style]}>{children}</View>
}

export type StatusTone = 'good' | 'warn' | 'danger' | 'accent' | 'neutral'

export interface StatusPillProps {
  label: string
  tone?: StatusTone
  size?: 'sm' | 'md'
  style?: StyleProp<ViewStyle>
}

export function StatusPill({ label, tone = 'neutral', size = 'sm', style }: StatusPillProps) {
  const fg =
    tone === 'good' || tone === 'accent'
      ? Palette.accent
      : tone === 'warn'
        ? Palette.warning
        : tone === 'danger'
          ? Palette.error
          : Palette.textSecondary

  return (
    <View style={[styles.pillBase, size === 'md' ? styles.pillMd : styles.pillSm, style]}>
      {tone !== 'neutral' ? <View style={[styles.pillDot, { backgroundColor: fg }]} /> : null}
      <Text style={[size === 'md' ? styles.pillTextMd : styles.pillTextSm, { color: fg }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  )
}

const AVATAR_SWATCHES = [
  { bg: 'rgba(94, 224, 141, 0.16)', fg: '#7BF0A5' },
  { bg: 'rgba(56, 189, 248, 0.16)', fg: '#7DD3FC' },
  { bg: 'rgba(167, 139, 250, 0.16)', fg: '#C4B5FD' },
  { bg: 'rgba(245, 184, 65, 0.16)', fg: '#FCD36A' },
  { bg: 'rgba(244, 114, 182, 0.16)', fg: '#F9A8D4' },
  { bg: 'rgba(45, 212, 191, 0.16)', fg: '#5EEAD4' },
] as const

export interface TokenAvatarProps {
  symbol: string
  imageUrl?: string | null
  size?: number
}

export function TokenAvatar({ symbol, imageUrl, size = 44 }: TokenAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false)
  const clean = (symbol || '?').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  const initials = (clean.slice(0, 2) || '?').trim()
  const hash = initials.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0)
  const swatch = AVATAR_SWATCHES[hash % AVATAR_SWATCHES.length]

  if (imageUrl && !imgFailed) {
    return (
      <Image
        source={{ uri: imageUrl }}
        onError={() => setImgFailed(true)}
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: Palette.surfaceElevated,
        }}
      />
    )
  }

  return (
    <View
      style={[
        styles.avatarFallback,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: swatch.bg,
          borderWidth: 1,
          borderColor: Palette.border,
        },
      ]}
    >
      <Text style={[styles.avatarInitials, { fontSize: Math.round(size * 0.37), color: swatch.fg }]}>{initials}</Text>
    </View>
  )
}

export type NeuButtonVariant = 'primary' | 'secondary' | 'ghost' | 'toggle'

export interface NeuButtonProps {
  label?: string
  variant?: NeuButtonVariant
  selected?: boolean
  disabled?: boolean
  loading?: boolean
  haptic?: boolean
  onPress?: () => void
  style?: StyleProp<ViewStyle>
  textStyle?: StyleProp<TextStyle>
  leftSlot?: React.ReactNode
  rightSlot?: React.ReactNode
  testID?: string
  accessibilityLabel?: string
  children?: React.ReactNode
}

export function NeuButton({
  label,
  variant = 'secondary',
  selected = false,
  disabled = false,
  loading = false,
  haptic = true,
  onPress,
  style,
  textStyle,
  leftSlot,
  rightSlot,
  testID,
  accessibilityLabel,
  children,
}: NeuButtonProps) {
  const [pressed, setPressed] = useState(false)
  const reducedMotion = useSafeReducedMotion()
  const scale = useSharedValue(1)

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }))

  const isDisabled = disabled || loading
  const isDepressed = pressed

  const handlePressIn = () => {
    if (isDisabled) return
    setPressed(true)
    if (haptic) triggerLightHaptic()
    if (!reducedMotion) {
      scale.set(
        withTiming(0.975, {
          duration: Motion.pressInMs,
          easing: Easing.out(Easing.quad),
        }),
      )
    }
  }

  const handlePressOut = () => {
    setPressed(false)
    if (!reducedMotion) {
      scale.set(withSpring(1, Motion.releaseSpring))
    }
  }

  const surfaceStyle: StyleProp<ViewStyle> =
    variant === 'primary'
      ? isDisabled
        ? styles.primaryDisabled
        : isDepressed
          ? PressedAccentDepth
          : RaisedAccentDepth
      : variant === 'toggle'
        ? selected
          ? styles.toggleSelected
          : isDepressed
            ? styles.secondaryPressed
            : styles.secondarySurface
        : variant === 'ghost'
          ? isDepressed
            ? styles.ghostPressed
            : styles.ghostSurface
          : isDepressed
            ? styles.secondaryPressed
            : styles.secondarySurface

  const resolvedTextColor =
    variant === 'primary'
      ? isDisabled
        ? Palette.textMuted
        : Palette.textOnAccent
      : variant === 'toggle' && selected
        ? Palette.accent
        : variant === 'ghost'
          ? Palette.textSecondary
          : Palette.textPrimary

  return (
    <Animated.View style={[animatedStyle, style]}>
      <Pressable
        onPress={isDisabled ? undefined : onPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        disabled={isDisabled}
        testID={testID}
        accessibilityRole="button"
        accessibilityState={{
          disabled: isDisabled,
          selected: variant === 'toggle' ? selected : undefined,
        }}
        accessibilityLabel={accessibilityLabel ?? label}
        style={[
          styles.buttonBase,
          variant === 'primary' && styles.buttonPrimaryHeight,
          surfaceStyle,
          isDisabled && variant !== 'primary' && styles.disabledOpacity,
        ]}
      >
        {loading ? (
          <ActivityIndicator color={variant === 'primary' ? Palette.textOnAccent : Palette.accent} size="small" />
        ) : children ? (
          children
        ) : (
          <View style={styles.buttonContent}>
            {leftSlot}
            {label ? (
              <Text
                style={[
                  variant === 'primary' ? styles.primaryLabel : Typography.bodyStrong,
                  { color: resolvedTextColor },
                  textStyle,
                ]}
                numberOfLines={1}
              >
                {label}
              </Text>
            ) : null}
            {rightSlot}
          </View>
        )}
      </Pressable>
    </Animated.View>
  )
}

export interface NeuSegmentedControlProps<T extends string> {
  options: readonly T[]
  value: T
  onChange: (next: T) => void
  accessibilityLabel?: string
}

export function NeuSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
}: NeuSegmentedControlProps<T>) {
  return (
    <View
      style={[Depth.inset, styles.segmentedWrap]}
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
    >
      {options.map((opt) => {
        const isSelected = value === opt
        return (
          <Pressable
            key={opt}
            onPress={() => {
              if (!isSelected) {
                triggerLightHaptic()
                onChange(opt)
              }
            }}
            accessibilityRole="radio"
            accessibilityState={{ selected: isSelected }}
            style={[styles.segmentItem, isSelected && styles.segmentItemActive]}
          >
            <Text style={[styles.segmentText, isSelected && styles.segmentTextActive]}>{opt}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

export function NeuInput(props: TextInputProps) {
  const [focused, setFocused] = useState(false)
  return (
    <View style={[Depth.inset, styles.inputWell, focused && styles.inputWellFocused]}>
      <TextInput
        placeholderTextColor={Palette.textMuted}
        selectionColor={Palette.accent}
        {...props}
        onFocus={(e) => {
          setFocused(true)
          props.onFocus?.(e)
        }}
        onBlur={(e) => {
          setFocused(false)
          props.onBlur?.(e)
        }}
        style={[Typography.body, styles.inputText, props.style]}
      />
    </View>
  )
}

export interface NeuIconProps {
  name: 'chevron-right' | 'chevron-down' | 'check' | 'external' | 'dot' | 'close' | 'alert'
  color?: string
  size?: number
}

export function NeuIcon({ name, color = Palette.textSecondary, size = 16 }: NeuIconProps) {
  if (name === 'dot') {
    const d = Math.max(7, Math.round(size * 0.52))
    return (
      <View
        style={{
          width: d,
          height: d,
          borderRadius: d / 2,
          backgroundColor: color,
        }}
      />
    )
  }

  if (name === 'chevron-right') {
    const dim = Math.round(size * 0.55)
    return (
      <View
        style={{
          width: dim,
          height: dim,
          borderTopWidth: 2,
          borderRightWidth: 2,
          borderColor: color,
          transform: [{ rotate: '45deg' }],
        }}
      />
    )
  }

  if (name === 'chevron-down') {
    const dim = Math.round(size * 0.55)
    return (
      <View
        style={{
          width: dim,
          height: dim,
          borderBottomWidth: 2,
          borderRightWidth: 2,
          borderColor: color,
          transform: [{ rotate: '45deg' }, { translateY: -2 }],
        }}
      />
    )
  }

  if (name === 'check') {
    return (
      <View
        style={{
          width: Math.round(size * 0.72),
          height: Math.round(size * 0.42),
          borderBottomWidth: 2.4,
          borderLeftWidth: 2.4,
          borderColor: color,
          transform: [{ rotate: '-45deg' }, { translateY: -1 }],
        }}
      />
    )
  }

  if (name === 'close') {
    const len = Math.round(size * 0.82)
    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <View
          style={{
            position: 'absolute',
            width: len,
            height: 2.4,
            borderRadius: 2,
            backgroundColor: color,
            transform: [{ rotate: '45deg' }],
          }}
        />
        <View
          style={{
            position: 'absolute',
            width: len,
            height: 2.4,
            borderRadius: 2,
            backgroundColor: color,
            transform: [{ rotate: '-45deg' }],
          }}
        />
      </View>
    )
  }

  if (name === 'alert') {
    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
        <View
          style={{
            width: 2.6,
            height: Math.round(size * 0.46),
            borderRadius: 2,
            backgroundColor: color,
          }}
        />
        <View
          style={{
            width: 3.2,
            height: 3.2,
            borderRadius: 2,
            backgroundColor: color,
          }}
        />
      </View>
    )
  }

  // external arrow-up-right
  const head = Math.max(6, Math.round(size * 0.52))
  const shaftLen = Math.max(7, Math.round(size * 0.72))
  return (
    <View
      style={{
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          position: 'absolute',
          top: 1,
          right: 1,
          width: head,
          height: head,
          borderTopWidth: 2,
          borderRightWidth: 2,
          borderColor: color,
        }}
      />
      <View
        style={{
          width: shaftLen,
          height: 2,
          backgroundColor: color,
          transform: [{ rotate: '-45deg' }, { translateX: 0.5 }, { translateY: 0.5 }],
        }}
      />
    </View>
  )
}

export interface NeuDisclosureProps {
  title: string
  subtitle?: string
  expanded: boolean
  onToggle: () => void
  children: React.ReactNode
  testID?: string
}

export function NeuDisclosure({ title, subtitle, expanded, onToggle, children, testID }: NeuDisclosureProps) {
  const reducedMotion = useSafeReducedMotion()
  const rotation = useSharedValue(expanded ? 180 : 0)

  useEffect(() => {
    if (reducedMotion) {
      rotation.set(expanded ? 180 : 0)
    } else {
      rotation.set(
        withTiming(expanded ? 180 : 0, {
          duration: Motion.stateMs,
          easing: Easing.out(Easing.cubic),
        }),
      )
    }
  }, [expanded, reducedMotion, rotation])

  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }))

  return (
    <View>
      <Pressable
        onPress={() => {
          triggerLightHaptic()
          onToggle()
        }}
        testID={testID}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        style={styles.disclosureHeader}
      >
        <View style={styles.disclosureTitleWrap}>
          <Text style={[Typography.bodyStrong, { color: Palette.textPrimary }]}>{title}</Text>
          {subtitle ? <Text style={Typography.label}>{subtitle}</Text> : null}
        </View>
        <Animated.View style={chevronStyle}>
          <NeuIcon name="chevron-down" color={Palette.textSecondary} size={15} />
        </Animated.View>
      </Pressable>
      {expanded ? <NeuStateReveal style={styles.disclosureBody}>{children}</NeuStateReveal> : null}
    </View>
  )
}

export interface NeuProgressBarProps {
  /** Progress between 0 and 1 */
  progress: number
  color?: string
  height?: number
}

export function NeuProgressBar({ progress, color = Palette.accent, height = 4 }: NeuProgressBarProps) {
  const clamped = Math.max(0, Math.min(1, progress))
  const reducedMotion = useSafeReducedMotion()
  const widthPct = useSharedValue(clamped * 100)

  useEffect(() => {
    if (reducedMotion) {
      widthPct.set(clamped * 100)
    } else {
      widthPct.set(
        withTiming(clamped * 100, {
          duration: Motion.stateMs,
          easing: Easing.out(Easing.cubic),
        }),
      )
    }
  }, [clamped, reducedMotion, widthPct])

  const fillStyle = useAnimatedStyle(() => ({
    width: `${widthPct.value}%`,
  }))

  return (
    <View style={[styles.progressTrack, { height }]}>
      <Animated.View style={[styles.progressFill, { backgroundColor: color }, fillStyle]} />
    </View>
  )
}

export interface NeuSkeletonProps {
  width?: number | `${number}%`
  height: number
  radius?: number
  style?: StyleProp<ViewStyle>
}

export function NeuSkeleton({ width = '100%', height, radius = 10, style }: NeuSkeletonProps) {
  return (
    <View
      style={[
        {
          width,
          height,
          borderRadius: radius,
          backgroundColor: Palette.surfaceElevated,
          opacity: 0.65,
        },
        style,
      ]}
    />
  )
}

export function NeuStateReveal({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const reducedMotion = useSafeReducedMotion()
  const opacity = useSharedValue(reducedMotion ? 1 : 0)
  const translateY = useSharedValue(reducedMotion ? 0 : 6)

  useEffect(() => {
    if (reducedMotion) {
      opacity.set(1)
      translateY.set(0)
      return
    }
    opacity.set(
      withTiming(1, {
        duration: Motion.stateMs,
        easing: Easing.out(Easing.cubic),
      }),
    )
    translateY.set(
      withTiming(0, {
        duration: Motion.stateMs,
        easing: Easing.out(Easing.cubic),
      }),
    )
  }, [opacity, reducedMotion, translateY])

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }))

  return <Animated.View style={[animStyle, style]}>{children}</Animated.View>
}

export function NeuToast({
  message,
  tone = 'info',
  onDismiss,
  durationMs = 3200,
}: {
  message: string | null
  tone?: 'info' | 'warning' | 'error'
  onDismiss: () => void
  durationMs?: number
}) {
  useEffect(() => {
    if (!message) return
    const id = setTimeout(onDismiss, durationMs)
    return () => clearTimeout(id)
  }, [durationMs, message, onDismiss])

  if (!message) return null

  const dotColor = tone === 'error' ? Palette.error : tone === 'warning' ? Palette.warning : Palette.accent

  return (
    <View pointerEvents="box-none" style={styles.toastAnchor}>
      <NeuStateReveal>
        <Pressable onPress={onDismiss} style={styles.toastPill}>
          <View style={[styles.toastDot, { backgroundColor: dotColor }]} />
          <Text style={styles.toastText} numberOfLines={2}>
            {message}
          </Text>
        </Pressable>
      </NeuStateReveal>
    </View>
  )
}

export function NeuBanner({
  tone,
  children,
  action,
}: {
  tone: 'info' | 'warning' | 'error'
  children: React.ReactNode
  action?: React.ReactNode
}) {
  const colors =
    tone === 'error'
      ? { bg: Palette.errorSubtle, border: Palette.errorBorder }
      : tone === 'warning'
        ? { bg: Palette.warningSubtle, border: Palette.warningBorder }
        : { bg: Palette.successSubtle, border: Palette.successBorder }

  return (
    <NeuStateReveal>
      <View style={[styles.bannerWrap, { backgroundColor: colors.bg, borderColor: colors.border }]}>
        <View style={styles.bannerContent}>
          {children}
          {action}
        </View>
      </View>
    </NeuStateReveal>
  )
}

const styles = StyleSheet.create({
  logoFrame: {
    backgroundColor: Palette.card,
    borderWidth: 1,
    borderColor: Palette.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: [
      {
        offsetX: 0,
        offsetY: 12,
        blurRadius: 36,
        spreadDistance: -6,
        color: 'rgba(94, 224, 141, 0.28)',
      },
    ],
  },
  ambientContainer: {
    position: 'absolute',
    top: -220,
    left: 0,
    right: 0,
    height: 220,
    alignItems: 'center',
    overflow: 'visible',
  },
  ambientOrb: {
    width: 220,
    height: 160,
    borderRadius: 110,
    backgroundColor: Palette.surface,
  },
  pillBase: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: Radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.065)',
  },
  pillDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  pillSm: {
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pillMd: {
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  pillTextSm: {
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '600',
  },
  pillTextMd: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
  },
  avatarFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitials: {
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  buttonBase: {
    minHeight: TouchTarget.minHeight,
    borderRadius: Radii.pill,
    paddingHorizontal: Spacing.screen,
    paddingVertical: Spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPrimaryHeight: {
    minHeight: TouchTarget.primaryHeight,
  },
  primaryLabel: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  buttonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
  secondarySurface: {
    backgroundColor: Palette.surfaceElevated,
    borderWidth: 1,
    borderColor: Palette.borderStrong,
  },
  secondaryPressed: {
    backgroundColor: Palette.cardPressed,
    borderWidth: 1,
    borderColor: Palette.borderStrong,
  },
  toggleSelected: {
    backgroundColor: Palette.surfaceElevated,
    borderWidth: 1,
    borderColor: Palette.borderStrong,
  },
  primaryDisabled: {
    backgroundColor: Palette.surfaceElevated,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  ghostSurface: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: Palette.border,
  },
  ghostPressed: {
    backgroundColor: Palette.surfaceElevated,
    borderWidth: 1,
    borderColor: Palette.borderStrong,
  },
  disabledOpacity: {
    opacity: 0.45,
  },
  segmentedWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radii.pill,
    padding: 4,
    minHeight: 44,
    gap: 4,
  },
  segmentItem: {
    minHeight: 36,
    minWidth: 48,
    paddingHorizontal: 11,
    borderRadius: Radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentItemActive: {
    backgroundColor: Palette.surfaceElevated,
    borderWidth: 1,
    borderColor: Palette.borderStrong,
  },
  segmentText: {
    fontSize: 14,
    lineHeight: 19,
    color: Palette.textMuted,
    fontWeight: '600',
  },
  segmentTextActive: {
    color: Palette.accent,
    fontWeight: '700',
  },
  inputWell: {
    borderRadius: Radii.md,
    minHeight: TouchTarget.minHeight,
    paddingHorizontal: Spacing.base,
    justifyContent: 'center',
  },
  inputWellFocused: {
    borderColor: Palette.accent,
  },
  inputText: {
    color: Palette.textPrimary,
    paddingVertical: Spacing.md,
  },
  disclosureHeader: {
    minHeight: TouchTarget.minHeight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  disclosureTitleWrap: {
    flex: 1,
    gap: 2,
  },
  disclosureBody: {
    paddingTop: Spacing.sm,
  },
  progressTrack: {
    borderRadius: Radii.pill,
    overflow: 'hidden',
    width: '100%',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  progressFill: {
    height: '100%',
    borderRadius: Radii.pill,
  },
  toastAnchor: {
    position: 'absolute',
    left: Spacing.screen,
    right: Spacing.screen,
    bottom: 28,
    alignItems: 'center',
    zIndex: 50,
  },
  toastPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#1B232D',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: Radii.pill,
    paddingHorizontal: 18,
    paddingVertical: 13,
    maxWidth: '100%',
    boxShadow: [
      {
        offsetX: 0,
        offsetY: 12,
        blurRadius: 28,
        spreadDistance: -6,
        color: 'rgba(0, 0, 0, 0.85)',
      },
    ],
  },
  toastDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  toastText: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
    color: Palette.textPrimary,
    flexShrink: 1,
  },
  bannerWrap: {
    borderRadius: Radii.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  bannerContent: {
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.base,
    gap: Spacing.sm,
  },
})
