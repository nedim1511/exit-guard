# Exit Guards Mobile (`com.exitguards.app`)

Native Android Solana Mobile app for **Solana Seeker**, scaffolded with `npx solana-mobile@latest create mobile --template expo-kit-minimal` and powered by `@solana-mobile/seeker-connect-react-native`, Expo Router, React Query, and strict HTTPS backend APIs at `https://exitguards.com`.

## Key Features

- **Real Exit Truth First**: Compares CoinGecko reference value against a live full-position Jupiter quote to **USDC**, **SOL**, or **SKR**, surfacing exact Exit Gap % and raw integer `minOutRaw`.
- **Seeker Connect / MWA**: Fee-free `signMessage` session verification (`0 SOL` required), 1-tap read-only Demo Wallet preview, and `signAndSendTransactions` exit execution with on-chain receipt verification.
- **Pool Reserve Alerts**: Local 5-second test alert + remote FCM push alerts on `-20%` pool USD reserve drops, deep-linking directly to `exitguards://holding/<mint>`.
- **Release Hardening**: Universal `arm64-v8a,x86_64` APK, strict HTTPS-only `network_security_config.xml`, `allowBackup="false"`, MWA/Seeker ProGuard keep rules, and mandatory release keystore signing.

## Scripts

```bash
npm install
npm test              # Vitest + React Native Testing Library (L1/L2)
npm run lint:check    # Expo ESLint check
npm run format:check  # Prettier formatting check
npm run ci            # typecheck + lint + format + test + Android prebuild
npm run android       # Build & launch debug client on connected device/emulator
npm run e2e           # FakeWallet emulator smoke test (see e2e/README.md)
```

## Building a Signed Universal Release APK

```bash
EXPO_PUBLIC_API_BASE_URL=https://exitguards.com npx expo prebuild -p android --clean
cd android
EXPO_PUBLIC_API_BASE_URL=https://exitguards.com \
EXITGUARDS_KEYSTORE_PATH=/path/to/exitguards-release.jks \
EXITGUARDS_KEYSTORE_PASSWORD=... \
EXITGUARDS_KEY_ALIAS=exitguards \
EXITGUARDS_KEY_PASSWORD=... \
./gradlew :app:assembleRelease
```

Verify the resulting APK (`android/app/build/outputs/apk/release/app-release.apk`) before distribution:

```bash
apksigner verify --print-certs android/app/build/outputs/apk/release/app-release.apk
```
