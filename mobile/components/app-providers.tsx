import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PropsWithChildren } from 'react';
import { ExitGuardProvider } from '@/components/exitguard-provider';
import { SeekerWalletProvider } from '@/components/seeker-wallet-provider';
import { AppConfig } from '@/constants/app-config';
import { NetworkProvider } from '@/features/network/network-provider';

const queryClient = new QueryClient();

export function AppProviders({ children }: PropsWithChildren) {
  return (
    <QueryClientProvider client={queryClient}>
      <NetworkProvider
        networks={AppConfig.networks}
        render={({ selectedNetwork }) => (
          <SeekerWalletProvider cluster={selectedNetwork} identity={AppConfig.identity}>
            <ExitGuardProvider>{children}</ExitGuardProvider>
          </SeekerWalletProvider>
        )}
      />
    </QueryClientProvider>
  );
}
