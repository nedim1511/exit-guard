import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PropsWithChildren } from 'react';
import { ExitGuardsProvider } from '@/components/exitguards-provider';
import { SeekerWalletProvider } from '@/components/seeker-wallet-provider';
import { AppConfig } from '@/constants/app-config';

const queryClient = new QueryClient();

export function AppProviders({ children }: PropsWithChildren) {
  return (
    <QueryClientProvider client={queryClient}>
      <SeekerWalletProvider
        cluster={AppConfig.mainnetCluster}
        identity={AppConfig.identity}
      >
        <ExitGuardsProvider>{children}</ExitGuardsProvider>
      </SeekerWalletProvider>
    </QueryClientProvider>
  );
}
