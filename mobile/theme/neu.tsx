import React, { useEffect, useState } from 'react'
import {
  ActivityIndicator,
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

export interface NeuSurfaceProps {
  depth?: DepthLevel
  radius?: number
  style?: StyleProp<ViewStyle>
  children?: React.ReactNode
}

export function NeuSurface({ depth = 'raised', radius = Radii.lg, style, children }: NeuSurfaceProps) {
  return (
    <View style={[Depth[depth], depth === 'raised' && styles.raisedRim, { borderRadius: radius }, style]}>
      {children}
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
  const isDepressed = pressed || (variant === 'toggle' && selected)

  const handlePressIn = () => {
    if (isDisabled) return
    setPressed(true)
    if (haptic) triggerLightHaptic()
    if (!reducedMotion) {
      scale.set(
        withTiming(0.985, {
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
        ? [Depth.flat, styles.primaryDisabled]
        : isDepressed
          ? PressedAccentDepth
          : RaisedAccentDepth
      : variant === 'ghost'
        ? isDepressed
          ? styles.ghostPressed
          : Depth.flat
        : isDepressed
          ? Depth.inset
          : [Depth.raised, styles.raisedRim]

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
        style={[styles.buttonBase, surfaceStyle, isDisabled && variant !== 'primary' && styles.disabledOpacity]}
      >
        {loading ? (
          <ActivityIndicator color={variant === 'primary' ? Palette.textOnAccent : Palette.accent} size="small" />
        ) : children ? (
          children
        ) : (
          <View style={styles.buttonContent}>
            {leftSlot}
            {label ? (
              <Text style={[Typography.bodyStrong, { color: resolvedTextColor }, textStyle]} numberOfLines={1}>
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
      style={[Depth.raised, styles.raisedRim, styles.segmentedWrap]}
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
            style={[styles.segmentItem, isSelected ? Depth.inset : Depth.flat]}
          >
            <Text style={[Typography.caption, styles.segmentText, isSelected && styles.segmentTextActive]}>{opt}</Text>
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
  name: 'chevron-right' | 'chevron-down' | 'check' | 'external' | 'dot'
  color?: string
  size?: number
}

export function NeuIcon({ name, color = Palette.textSecondary, size = 14 }: NeuIconProps) {
  if (name === 'dot') {
    const d = Math.max(6, Math.round(size * 0.55))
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
          borderTopWidth: 1.75,
          borderRightWidth: 1.75,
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
          borderBottomWidth: 1.75,
          borderRightWidth: 1.75,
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
          borderBottomWidth: 1.75,
          borderLeftWidth: 1.75,
          borderColor: color,
          transform: [{ rotate: '-45deg' }, { translateY: -1 }],
        }}
      />
    )
  }

  // external arrow-up-right
  const head = Math.max(5, Math.round(size * 0.52))
  const shaftLen = Math.max(6, Math.round(size * 0.72))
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
          borderTopWidth: 1.75,
          borderRightWidth: 1.75,
          borderColor: color,
        }}
      />
      <View
        style={{
          width: shaftLen,
          height: 1.75,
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
          <Text style={[Typography.bodyStrong, { color: Palette.textSecondary }]}>{title}</Text>
          {subtitle ? <Text style={Typography.caption}>{subtitle}</Text> : null}
        </View>
        <Animated.View style={chevronStyle}>
          <NeuIcon name="chevron-down" color={Palette.textMuted} size={14} />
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
}

export function NeuProgressBar({ progress, color = Palette.accent }: NeuProgressBarProps) {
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
    <View style={[Depth.inset, styles.progressTrack]}>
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

/**
 * Calm layout-matching skeleton block (static inset well, zero looping animations).
 */
export function NeuSkeleton({ width = '100%', height, radius = 10, style }: NeuSkeletonProps) {
  return (
    <View
      style={[
        Depth.inset,
        {
          width,
          height,
          borderRadius: radius,
          opacity: 0.72,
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

export function NeuBanner({
  tone,
  children,
  action,
}: {
  tone: 'info' | 'warning' | 'error'
  children: React.ReactNode
  action?: React.ReactNode
}) {
  const accentColor = tone === 'error' ? Palette.error : tone === 'warning' ? Palette.warning : Palette.success

  return (
    <NeuStateReveal>
      <View style={[Depth.inset, styles.bannerWrap]}>
        <View style={[styles.bannerStripe, { backgroundColor: accentColor }]} />
        <View style={styles.bannerContent}>
          {children}
          {action}
        </View>
      </View>
    </NeuStateReveal>
  )
}

const styles = StyleSheet.create({
  raisedRim: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Palette.rimLight,
  },
  buttonBase: {
    minHeight: TouchTarget.minHeight,
    borderRadius: Radii.md,
    paddingHorizontal: Spacing.base,
    paddingVertical: Spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
  primaryDisabled: {
    backgroundColor: Palette.surfaceInset,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Palette.hairline,
  },
  ghostPressed: {
    backgroundColor: Palette.surfaceInset,
  },
  disabledOpacity: {
    opacity: 0.48,
  },
  segmentedWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radii.md,
    padding: 4,
    minHeight: TouchTarget.minHeight,
    gap: 4,
  },
  segmentItem: {
    minHeight: 40,
    minWidth: 56,
    paddingHorizontal: Spacing.md,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentText: {
    color: Palette.textSecondary,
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
    borderWidth: 1,
    borderColor: 'transparent',
  },
  inputWellFocused: {
    borderColor: 'rgba(107, 168, 255, 0.45)',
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
    height: 6,
    borderRadius: Radii.pill,
    overflow: 'hidden',
    width: '100%',
  },
  progressFill: {
    height: '100%',
    borderRadius: Radii.pill,
  },
  bannerWrap: {
    flexDirection: 'row',
    borderRadius: Radii.md,
    overflow: 'hidden',
  },
  bannerStripe: {
    width: 3,
  },
  bannerContent: {
    flex: 1,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.base,
    gap: Spacing.sm,
  },
})
