import { fireEvent } from '@testing-library/react-native'
import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import HoldingDetailScreen from '@/app/holding/[mint]'
import { renderWithProviders, TEST_ADDRESS } from '@/test/test-utils'

const mockReplace = vi.fn()
const routeParams = vi.hoisted(() => ({
  current: {
    mint: '5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump',
  } as Record<string, string>,
}))
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ replace: mockReplace }),
  useLocalSearchParams: () => routeParams.current,
}))

vi.mock('@solana-mobile/seeker-connect-react-native', () => ({
  SeekerConnectError: class extends Error {
    code = 'wallet-error'
  },
}))

const sendRawTransaction = vi.fn()
vi.mock('@/components/seeker-wallet-provider', () => ({
  useSeekerWallet: () => ({
    account: { address: TEST_ADDRESS, label: 'Funded Wallet' },
    connect: vi.fn(),
    sendRawTransaction,
  }),
}))

const exitGuardsMocks = vi.hoisted(() => ({
  signSession: vi.fn(),
  clearSession: vi.fn(),
}))

vi.mock('@/components/exitguards-provider', () => ({
  useExitGuards: () => ({
    apiBaseUrl: 'https://api.exitguards.com',
    outputMint: 'USDC',
    setOutputMint: vi.fn(),
    sessionToken: 'session-token-123456',
    isSessionVerified: true,
    signSession: exitGuardsMocks.signSession,
    clearSession: exitGuardsMocks.clearSession,
    pushToken: null,
  }),
}))

const apiMocks = vi.hoisted(() => ({
  fetchHoldingDetail: vi.fn(),
  buildSwapTx: vi.fn(),
  registerWatch: vi.fn(),
  removeWatch: vi.fn(),
}))

vi.mock('@/lib/api', () => ({
  ApiError: class extends Error {
    constructor(
      message: string,
      public status: number,
      public code?: string,
    ) {
      super(message)
    }
  },
  fetchHoldingDetail: apiMocks.fetchHoldingDetail,
  buildSwapTx: apiMocks.buildSwapTx,
  registerWatch: apiMocks.registerWatch,
  removeWatch: apiMocks.removeWatch,
}))

describe('HoldingDetailScreen confirm floor guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiMocks.fetchHoldingDetail.mockResolvedValue({
      attribution: 'Data provided by CoinGecko',
      holding: {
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
        referencePriceUsd: 1,
        referenceValueUsd: 100,
        outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        outputSymbol: 'USDC',
        executableOutRaw: '99000000',
        executableOutUi: 99,
        executableValueUsd: 99,
        minOutRaw: '98500000',
        minOutUi: 98.5,
        exitGapPct: 1,
        priceImpactPct: 0.01,
        routeLabels: ['Raydium'],
        quoteExpiresAt: new Date(Date.now() + 60_000).toISOString(),
        status: 'executable',
        statusReason: null,
        pinnedPool: null,
        watch: { isWatched: false, thresholdPct: 20, lastAlertedAt: null },
        reserveHistory: [],
      },
    })
  })

  it('refuses to call MWA sendRawTransaction if rebuilt minOutRaw drops below reviewed floor', async () => {
    apiMocks.buildSwapTx.mockResolvedValueOnce({
      swapTransactionBase64: 'AQID',
      txMessageHash: 'a'.repeat(64),
      lastValidBlockHeight: 500_000,
      prioritizationFeeLamports: 5000,
      simulation: { ok: true, unitsConsumed: 100_000 },
      quote: {
        inputMint: '5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump',
        outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        outputSymbol: 'USDC',
        inAmountRaw: '100000000',
        inAmountUi: 100,
        expectedOutRaw: '99000000',
        expectedOutUi: 99,
        minOutRaw: '97515000', // worse than reviewed 98500000
        minOutUi: 97.515,
        priceImpactPct: 0.01,
        routeLabels: ['Raydium'],
        slippageBps: 150,
        expiresAt: new Date(Date.now() + 45_000).toISOString(),
      },
    })

    const screen = await renderWithProviders(<HoldingDetailScreen />)
    const openBtn = await screen.findByTestId('open-exit-confirm')
    await fireEvent.press(openBtn)

    const confirmBtn = await screen.findByTestId('confirm-exit-sign')
    await fireEvent.press(confirmBtn)

    expect(apiMocks.buildSwapTx).toHaveBeenCalledWith(
      'https://api.exitguards.com',
      expect.objectContaining({
        expectedMinOutRaw: '98500000',
      }),
    )
    expect(sendRawTransaction).not.toHaveBeenCalled()
    expect(await screen.findByText(/dropped below your reviewed floor/i)).toBeTruthy()
  })

  it('allows exiting a token with a valid Jupiter route even when CoinGecko spot price is missing', async () => {
    apiMocks.fetchHoldingDetail.mockResolvedValueOnce({
      attribution: 'Data provided by CoinGecko',
      outputPriceUsd: 1,
      holding: {
        mint: '5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump',
        symbol: 'LONGTAIL',
        name: 'Long Tail',
        decimals: 6,
        imageUrl: null,
        tokenProgram: 'spl',
        rawBalance: '100000000',
        spendableRaw: '100000000',
        spendableUi: 100,
        isFrozen: false,
        referencePriceUsd: null,
        referenceValueUsd: null,
        outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        outputSymbol: 'USDC',
        executableOutRaw: '42000000',
        executableOutUi: 42,
        executableValueUsd: 42,
        minOutRaw: '41000000',
        minOutUi: 41,
        exitGapPct: null,
        priceImpactPct: 0.05,
        routeLabels: ['Raydium'],
        quoteExpiresAt: new Date(Date.now() + 60_000).toISOString(),
        quoteTtlMs: 45_000,
        status: 'missing_reference_price',
        statusReason: 'CoinGecko spot reference price unavailable',
        pinnedPool: null,
        watch: { isWatched: false, thresholdPct: 20, lastAlertedAt: null },
        reserveHistory: [],
      },
    })

    const screen = await renderWithProviders(<HoldingDetailScreen />)
    const openBtn = await screen.findByTestId('open-exit-confirm')
    expect(openBtn.props.accessibilityState?.disabled).toBe(false)
    await fireEvent.press(openBtn)
    expect(await screen.findByTestId('confirm-exit-sign')).toBeTruthy()
  })

  it('opens read-only without Exit or Watch controls when a notification targets a different wallet', async () => {
    const otherWallet = '95ddWCEqs7bX1vAPFXgAxNKmYkCvpQFiurCk4KWg2AST'
    routeParams.current = {
      mint: '5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump',
      wallet: otherWallet,
    }

    try {
      const screen = await renderWithProviders(<HoldingDetailScreen />)
      expect(await screen.findByTestId('wallet-mismatch-banner')).toBeTruthy()
      expect(screen.queryByTestId('open-exit-confirm')).toBeNull()
      expect(apiMocks.fetchHoldingDetail).toHaveBeenCalledWith(
        'https://api.exitguards.com',
        '5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump',
        expect.objectContaining({
          walletPubkey: otherWallet,
          sessionToken: null,
        }),
      )
    } finally {
      routeParams.current = {
        mint: '5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump',
      }
    }
  })
})
