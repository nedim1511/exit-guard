import React, { ComponentRef, useRef, useState } from 'react'
import {
  Image,
  type ImageSourcePropType,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { AmbientGlow, BrandLogo, NeuButton, NeuIcon, triggerLightHaptic } from '@/theme/neu'
import { Palette, Radii, Spacing, TabularNums, Typography } from '@/theme/tokens'

const CHART_IMPACT: ImageSourcePropType = require('../assets/images/onboard-chart-impact.png')
const CHART_POOL: ImageSourcePropType = require('../assets/images/onboard-chart-pool.png')
const LOGO_USDC: ImageSourcePropType = require('../assets/images/logo-usdc.png')
const LOGO_SOL: ImageSourcePropType = require('../assets/images/logo-sol.png')
const LOGO_SKR: ImageSourcePropType = require('../assets/images/logo-skr.png')
const LOGO_JUP: ImageSourcePropType = require('../assets/images/logo-jup.png')
const ICON_FULL: ImageSourcePropType = require('../assets/images/icon.png')

export interface OnboardingFlowProps {
  onEnableNotifications: () => Promise<void>
  onComplete: () => Promise<void>
}

export function OnboardingFlow({ onEnableNotifications, onComplete }: OnboardingFlowProps) {
  const { width } = useWindowDimensions()
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null)
  const [step, setStep] = useState(0)
  const [isEnabling, setIsEnabling] = useState(false)

  const totalSlides = 3
  const isLast = step === totalSlides - 1

  const goToStep = (next: number) => {
    const clamped = Math.max(0, Math.min(totalSlides - 1, next))
    setStep(clamped)
    scrollRef.current?.scrollTo({ x: clamped * width, animated: true })
  }

  const handleScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (width <= 0) return
    const nextIdx = Math.round(e.nativeEvent.contentOffset.x / width)
    if (nextIdx >= 0 && nextIdx < totalSlides && nextIdx !== step) {
      setStep(nextIdx)
    }
  }

  const handleEnablePress = async () => {
    setIsEnabling(true)
    try {
      await onEnableNotifications()
    } catch {
      // Never trap onboarding behind a native notification setup error
    } finally {
      setIsEnabling(false)
      try {
        await onComplete()
      } catch {
        // Non-fatal
      }
    }
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right']} testID="onboarding-flow">
      <AmbientGlow tone={step === 0 ? 'danger' : step === 2 ? 'warning' : 'emerald'} />

      {/* Minimal Top Bar */}
      <View style={styles.topBar}>
        <View style={styles.brandRow}>
          <BrandLogo size={26} />
          <Text style={Typography.bodyStrong}>Exit Guards</Text>
        </View>
        {!isLast ? (
          <Pressable
            onPress={() => {
              triggerLightHaptic()
              void onComplete()
            }}
            hitSlop={14}
            style={styles.skipBtn}
            accessibilityRole="button"
            testID="onboarding-skip"
          >
            <Text style={styles.skipText}>Skip ›</Text>
          </Pressable>
        ) : (
          <View style={styles.skipPlaceholder} />
        )}
      </View>

      {/* Swipeable Editorial Slides */}
      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={handleScrollEnd}
        scrollEventThrottle={16}
        style={styles.pager}
      >
        {/* SLIDE 1: Layered Slippage Depth Chart + Tilted Floating Callouts */}
        <View style={[styles.slide, { width }]}>
          <View style={styles.stage}>
            {/* Tilted depth cards behind */}
            <View style={[styles.depthCardBack, styles.depthCardLeft]} />
            <View style={[styles.depthCardBack, styles.depthCardRight]} />

            {/* Main Frosted Chart Card */}
            <View style={styles.glassCard}>
              <View style={styles.chartCardHeader}>
                <Text style={Typography.caption}>100% Position Slippage</Text>
                <Text style={[styles.chartDeltaText, TabularNums]}>-20.4%</Text>
              </View>
              <Image source={CHART_IMPACT} style={styles.impactChartImg} resizeMode="contain" />
            </View>

            {/* Floating tilted callout tags overlapping chart edges */}
            <View style={[styles.floatBadge, styles.floatTopLeft]}>
              <Text style={styles.floatLabel}>Paper value</Text>
              <Text style={[styles.floatFigureMuted, TabularNums]}>$30,335</Text>
            </View>

            <View style={[styles.floatBadge, styles.floatBottomRight]}>
              <Text style={styles.floatLabel}>Real exit</Text>
              <Text style={[styles.floatFigureCoral, TabularNums]}>$24,207</Text>
            </View>
          </View>

          <View style={styles.copyBlock}>
            <Text style={styles.editorialHeadline}>Paper prices can lie</Text>
            <Text style={Typography.body}>
              Wallets multiply spot price by balance. Exit Guards quotes selling 100% of your tokens so you see true
              slippage upfront.
            </Text>
          </View>
        </View>

        {/* SLIDE 2: Fanned Token Ecosystem Halo Behind Floating Swap Command Bar */}
        <View style={[styles.slide, { width }]}>
          <View style={styles.stage}>
            {/* Upper fanned tile arc — real official USDC, SOL, SKR logos */}
            <View style={styles.tileRowTop}>
              <View style={[styles.iconTileWrap, styles.tileUsdcBg, styles.tileTiltLeft]}>
                <Image source={LOGO_USDC} style={styles.usdcLogoImg} resizeMode="contain" />
              </View>
              <View style={[styles.iconTileWrap, styles.tileDarkRim, styles.tileHeroCenter]}>
                <Image source={LOGO_SOL} style={styles.iconTileImgLarge} resizeMode="cover" />
              </View>
              <View style={[styles.iconTileWrap, styles.tileDarkRim, styles.tileTiltRight]}>
                <Image source={LOGO_SKR} style={styles.iconTileImg} resizeMode="cover" />
              </View>
            </View>

            {/* Lower fanned tile row peeking below foreground card */}
            <View style={styles.tileRowBottom}>
              <View style={[styles.iconTileWrap, styles.tileDarkRimSmall, styles.tileTiltSoftLeft]}>
                <Image source={LOGO_JUP} style={styles.iconTileImgSmall} resizeMode="cover" />
              </View>
              <View style={[styles.iconTileWrap, styles.tileDarkRimSmall, styles.tileCenterBottom]}>
                <Image source={ICON_FULL} style={styles.iconTileImgSmall} resizeMode="cover" />
              </View>
              <View style={[styles.iconTileWrap, styles.tileVerify, styles.tileTiltSoftRight]}>
                <NeuIcon name="check" color={Palette.accent} size={22} />
              </View>
            </View>

            {/* Foreground Floating Glass Action Bar */}
            <View style={styles.commandBar}>
              <Text style={styles.commandPrompt}>Exit 100% to USDC, SOL, or SKR</Text>
              <View style={styles.commandBottomRow}>
                <View style={styles.commandChips}>
                  <View style={styles.miniChip}>
                    <Text style={styles.miniChipText}>0% fee</Text>
                  </View>
                  <View style={styles.miniChip}>
                    <Text style={styles.miniChipText}>Preflight sim</Text>
                  </View>
                </View>
                <View style={styles.commandArrowBtn}>
                  <NeuIcon name="external" color={Palette.textOnAccent} size={14} />
                </View>
              </View>
            </View>
          </View>

          <View style={styles.copyBlock}>
            <Text style={styles.editorialHeadline}>Exit cleanly in one tap</Text>
            <Text style={Typography.body}>
              Compare real payouts across USDC, SOL, and SKR. Every transaction is simulated before you sign and
              verified on-chain.
            </Text>
          </View>
        </View>

        {/* SLIDE 3: Layered Pool Monitor Flow → Live Push Notification Preview */}
        <View style={[styles.slide, { width }]}>
          <View style={styles.stage}>
            {/* Top Monitor Pill */}
            <View style={styles.monitorNode}>
              <View style={styles.liveDot} />
              <Text style={styles.monitorNodeText}>Monitoring FLOAT / SOL pool</Text>
            </View>

            <View style={styles.flowStem} />

            {/* Middle Reserve Curve Card */}
            <View style={styles.poolMiniCard}>
              <View style={styles.chartCardHeader}>
                <Text style={Typography.caption}>Pool USD Reserve</Text>
                <Text style={[styles.thresholdTag, TabularNums]}>-20% trigger</Text>
              </View>
              <Image source={CHART_POOL} style={styles.poolChartImg} resizeMode="contain" />
            </View>

            {/* Overlapping Foreground Mobile Push Notification Card */}
            <View style={styles.notifCard}>
              <View style={styles.notifIconBox}>
                <BrandLogo size={26} />
              </View>
              <View style={styles.notifCopy}>
                <View style={styles.notifHeader}>
                  <Text style={styles.notifApp}>Exit Guards</Text>
                  <Text style={styles.notifTime}>now</Text>
                </View>
                <Text style={styles.notifTitle} numberOfLines={1}>
                  FLOAT / SOL liquidity dropped -22%
                </Text>
                <Text style={styles.notifBody} numberOfLines={1}>
                  Tap to inspect live exit quote
                </Text>
              </View>
            </View>
          </View>

          <View style={styles.copyBlock}>
            <Text style={styles.editorialHeadline}>Catch draining pools early</Text>
            <Text style={Typography.body}>
              Get alerted the moment a watched pool&apos;s liquidity drops 20% or more.
            </Text>
          </View>
        </View>
      </ScrollView>

      {/* Editorial Footer: Left-Aligned Dots + Confident Full-Pill CTA */}
      <View style={styles.footer}>
        <View style={styles.dotsRow}>
          {[0, 1, 2].map((idx) => (
            <View key={idx} style={[styles.dot, idx === step && styles.dotActive]} />
          ))}
        </View>

        {isLast ? (
          <View style={styles.finalActions}>
            <NeuButton
              variant="primary"
              label="Enable Notifications"
              loading={isEnabling}
              onPress={() => void handleEnablePress()}
              testID="onboarding-enable-notifications"
            />
            <Pressable
              onPress={() => {
                triggerLightHaptic()
                void onComplete()
              }}
              disabled={isEnabling}
              style={styles.laterBtn}
              accessibilityRole="button"
              testID="onboarding-not-now"
            >
              <Text style={[Typography.bodyStrong, { color: Palette.textSecondary }]}>Not now</Text>
            </Pressable>
          </View>
        ) : (
          <NeuButton variant="primary" label="Continue" onPress={() => goToStep(step + 1)} testID="onboarding-next" />
        )}
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Palette.surface,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.screen,
    paddingTop: Spacing.sm,
    minHeight: 48,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  skipBtn: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  skipText: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: Palette.textSecondary,
  },
  skipPlaceholder: {
    width: 48,
  },
  pager: {
    flex: 1,
  },
  slide: {
    flex: 1,
    paddingHorizontal: Spacing.screen,
    justifyContent: 'space-between',
    paddingTop: Spacing.md,
    paddingBottom: Spacing.lg,
  },
  stage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  /* Slide 1 layered composition */
  depthCardBack: {
    position: 'absolute',
    width: '74%',
    height: 156,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.05)',
  },
  depthCardLeft: {
    transform: [{ translateX: -28 }, { translateY: 22 }, { rotate: '-9deg' }],
  },
  depthCardRight: {
    transform: [{ translateX: 28 }, { translateY: -26 }, { rotate: '8deg' }],
  },
  glassCard: {
    width: '100%',
    backgroundColor: '#131920',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.11)',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 10,
    boxShadow: [
      {
        offsetX: 0,
        offsetY: 22,
        blurRadius: 48,
        spreadDistance: -12,
        color: 'rgba(0, 0, 0, 0.85)',
      },
    ],
  },
  chartCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  chartDeltaText: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.error,
  },
  impactChartImg: {
    width: '100%',
    height: 132,
  },
  floatBadge: {
    position: 'absolute',
    backgroundColor: '#192029',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    paddingHorizontal: 14,
    paddingVertical: 10,
    boxShadow: [
      {
        offsetX: 0,
        offsetY: 14,
        blurRadius: 28,
        spreadDistance: -6,
        color: 'rgba(0, 0, 0, 0.78)',
      },
    ],
  },
  floatTopLeft: {
    top: '15%',
    left: 4,
    transform: [{ rotate: '-4deg' }],
  },
  floatBottomRight: {
    bottom: '13%',
    right: 4,
    backgroundColor: '#21171B',
    borderColor: 'rgba(244, 106, 120, 0.28)',
    transform: [{ rotate: '3deg' }],
  },
  floatLabel: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    color: Palette.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  floatFigureMuted: {
    fontSize: 20,
    lineHeight: 25,
    fontWeight: '700',
    color: Palette.textPrimary,
  },
  floatFigureCoral: {
    fontSize: 21,
    lineHeight: 26,
    fontWeight: '700',
    color: Palette.error,
  },
  /* Slide 2 fanned token halo + command bar */
  tileRowTop: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 18,
    transform: [{ translateY: -86 }],
  },
  tileRowBottom: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 18,
    transform: [{ translateY: 96 }],
    opacity: 0.92,
  },
  tileUsdcBg: {
    width: 68,
    height: 68,
    borderRadius: 19,
    backgroundColor: '#121924',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  usdcLogoImg: {
    width: 50,
    height: 50,
  },
  tileDarkRim: {
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    backgroundColor: '#000000',
  },
  tileDarkRimSmall: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    backgroundColor: '#0B1018',
  },
  tileVerify: {
    width: 58,
    height: 58,
    borderRadius: 16,
    backgroundColor: '#13221C',
    borderWidth: 1,
    borderColor: 'rgba(94, 224, 141, 0.20)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconTileWrap: {
    borderRadius: 20,
    overflow: 'hidden',
    boxShadow: [
      {
        offsetX: 0,
        offsetY: 14,
        blurRadius: 26,
        spreadDistance: -8,
        color: 'rgba(0, 0, 0, 0.8)',
      },
    ],
  },
  tileTiltLeft: {
    transform: [{ rotate: '-11deg' }, { translateY: 10 }],
  },
  tileHeroCenter: {
    transform: [{ translateY: -8 }],
  },
  tileTiltRight: {
    transform: [{ rotate: '11deg' }, { translateY: 10 }],
  },
  tileTiltSoftLeft: {
    transform: [{ rotate: '-7deg' }],
  },
  tileCenterBottom: {
    transform: [{ translateY: 6 }],
  },
  tileTiltSoftRight: {
    transform: [{ rotate: '7deg' }],
  },
  iconTileImg: {
    width: 66,
    height: 66,
    borderRadius: 18,
  },
  iconTileImgLarge: {
    width: 78,
    height: 78,
    borderRadius: 21,
  },
  iconTileImgSmall: {
    width: 58,
    height: 58,
    borderRadius: 16,
  },
  commandBar: {
    position: 'absolute',
    width: '96%',
    backgroundColor: 'rgba(20, 26, 33, 0.96)',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    padding: 18,
    gap: 14,
    transform: [{ translateY: 10 }],
    boxShadow: [
      {
        offsetX: 0,
        offsetY: 20,
        blurRadius: 44,
        spreadDistance: -10,
        color: 'rgba(0, 0, 0, 0.9)',
      },
    ],
  },
  commandPrompt: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
    color: Palette.textPrimary,
  },
  commandBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  commandChips: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  miniChip: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: Radii.pill,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  miniChipText: {
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '600',
    color: Palette.textSecondary,
  },
  commandArrowBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: Palette.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /* Slide 3 vertical alert flow + notification toast */
  monitorNode: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#151B22',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.10)',
    borderRadius: Radii.pill,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: Palette.accent,
  },
  monitorNodeText: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
    color: Palette.textPrimary,
  },
  flowStem: {
    width: 1.5,
    height: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  poolMiniCard: {
    width: '94%',
    backgroundColor: '#12171D',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.09)',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 8,
  },
  thresholdTag: {
    fontSize: 13,
    fontWeight: '600',
    color: Palette.warning,
  },
  poolChartImg: {
    width: '100%',
    height: 92,
  },
  notifCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#1A222B',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    padding: 14,
    marginTop: -16,
    boxShadow: [
      {
        offsetX: 0,
        offsetY: 18,
        blurRadius: 36,
        spreadDistance: -8,
        color: 'rgba(0, 0, 0, 0.85)',
      },
    ],
  },
  notifIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: Palette.surface,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  notifHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  notifApp: {
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '700',
    color: Palette.textSecondary,
  },
  notifTime: {
    fontSize: 12,
    lineHeight: 16,
    color: Palette.textMuted,
  },
  notifTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
    color: Palette.textPrimary,
  },
  notifBody: {
    fontSize: 14,
    lineHeight: 19,
    color: Palette.textSecondary,
  },
  /* Left-aligned editorial copy block */
  copyBlock: {
    gap: 12,
    paddingTop: Spacing.base,
  },
  editorialHeadline: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700',
    letterSpacing: -0.6,
    color: Palette.textPrimary,
  },
  footer: {
    paddingHorizontal: Spacing.screen,
    paddingBottom: Spacing.lg,
    paddingTop: Spacing.md,
    gap: 22,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: Radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.20)',
  },
  dotActive: {
    width: 24,
    backgroundColor: Palette.textPrimary,
  },
  finalActions: {
    gap: 14,
  },
  laterBtn: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
