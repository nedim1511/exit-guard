import { DappIdentity } from '@solana-mobile/seeker-connect-react-native'
import { createSolanaMainnet, SolanaCluster } from '@wallet-ui/react-native-kit'

export const SAMPLE_DEEP_LINK_MINT = '5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump'

export const SAMPLE_DEMO_WALLET = '95ddWCEqs7bX1vAPFXgAxNKmYkCvpQFiurCk4KWg2AST'

const IS_DEV_RUNTIME = typeof __DEV__ !== 'undefined' && __DEV__

export const DEFAULT_API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL?.trim() ||
  (IS_DEV_RUNTIME ? 'http://10.0.2.2:3101' : 'https://exitguards.com')

export const APP_IDENTITY: DappIdentity = {
  name: 'Exit Guards',
  uri: 'https://exitguards.com',
  icon: '/favicon.ico',
}

export class AppConfig {
  static identity: DappIdentity = APP_IDENTITY

  static mainnetCluster: SolanaCluster = createSolanaMainnet({
    url: 'https://api.mainnet-beta.solana.com',
  })

  static apiPresets = [
    { label: 'Production', url: 'https://exitguards.com' },
    { label: 'Android Emulator', url: 'http://10.0.2.2:3101' },
    { label: 'USB (adb reverse)', url: 'http://127.0.0.1:3101' },
  ]
}
