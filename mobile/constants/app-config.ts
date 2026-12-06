import { DappIdentity } from '@solana-mobile/seeker-connect-react-native';
import { createSolanaMainnet, SolanaCluster } from '@wallet-ui/react-native-kit';

export const SAMPLE_DEEP_LINK_MINT =
  '5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump';

export const SAMPLE_DEMO_WALLET =
  '95ddWCEqs7bX1vAPFXgAxNKmYkCvpQFiurCk4KWg2AST';

export const DEFAULT_API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL?.trim() || 'http://10.0.2.2:3101';

export class AppConfig {
  static identity: DappIdentity = {
    name: 'ExitGuard',
    uri: 'https://exitguard.app',
  };

  static mainnetCluster: SolanaCluster = createSolanaMainnet({
    url: 'https://api.mainnet-beta.solana.com',
  });

  static apiPresets = [
    { label: 'Android Emulator', url: 'http://10.0.2.2:3101' },
    { label: 'USB (adb reverse)', url: 'http://127.0.0.1:3101' },
  ];
}
