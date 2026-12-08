import { fireEvent } from '@testing-library/react-native'
import React from 'react'
import { Pressable, Text } from 'react-native'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import HomeScreen from '@/app/index'
import { renderWithProviders, TEST_ADDRESS } from '@/test/test-utils'

const mockPush = vi.fn()
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}))

vi.mock('@solana-mobile/seeker-connect-react-native', () => ({
  SeekerConnectError: class extends Error {
    code = 'wallet-error'
  },
  SeekerConnectButton: ({ onPress, testID }: { onPress?: () => void; testID?: string }) => (
    <Pressable onPress={onPress} testID={testID} accessibilityRole="button">
      <Text>Connect with Seeker</Text>
    </Pressable>
  ),
}))

const walletMock = vi.hoisted(() => ({
  current: {
    account: undefined as { address: string; label: string } | undefined,
    isRestoring: false,
    connect: vi.fn(),
    disconnect: vi.fn(),
  },
}))

vi.mock('@/components/seeker-wallet-provider', () => ({
  useSeekerWallet: () => walletMock.current,
}))

const exitGuardsMock = vi.hoisted(() => ({
  current: {
    apiBaseUrl: 'http://10.0.2.2:3101',
    setApiBaseUrl: vi.fn(),
    outputMint: 'USDC' as const,
    setOutputMint: vi.fn(),
    demoMode: true,
    setDemoMode: vi.fn(),
    isHydrating: false,
    onboardingCompleted: true,
    completeOnboarding: vi.fn(),
    replayOnboarding: vi.fn(),
    isSessionVerified: false,
    isSigningSession: false,
    signSession: vi.fn(),
    clearSession: vi.fn(),
    pushStatusMessage: 'Local alerts ready',
    pushToken: null as string | null,
    refreshPushSetup: vi.fn(),
    triggerLocalTestAlert: vi.fn().mockResolvedValue('notif-1'),
    triggerRemoteTestAlert: vi.fn().mockResolvedValue({ sent: false, provider: 'unconfigured' }),
  },
}))

vi.mock('@/components/exitguards-provider', () => ({
  useExitGuards: () => exitGuardsMock.current,
}))

const DEMO_SCAN_RESPONSE = vi.hoisted(() => ({
  walletPubkey: '95ddWCEqs7bX1vAPFXgAxNKmYkCvpQFiurCk4KWg2AST',
  isDemo: true,
  outputMint: 'USDC',
  outputSymbol: 'USDC',
  outputPriceUsd: 1,
  scannedAt: '2026-12-06T10:00:00Z',
  totalSplHoldings: 1,
  returnedCount: 1,
  attribution: 'Data provided by CoinGecko',
  holdings: [
    {
      mint: '5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump',
      symbol: 'Blep',
      name: 'Blep',
      decimals: 6,
      imageUrl: null,
      tokenProgram: 'spl',
      rawBalance: '100000000',
      spendableRaw: '100000000',
      spendableUi: 100,
      isFrozen: false,
      referencePriceUsd: 28.55,
      referenceValueUsd: 2855.55,
      outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      outputSymbol: 'USDC',
      executableOutRaw: '2418750000',
      executableOutUi: 2418.75,
      executableValueUsd: 2418.75,
      minOutRaw: '2382468750',
      minOutUi: 2382.47,
      exitGapPct: 15.3,
      priceImpactPct: 0.15,
      routeLabels: ['Raydium'],
      quoteExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      status: 'executable',
      statusReason: null,
      pinnedPool: {
        poolAddress: 'Pool111111111111111111111111111111111111111',
        poolName: 'Blep / SOL',
        poolCreatedAt: null,
        baselineReserveUsd: 26277,
        baselineAt: '2026-12-06T09:00:00Z',
        currentReserveUsd: 26277,
        lastCheckedAt: '2026-12-06T10:00:00Z',
        reserveChangePct: 0,
      },
      watch: { isWatched: false, thresholdPct: 20, lastAlertedAt: null },
      reserveHistory: [],
    },
  ],
}))

vi.mock('@/lib/api', () => ({
  fetchHealth: vi.fn().mockResolvedValue({ ok: true, service: 'exitguards-backend' }),
  fetchDemoScan: vi.fn().mockResolvedValue(DEMO_SCAN_RESPONSE),
  fetchWalletScan: vi.fn().mockResolvedValue({
    ...DEMO_SCAN_RESPONSE,
    isDemo: false,
    holdings: [],
    returnedCount: 0,
    totalSplHoldings: 0,
  }),
}))

