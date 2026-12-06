export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  if (value >= 1000) {
    return `$${value.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (value >= 1) {
    return `$${value.toFixed(2)}`;
  }
  if (value >= 0.01) {
    return `$${value.toFixed(4)}`;
  }
  return `$${value.toPrecision(3)}`;
}

export function formatTokenAmount(
  value: number | null | undefined,
  symbol?: string
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  const formatted =
    value >= 1000
      ? value.toLocaleString('en-US', { maximumFractionDigits: 2 })
      : value >= 1
        ? value.toFixed(4).replace(/\.?0+$/, '')
        : value.toPrecision(4);
  return symbol ? `${formatted} ${symbol}` : formatted;
}

/**
 * Formats an exact integer token amount string using pure BigInt / string arithmetic
 * with zero floating-point rounding or 2^53 precision loss.
 */
export function formatExactRawTokenAmount(
  raw: string | null | undefined,
  decimals: number,
  symbol?: string
): string {
  if (!raw || !/^\d+$/.test(raw)) return '—';
  const value = BigInt(raw);
  if (decimals <= 0) {
    const intFormatted = addThousandsSeparators(value.toString());
    return symbol ? `${intFormatted} ${symbol}` : intFormatted;
  }

  const base = 10n ** BigInt(decimals);
  const whole = value / base;
  const frac = value % base;

  const wholeFormatted = addThousandsSeparators(whole.toString());
  if (frac === 0n) {
    return symbol ? `${wholeFormatted} ${symbol}` : wholeFormatted;
  }

  const fracPadded = frac.toString().padStart(decimals, '0').replace(/0+$/, '');
  const formatted = `${wholeFormatted}.${fracPadded}`;
  return symbol ? `${formatted} ${symbol}` : formatted;
}

function addThousandsSeparators(intStr: string): string {
  return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatShortAddress(addr: string, chars = 4): string {
  if (addr.length <= chars * 2 + 3) return addr;
  return `${addr.slice(0, chars)}…${addr.slice(-chars)}`;
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function describeExitGap(exitGapPct: number | null): string | null {
  if (exitGapPct === null || !Number.isFinite(exitGapPct)) return null;
  if (exitGapPct >= 0.1) {
    return `Full-position quote is ${exitGapPct.toFixed(1)}% below reference`;
  }
  if (exitGapPct <= -0.1) {
    return `Full-position quote is ${Math.abs(exitGapPct).toFixed(1)}% above reference`;
  }
  return 'Full-position quote is within 0.1% of reference';
}
