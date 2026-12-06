import {
  DappIdentity,
  SeekerConnect,
  SeekerSignAndSendOptions,
  StoredAuthorization,
} from '@solana-mobile/seeker-connect-react-native';
import { Address, getBase58Decoder } from '@solana/kit';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { SolanaCluster } from '@wallet-ui/react-native-kit';
import { createContext, PropsWithChildren, useContext, useMemo } from 'react';

export interface SeekerWalletAccount {
  address: Address;
  label: string;
}

export interface SeekerWalletContextValue {
  account?: SeekerWalletAccount;
  isRestoring: boolean;
  chain: string;
  connect: () => Promise<SeekerWalletAccount>;
  disconnect: () => Promise<void>;
  identity: DappIdentity;
  sendRawTransaction: (
    txBytes: Uint8Array,
    options?: SeekerSignAndSendOptions
  ) => Promise<string>;
  signMessages: (message: Uint8Array) => Promise<Uint8Array>;
}

const SeekerWalletContext = createContext<SeekerWalletContextValue>(
  {} as SeekerWalletContextValue
);

export function useSeekerWallet() {
  return useContext(SeekerWalletContext);
}

export function SeekerWalletProvider({
  children,
  cluster,
  identity,
}: PropsWithChildren<{ cluster: SolanaCluster; identity: DappIdentity }>) {
  const chain = cluster.id;
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => ['seeker-authorization', chain], [chain]);
  const { data: authorization, isLoading: isRestoring } = useQuery({
    queryKey,
    queryFn: async () => {
      await SeekerConnect.configure({ chain, identity });
      const restored = await SeekerConnect.restore();
      return restored?.chain === chain ? restored : null;
    },
  });

  const value = useMemo<SeekerWalletContextValue>(() => {
    const account = toAccount(authorization);

    async function seeker() {
      await SeekerConnect.configure({ chain, identity });
      return SeekerConnect;
    }

    async function setAuthorization(next: StoredAuthorization | null) {
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, next);
    }

    function connected() {
      if (!account) throw new Error('Connect a wallet first');
      return account;
    }

    return {
      account,
      isRestoring,
      chain,
      identity,
      async connect() {
        const next = await (await seeker()).connect();
        await setAuthorization(next);
        return toAccount(next)!;
      },
      async disconnect() {
        await (await seeker()).disconnect();
        await setAuthorization(null);
      },
      async sendRawTransaction(txBytes, options) {
        connected();
        const [signature] = await (
          await seeker()
        ).signAndSendTransactions([txBytes], options);
        return getBase58Decoder().decode(signature);
      },
      async signMessages(message) {
        const { address } = connected();
        const [signed] = await (await seeker()).signMessages([address], [message]);
        return signed;
      },
    };
  }, [authorization, chain, identity, isRestoring, queryClient, queryKey]);

  return (
    <SeekerWalletContext.Provider value={value}>
      {children}
    </SeekerWalletContext.Provider>
  );
}

function toAccount(
  authorization: StoredAuthorization | null | undefined
): SeekerWalletAccount | undefined {
  const account = authorization?.accounts[0];
  return account
    ? { address: account.address as Address, label: account.label ?? account.address }
    : undefined;
}
