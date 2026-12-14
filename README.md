# ExitGuards — Position-Sized Exit Truth & Pool Reserve Alerts for Solana Seeker

- **Live Demo Video (Solana Seeker):** [Watch on YouTube](https://youtu.be/wZPrG7yXgJA)
- **Live Website & API:** [https://exitguards.com](https://exitguards.com) ([`/health`](https://exitguards.com/health))
- **Signed Universal APK (`arm64-v8a` + `x86_64`):** [Download `exitguards-v1.0.0-universal.apk`](https://github.com/nedim1511/exit-guard/releases/download/v1.0.0/exitguards-v1.0.0-universal.apk) ([Release `v1.0.0`](https://github.com/nedim1511/exit-guard/releases/tag/v1.0.0))

Built for the **CoinGecko × Superteam "Long Tail" Hackathon** (**Long Tail: Seeker Mobile Apps with CoinGecko Data** track).

ExitGuards is a native Android Solana Mobile app (built for Solana Seeker) and TypeScript/SQLite backend (`https://exitguards.com`) that exposes the real executable value of long-tail SPL holdings before you try to sell.

Wallets display a token's "paper value" (`spot price × balance`). On thin Solana pools, selling a full position incurs severe price impact, and pool USD reserves can fall rapidly. ExitGuards puts position-sized exit truth on the first screen:

1. **CoinGecko Reference Value** (`reference spot price × spendable balance`)
2. **Fresh Full-Position Jupiter Quote** (to **USDC**, **SOL**, or **SKR**) highlighting the exact **Exit Gap %**
3. **Minimum Received** after slippage and fees — followed after execution by the **Actual Credited Amount** verified from on-chain post-balance deltas.

Market & pool data provided by **[CoinGecko](https://www.coingecko.com)**.

---

## App Screenshots

Captured directly from the signed release APK (`com.exitguards.app`) connected to live mainnet data on `https://exitguards.com`:

| Portfolio Exit Truth (USDC/SOL/SKR) | Holding Exit Breakdown (`FLOAT`) | Pool Reserve Snapshots & Route | Background Push Alert (`-20%` Drop) |
| :---: | :---: | :---: | :---: |
| ![Home Portfolio Exit Truth](docs/screenshots/01-home-demo-usdc.png) | ![Holding Detail Exit Payout](docs/screenshots/02-holding-detail.png) | ![CoinGecko Pool Liquidity & Snapshots](docs/screenshots/03-pool-details.png) | ![Android Push Alert Notification](docs/screenshots/04-push-alert-notification.png) |

---

## How Solana Mobile Is Used (Seeker Scaffold)

The Android app in [`mobile/`](./mobile) was scaffolded directly using the official Solana Mobile CLI command:

```bash
npx solana-mobile@latest create mobile --template expo-kit-minimal --package-manager npm --skip-git --keep-example
```

- Uses **Seeker Connect / Mobile Wallet Adapter (MWA)** (`@solana-mobile/seeker-connect-react-native`).
- Includes a fee-free MWA `signMessage` session bind (`POST /api/auth/challenge` → `POST /api/auth/verify-session`) so zero-balance wallets and FakeWallet emulators can test MWA signing.
- Includes a 1-tap **Demo Wallet Preview (Read-Only)** backed by a live mainnet wallet holding illiquid long-tail tokens.
- Executes 1-tap exits via **MWA `signAndSendTransactions`** — swap transactions are built and RPC preflight-simulated on the backend **only after** tapping Confirm.

---

## How the CoinGecko Pro API Is Used (Server-Side Only)

All CoinGecko requests run strictly server-side in [`backend/src/services/coingecko.ts`](./backend/src/services/coingecko.ts) using `https://pro-api.coingecko.com/api/v3` and header `x-cg-pro-api-key`:

1. `GET /onchain/networks/solana/tokens/multi/{addresses}` — reference USD prices, decimals, metadata, and top pool relationships for wallet SPL holdings.
2. `GET /onchain/networks/solana/tokens/{mint}/pools?page=1` — fallback primary pool discovery (`pool_created_at`, `reserve_in_usd`) to pin a pool address and baseline timestamp.
3. `GET /onchain/networks/solana/pools/multi/{addresses}` — **batched reserve polling** (up to **50 unique watched pools per call** every 60s) stored as timestamped snapshots in SQLite.

> All API keys (`COINGECKO_API_KEY`, `JUPITER_API_KEY`, `SOLANA_RPC_URL`, Firebase credentials) remain strictly server-side and are never embedded in the APK.

---

## Repository Structure

```text
exitguards/
├── mobile/                 # Expo / React Native Seeker app (`npx solana-mobile@latest create`)
├── backend/                # Node.js + TypeScript + Express + SQLite API & reserve poller
├── landing/                # Static marketing & release landing page served at exitguards.com
├── deploy/                 # PM2 process config, VPS deploy script, and Nginx HTTPS config
├── DESIGN.md               # Dark neumorphism UI tokens and typography spec
├── .env.example            # Template environment variables
└── README.md
```

---

## Local Development Setup

### 1. Backend (`backend/`)

```bash
cp .env.example backend/.env
# Fill SOLANA_RPC_URL (Helius mainnet), COINGECKO_API_KEY, JUPITER_API_KEY
cd backend
npm install
npm test
npm run dev
```

Backend runs on `http://localhost:3101` (`GET /health`, `GET /api/demo/scan`, `GET /api/wallet/:pubkey/scan`, `GET /api/holding/:mint`, `POST /api/auth/challenge`, `POST /api/auth/verify-session`, `POST /api/auth/logout`, `POST /api/swap/build`, `POST /api/swap/verify`, `GET /api/watches`, `POST /api/watch`, `DELETE /api/watch/:mint`, `POST /api/push/test`).

### 2. Mobile (`mobile/`)

```bash
cd mobile
npm install
npm test
npx expo prebuild -p android
```

- Local debug builds default `API_BASE_URL` to `http://10.0.2.2:3101` (or `http://127.0.0.1:3101` with `adb reverse tcp:3101 tcp:3101`).
- Production Android release builds default `API_BASE_URL` to `https://exitguards.com`, enforce **strict HTTPS-only** (`network_security_config.xml`), and require `EXITGUARDS_KEYSTORE_PATH` (failing loudly if unset or blank). Local emulator release testing must explicitly opt in with `EXITGUARDS_ALLOW_LOCAL_HTTP=true` and `EXITGUARDS_ALLOW_DEBUG_SIGNING=true`.

### 3. Push Alerts (Local + Optional Remote FCM)

- **Local Test Alert (`Test Alert`):** Creates the `exitguards-alerts` Android notification channel before requesting permissions and schedules a local ~5s notification routed through the same cold-start deep-link handler (`exitguards://holding/<mint>`) — works on emulators without Google Play Services.
- **Remote FCM Push (`Send Remote Push` & `-20%` Pool Reserve Watcher):**
  - Place your gitignored `google-services.json` in `mobile/google-services.json` before `expo prebuild` / Gradle build (`app.config.ts` detects it automatically).
  - Set `FIREBASE_SERVICE_ACCOUNT_PATH` in `backend/.env` pointing to your gitignored Firebase Admin SDK JSON.

---

## Building the Universal Signed Release APK (`arm64-v8a` + `x86_64`)

```bash
cd mobile
npx expo prebuild -p android --clean
cd android
EXITGUARDS_KEYSTORE_PATH=/path/to/your-release.jks \
EXITGUARDS_KEYSTORE_PASSWORD=... \
EXITGUARDS_KEY_ALIAS=exitguards \
EXITGUARDS_KEY_PASSWORD=... \
./gradlew :app:assembleRelease
```

Output APK: `mobile/android/app/build/outputs/apk/release/app-release.apk` (configured with `reactNativeArchitectures=arm64-v8a,x86_64`).

---

## VPS Production Deployment (PM2 + Nginx HTTPS)

See [`deploy/ecosystem.config.cjs`](./deploy/ecosystem.config.cjs), [`deploy/deploy.sh`](./deploy/deploy.sh), and [`deploy/nginx-exitguards.conf.example`](./deploy/nginx-exitguards.conf.example) for running the backend behind TLS on a VPS (`https://exitguards.com`), then build the release APK with `EXPO_PUBLIC_API_BASE_URL=https://exitguards.com`.
