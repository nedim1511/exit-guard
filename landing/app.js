(() => {
  'use strict';

  // Illustrative conversion rates for interactive USDC / SOL / SKR preview
  const OUTPUT_RATES = {
    USDC: { perUsd: 1, decimals: 2, symbol: 'USDC' },
    SOL: { perUsd: 1 / 168.5, decimals: 3, symbol: 'SOL' },
    SKR: { perUsd: 2.45, decimals: 2, symbol: 'SKR' },
  };

  const HOLDINGS = {
    float: {
      symbol: 'FLOAT',
      initials: 'FL',
      avatarClass: 'av-coral',
      balance: '148,500 FLOAT',
      paperUsd: 2148.0,
      exitUsd: 1412.8,
      minUsd: 1384.54,
      gapPct: 34.2,
      keptPct: 66,
      tone: 'danger',
      gapLabel: '-34.2% vs paper · High slippage',
      barClass: 'fill-coral',
      textClass: 'text-coral',
      heading: 'High slippage exposed before you sign',
      description:
        'CoinGecko spot values this position at $2,148.00, while a full-balance Jupiter quote clears at $1,412.80—a 34.2% exit gap hidden by standard wallets.',
      routeBase: 'Raydium CPMM',
      poolName: 'Current reserve · Raydium CPMM',
      reserveUsd: '$18,420',
      reserveDelta: '-14.6%',
      reserveToneClass: 'text-amber',
      watching: true,
    },
    orbt: {
      symbol: 'ORBT',
      initials: 'OR',
      avatarClass: 'av-amber',
      balance: '42,100 ORBT',
      paperUsd: 1640.0,
      exitUsd: 1439.92,
      minUsd: 1411.12,
      gapPct: 12.2,
      keptPct: 88,
      tone: 'warn',
      gapLabel: '-12.2% vs paper · Moderate loss',
      barClass: 'fill-amber',
      textClass: 'text-amber',
      heading: 'Shrinking pool depth caught at -20%',
      description:
        'Pinned Meteora DLMM reserves fell from $48,200 to $36,240 across 60s batched polls. Push alerts deep-link straight into this live exit quote.',
      routeBase: 'Meteora DLMM',
      poolName: 'Current reserve · Meteora DLMM',
      reserveUsd: '$36,240',
      reserveDelta: '-24.8%',
      reserveToneClass: 'text-coral',
      watching: true,
    },
    jupx: {
      symbol: 'JUPX',
      initials: 'JU',
      avatarClass: 'av-emerald',
      balance: '1,120 JUPX',
      paperUsd: 920.4,
      exitUsd: 912.15,
      minUsd: 907.59,
      gapPct: 0.9,
      keptPct: 99,
      tone: 'good',
      gapLabel: '-0.9% vs paper · Clean exit',
      barClass: 'fill-emerald',
      textClass: 'text-emerald',
      heading: 'Deep pools verified cleanly in emerald',
      description:
        'Exit Guards color-codes clean exits (<5%), moderate losses (5–15%), and severe slippage (≥15%) so you instantly separate liquid holdings from traps.',
      routeBase: 'Orca Whirlpool',
      poolName: 'Current reserve · Orca Whirlpool',
      reserveUsd: '$412,800',
      reserveDelta: '+3.4%',
      reserveToneClass: 'text-emerald',
      watching: false,
    },
  };

  let activeHoldingKey = 'float';
  let activeOutput = 'USDC';
  let quoteTtlSeconds = 45;

  function formatOutputAmount(usdAmount, outputSymbol) {
    const spec = OUTPUT_RATES[outputSymbol] || OUTPUT_RATES.USDC;
    const amount = usdAmount * spec.perUsd;
    return `${amount.toLocaleString('en-US', {
      minimumFractionDigits: spec.decimals,
      maximumFractionDigits: spec.decimals,
    })} ${spec.symbol}`;
  }

  // Live Quote Studio elements
  const studioAmbient = document.getElementById('studio-ambient');
  const studioHeading = document.getElementById('studio-heading');
  const studioDescription = document.getElementById('studio-description');
  const studioRoute = document.getElementById('studio-route');

  const swAvatar = document.getElementById('sw-avatar');
  const swSymbol = document.getElementById('sw-symbol');
  const swBalance = document.getElementById('sw-balance');
  const swPayout = document.getElementById('sw-payout');
  const swGap = document.getElementById('sw-gap');
  const swKeptLabel = document.getElementById('sw-kept-label');
  const swBarFill = document.getElementById('sw-bar-fill');
  const swPaper = document.getElementById('sw-paper');
  const swMin = document.getElementById('sw-min');
  const swReserve = document.getElementById('sw-reserve');
  const swPoolName = document.getElementById('sw-pool-name');
  const swReserveDelta = document.getElementById('sw-reserve-delta');
  const swWatchBtn = document.getElementById('sw-watch-btn');
  const swWatchIcon = document.getElementById('sw-watch-icon');
  const swWatchLabel = document.getElementById('sw-watch-label');
  const swCtaBtn = document.getElementById('sw-cta-btn');
  const swTtl = document.getElementById('sw-ttl');
  const swFreshBtn = document.getElementById('sw-fresh-btn');

  function renderStudio() {
    const h = HOLDINGS[activeHoldingKey];
    if (!h) return;

    if (studioAmbient) studioAmbient.setAttribute('data-tone', h.tone);
    if (studioHeading) studioHeading.textContent = h.heading;
    if (studioDescription) studioDescription.textContent = h.description;
    if (studioRoute) studioRoute.textContent = `${h.routeBase} → ${activeOutput}`;

    if (swAvatar) {
      swAvatar.textContent = h.initials;
      swAvatar.className = `sw-avatar ${h.avatarClass}`;
    }
    if (swSymbol) swSymbol.textContent = h.symbol;
    if (swBalance) swBalance.textContent = h.balance;
    if (swPayout) swPayout.textContent = formatOutputAmount(h.exitUsd, activeOutput);
    if (swGap) {
      swGap.textContent = h.gapLabel;
      swGap.className = `sw-hero-gap tabular ${h.textClass}`;
    }
    if (swKeptLabel) swKeptLabel.textContent = `${h.keptPct}% of paper value`;
    if (swBarFill) {
      swBarFill.style.width = `${h.keptPct}%`;
      swBarFill.className = `sw-bar-fill ${h.barClass}`;
    }
    if (swPaper) swPaper.textContent = formatOutputAmount(h.paperUsd, activeOutput);
    if (swMin) swMin.textContent = formatOutputAmount(h.minUsd, activeOutput);
    if (swReserve) swReserve.textContent = h.reserveUsd;
    if (swPoolName) swPoolName.textContent = h.poolName;
    if (swReserveDelta) {
      swReserveDelta.textContent = h.reserveDelta;
      swReserveDelta.className = `sw-pool-delta tabular ${h.reserveToneClass}`;
    }
    if (swCtaBtn) swCtaBtn.textContent = `Exit 100% ${h.symbol} → ${activeOutput}`;

    // Watch toggle button state
    if (swWatchBtn && swWatchIcon && swWatchLabel) {
      swWatchBtn.classList.toggle('is-watching', h.watching);
      swWatchBtn.setAttribute('aria-pressed', String(h.watching));
      swWatchIcon.textContent = h.watching ? '✓' : '+';
      swWatchLabel.textContent = h.watching ? 'Watching' : 'Watch';
    }

    // Holding tabs active state
    document.querySelectorAll('[data-holding]').forEach((btn) => {
      const isSelected = btn.getAttribute('data-holding') === activeHoldingKey;
      btn.classList.toggle('is-active', isSelected);
      btn.setAttribute('aria-selected', String(isSelected));
    });

    // Output currency segmented buttons
    document.querySelectorAll('[data-output]').forEach((btn) => {
      const isSelected = btn.getAttribute('data-output') === activeOutput;
      btn.classList.toggle('is-active', isSelected);
      btn.setAttribute('aria-checked', String(isSelected));
    });
  }

  function resetQuoteTimer() {
    quoteTtlSeconds = 45;
    if (swTtl) swTtl.textContent = String(quoteTtlSeconds);
    if (swFreshBtn) swFreshBtn.classList.remove('is-expiring');
  }

  document.querySelectorAll('[data-holding]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-holding');
      if (key && HOLDINGS[key]) {
        activeHoldingKey = key;
        resetQuoteTimer();
        renderStudio();
      }
    });
  });

  document.querySelectorAll('[data-output]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const out = btn.getAttribute('data-output');
      if (out && OUTPUT_RATES[out]) {
        activeOutput = out;
        resetQuoteTimer();
        renderStudio();
      }
    });
  });

  if (swWatchBtn) {
    swWatchBtn.addEventListener('click', () => {
      const h = HOLDINGS[activeHoldingKey];
      if (!h) return;
      h.watching = !h.watching;
      renderStudio();
    });
  }

  if (swFreshBtn) {
    swFreshBtn.addEventListener('click', resetQuoteTimer);
  }

  // Subtle live quote freshness countdown (mirrors 45s quote TTL in mobile/app/holding/[mint].tsx)
  setInterval(() => {
    quoteTtlSeconds = quoteTtlSeconds <= 1 ? 45 : quoteTtlSeconds - 1;
    if (swTtl) swTtl.textContent = String(quoteTtlSeconds);
    if (swFreshBtn) swFreshBtn.classList.toggle('is-expiring', quoteTtlSeconds <= 10);
  }, 1000);

  // Pool Radar Accordion & Visual Mode Switcher
  const accItems = document.querySelectorAll('[data-radar-mode]');
  const radarPanels = document.querySelectorAll('[data-radar-panel]');

  accItems.forEach((item) => {
    item.addEventListener('click', () => {
      const mode = item.getAttribute('data-radar-mode');
      if (!mode) return;
      accItems.forEach((btn) => {
        const open = btn === item;
        btn.classList.toggle('is-open', open);
        btn.setAttribute('aria-expanded', String(open));
      });
      radarPanels.forEach((panel) => {
        panel.classList.toggle('is-active', panel.getAttribute('data-radar-panel') === mode);
      });
    });
  });

  // 3-Step Seeker Flow Interactive Switcher
  const stepCards = document.querySelectorAll('[data-step]');
  const stepScreens = document.querySelectorAll('[data-step-screen]');

  stepCards.forEach((card) => {
    card.addEventListener('click', () => {
      const idx = card.getAttribute('data-step');
      if (idx === null) return;
      stepCards.forEach((c) => {
        const active = c === card;
        c.classList.toggle('is-active', active);
        c.setAttribute('aria-selected', String(active));
      });
      stepScreens.forEach((scr) => {
        scr.classList.toggle('is-active', scr.getAttribute('data-step-screen') === idx);
      });
    });
  });

  // Seeker Release Modal
  const modalBackdrop = document.getElementById('seeker-modal');
  let lastFocused = null;

  function openModal() {
    if (!modalBackdrop) return;
    lastFocused = document.activeElement;
    modalBackdrop.hidden = false;
    document.body.style.overflow = 'hidden';
    const closeBtn = modalBackdrop.querySelector('[data-close-modal]');
    if (closeBtn) closeBtn.focus();
  }

  function closeModal() {
    if (!modalBackdrop || modalBackdrop.hidden) return;
    modalBackdrop.hidden = true;
    document.body.style.overflow = '';
    if (lastFocused && typeof lastFocused.focus === 'function') {
      lastFocused.focus();
    }
  }

  document.querySelectorAll('[data-open-modal="seeker-modal"]').forEach((btn) => {
    btn.addEventListener('click', openModal);
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', closeModal);
  });

  if (modalBackdrop) {
    modalBackdrop.addEventListener('click', (e) => {
      if (e.target === modalBackdrop) closeModal();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });

  // Copy Demo Wallet Address
  const copyBtn = document.getElementById('copy-demo-wallet');
  const demoCode = document.getElementById('demo-wallet-code');
  if (copyBtn && demoCode) {
    copyBtn.addEventListener('click', async () => {
      const text = demoCode.textContent.trim();
      try {
        await navigator.clipboard.writeText(text);
        copyBtn.textContent = 'Copied';
        setTimeout(() => {
          copyBtn.textContent = 'Copy';
        }, 1600);
      } catch {
        copyBtn.textContent = 'Select';
      }
    });
  }

  renderStudio();
})();
