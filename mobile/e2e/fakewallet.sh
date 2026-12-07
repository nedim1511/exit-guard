#!/usr/bin/env bash
set -euo pipefail

# End-to-end smoke test for ExitGuards against MWA FakeWallet on an Android emulator/device.
# Prerequisites:
#   1. ExitGuards backend running on localhost:3101 (`adb reverse tcp:3101 tcp:3101`)
#   2. ExitGuards APK installed (`com.exitguards.app`)
#   3. FakeWallet installed (`com.solana.mobilewalletadapter.fakewallet`)

APP_PKG="com.exitguards.app"
FAKEWALLET_PKG="com.solana.mobilewalletadapter.fakewallet"
SAMPLE_MINT="5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump"
SNAP="/tmp/exitguards-e2e-ui.xml"

PASS=0
FAIL=0

ok()  { echo "  [PASS] $1"; PASS=$((PASS + 1)); }
bad() { echo "  [FAIL] $1: $2"; FAIL=$((FAIL + 1)); }

snap() {
  adb shell uiautomator dump /sdcard/eg_ui.xml >/dev/null 2>&1 || return 1
  adb shell cat /sdcard/eg_ui.xml > "$SNAP"
}

has_text() {
  grep -qF "$1" "$SNAP"
}

tap_text() {
  local pattern="$1"
  local bounds
  bounds=$(tr '>' '\n' < "$SNAP" | grep -F "$pattern" | grep -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' | head -1)
  if [ -z "$bounds" ]; then
    return 1
  fi
  local coords
  coords=$(echo "$bounds" | sed -E 's/bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]"/\1 \2 \3 \4/')
  read -r x1 y1 x2 y2 <<< "$coords"
  adb shell input tap $(( (x1 + x2) / 2 )) $(( (y1 + y2) / 2 ))
}

wait_for() {
  local pattern="$1"
  local tries="${2:-15}"
  for _ in $(seq 1 "$tries"); do
    if snap && has_text "$pattern"; then
      return 0
    fi
    sleep 1
  done
  return 1
}

echo "=== ExitGuards FakeWallet E2E ==="
adb shell pm list packages | grep -q "$APP_PKG" || { echo "Install $APP_PKG first"; exit 1; }
adb shell pm list packages | grep -q "$FAKEWALLET_PKG" || { echo "Install $FAKEWALLET_PKG first"; exit 1; }
adb reverse tcp:3101 tcp:3101 >/dev/null

# Fresh launch
adb shell pm clear "$APP_PKG" >/dev/null
adb shell am start -W -n "$APP_PKG/.MainActivity" >/dev/null

# Skip first-time onboarding if shown
if wait_for "Skip" 8; then
  tap_text 'text="Skip"' || true
fi

if wait_for "Connect Wallet" 15; then
  ok "intro screen renders with Connect Wallet and View Demo"
else
  bad "intro screen" "Connect Wallet not found"
fi

# 1. Connect via MWA FakeWallet
if tap_text 'text="Connect Wallet"' && wait_for "AUTHORIZE DAPP" 15; then
  tap_text 'resource-id="com.solana.mobilewalletadapter.fakewallet:id/btn_authorize"'
  if wait_for "Sign Session (0 SOL Fee)" 15; then
    ok "MWA connect succeeded"
  else
    bad "MWA connect" "Sign Session button did not appear"
  fi
else
  bad "MWA connect" "FakeWallet authorize prompt did not open"
fi

# 2. Fee-free signMessage session bind
if tap_text 'text="Sign Session (0 SOL Fee)"' && wait_for "SIGN MESSAGE(S)" 15; then
  tap_text 'resource-id="com.solana.mobilewalletadapter.fakewallet:id/btn_authorize"'
  if wait_for "Verified" 15; then
    ok "0-SOL MWA signMessage session verification succeeded"
  else
    bad "session bind" "Verified badge not shown"
  fi
else
  bad "session bind" "FakeWallet sign_payloads did not open"
fi

# 3. Empty-wallet Demo Wallet preview
if tap_text 'text="View Demo"' && wait_for "Demo Wallet" 15; then
  ok "empty-wallet 1-tap Demo Wallet preview loaded"
else
  bad "demo preview" "Demo Wallet holdings did not load"
fi

# 4. Local Test Alert trigger
if tap_text 'text="Send Test Alert (Local)"' && wait_for "Test alert sent" 10; then
  ok "local test alert scheduled"
else
  bad "local alert" "confirmation banner not shown"
fi

# 5. Cold-start URI deep link after force-stop
adb shell am force-stop "$APP_PKG"
adb shell am start -W -a android.intent.action.VIEW -d "exitguards://holding/${SAMPLE_MINT}" "$APP_PKG" >/dev/null
if wait_for "Real exit payout" 15 && has_text "Pool Liquidity"; then
  ok "cold-start deep link opened holding screen with pinned pool data"
else
  bad "cold-start deep link" "holding detail screen did not render"
fi

echo "=== Result: $PASS passed, $FAIL failed ==="
[ "$FAIL" -eq 0 ]
