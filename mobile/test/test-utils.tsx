import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react-native';
import { Address } from '@solana/kit';
import { ReactElement } from 'react';
import { vi } from 'vitest';

export const TEST_ADDRESS = 'GsbwXfJraMomNxBcjK9jJ3YuPBQTd7pTvbwEfJvvZoP1' as Address;

export async function renderWithProviders(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: 0, retry: false, staleTime: 0 } },
  });

  const screen = await render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
  );

  return Object.assign(screen, { queryClient });
}

export function createSeekerWalletMock(options?: {
  account?: { address: Address; label: string } | null;
}) {
  return {
    account:
      options?.account === undefined
        ? { address: TEST_ADDRESS, label: 'Test Wallet' }
        : options.account,
    chain: 'solana:mainnet',
    connect: vi.fn(() =>
      Promise.resolve({ address: TEST_ADDRESS, label: 'Test Wallet' })
    ),
    disconnect: vi.fn(),
    identity: { name: 'ExitGuards', uri: 'https://exitguards.com' },
    sendRawTransaction: vi.fn((_txBytes: Uint8Array) =>
      Promise.resolve('SignatureFromMockedWallet')
    ),
    signMessages: vi.fn((_message: Uint8Array) =>
      Promise.resolve(new Uint8Array(64))
    ),
  };
}
