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