describe('HomeScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    walletMock.current.account = undefined
    exitGuardsMock.current.demoMode = true
    exitGuardsMock.current.isHydrating = false
    exitGuardsMock.current.onboardingCompleted = true
    exitGuardsMock.current.isSessionVerified = false
  })

  it('shows step-by-step onboarding on first launch and asks for notifications at the final step', async () => {
    exitGuardsMock.current.onboardingCompleted = false
    exitGuardsMock.current.demoMode = false

    const screen = await renderWithProviders(<HomeScreen />)
    expect(await screen.findByText('Paper prices can lie')).toBeTruthy()

    await fireEvent.press(screen.getByTestId('onboarding-next'))
    await fireEvent.press(screen.getByTestId('onboarding-next'))

    const enableBtn = await screen.findByTestId('onboarding-enable-notifications')
    await fireEvent.press(enableBtn)
    expect(exitGuardsMock.current.refreshPushSetup).toHaveBeenCalledOnce()
    expect(exitGuardsMock.current.completeOnboarding).toHaveBeenCalledOnce()
  })

  it('shows clean 2-option intro screen when disconnected and not in demo mode', async () => {
    exitGuardsMock.current.demoMode = false

    const screen = await renderWithProviders(<HomeScreen />)
    expect(await screen.findByText('Exit Guards')).toBeTruthy()
    expect(screen.getByText('Connect Wallet')).toBeTruthy()

    await fireEvent.press(screen.getByTestId('view-demo-button'))
    expect(exitGuardsMock.current.setDemoMode).toHaveBeenCalledWith(true)
  })

  it('renders all 3 exit-truth numbers, CoinGecko attribution, and forwards demo context on 5s test alert', async () => {
    const screen = await renderWithProviders(<HomeScreen />)

    expect(await screen.findByText('Blep')).toBeTruthy()
    expect(screen.getByText('2,855.55 USDC')).toBeTruthy()
    expect(screen.getAllByText('2,418.75 USDC').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('2,382.46875 USDC')).toBeTruthy()
    expect(screen.getByText('-15.3% loss')).toBeTruthy()
    expect(screen.getByText(/Data by/)).toBeTruthy()

    await fireEvent.press(screen.getByTestId('send-local-alert-button'))
    expect(exitGuardsMock.current.triggerLocalTestAlert).toHaveBeenCalledWith({
      mint: '5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump',
      symbol: 'Blep',
      isDemo: true,
      wallet: '95ddWCEqs7bX1vAPFXgAxNKmYkCvpQFiurCk4KWg2AST',
      delaySeconds: 5,
    })
  })

  it('shows full-screen Verify Wallet gate with Sign to Verify when wallet is connected and unverified', async () => {
    walletMock.current.account = { address: TEST_ADDRESS, label: 'Test Wallet' }
    exitGuardsMock.current.demoMode = false

    const screen = await renderWithProviders(<HomeScreen />)
    expect(await screen.findByText('Verify your wallet')).toBeTruthy()
    const signBtn = screen.getByText('Sign to Verify')
    expect(signBtn).toBeTruthy()

    await fireEvent.press(signBtn)
    expect(exitGuardsMock.current.signSession).toHaveBeenCalledOnce()
  })

  it('waits on blank canvas while wallet authorization is restoring so intro screen does not flash', async () => {
    walletMock.current.isRestoring = true
    exitGuardsMock.current.demoMode = false

    const screen = await renderWithProviders(<HomeScreen />)
    expect(screen.queryByTestId('intro-screen')).toBeNull()
    walletMock.current.isRestoring = false
  })

  it('never displays a fictitious -100% loss when output USD price is unavailable', async () => {
    const api = await import('@/lib/api')
    vi.mocked(api.fetchDemoScan).mockResolvedValueOnce({
      ...DEMO_SCAN_RESPONSE,
      outputSymbol: 'SKR',
      outputPriceUsd: null,
      holdings: [
        {
          ...DEMO_SCAN_RESPONSE.holdings[0],
          tokenProgram: 'spl' as const,
          status: 'executable' as const,
          outputSymbol: 'SKR' as const,
          executableOutUi: 250,
          executableValueUsd: null,
          exitGapPct: null,
        },
      ],
    })

    const screen = await renderWithProviders(<HomeScreen />)
    expect((await screen.findAllByText('250 SKR')).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(/-100\.0% vs paper/)).toBeNull()
    expect(screen.getByText(/Spot price unavailable for comparison/)).toBeTruthy()
  })

  it('renders an unavailable hero state instead of 0 USDC when holdings exist but zero quotes succeed', async () => {
    const api = await import('@/lib/api')
    vi.mocked(api.fetchDemoScan).mockResolvedValueOnce({
      ...DEMO_SCAN_RESPONSE,
      outputSymbol: 'USDC' as const,
      holdings: [
        {
          ...DEMO_SCAN_RESPONSE.holdings[0],
          tokenProgram: 'spl' as const,
          status: 'no_route' as const,
          statusReason: 'No Jupiter route available',
          outputSymbol: 'USDC' as const,
          executableOutRaw: null,
          executableOutUi: null,
          executableValueUsd: null,
          minOutRaw: null,
          minOutUi: null,
          exitGapPct: null,
        },
      ],
    })

    const screen = await renderWithProviders(<HomeScreen />)
    expect(await screen.findByText('Quotes unavailable')).toBeTruthy()
    expect(screen.queryByText('0 USDC')).toBeNull()
    expect(screen.getByText('0 of 1 tokens quoted')).toBeTruthy()
  })
})
