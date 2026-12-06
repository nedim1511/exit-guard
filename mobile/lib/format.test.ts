import { describe, expect, it } from 'vitest';
import {
  describeExitGap,
  formatExactRawTokenAmount,
  formatShortAddress,
  formatTokenAmount,
  formatUsd,
} from '@/lib/format';

describe('ExitGuards format helpers', () => {
  it('formats USD amounts clearly across magnitudes', () => {
    expect(formatUsd(null)).toBe('—');
    expect(formatUsd(1234.5)).toBe('$1,234.50');
    expect(formatUsd(12.345)).toBe('$12.35');
    expect(formatUsd(0.04567)).toBe('$0.0457');
  });

  it('formats token quantities with optional symbols', () => {
    expect(formatTokenAmount(2500.5, 'USDC')).toBe('2,500.5 USDC');
    expect(formatTokenAmount(1.25, 'SKR')).toBe('1.25 SKR');
  });

  it('formats exact BigInt raw token amounts without floating-point rounding loss', () => {
    expect(formatExactRawTokenAmount('1234567', 6, 'USDC')).toBe('1.234567 USDC');
    expect(formatExactRawTokenAmount('9007199254740993000001', 6, 'SKR')).toBe(
      '9,007,199,254,740,993.000001 SKR'
    );
    expect(formatExactRawTokenAmount('5000000', 6, 'USDC')).toBe('5 USDC');
    expect(formatExactRawTokenAmount(null, 6, 'USDC')).toBe('—');
  });

  it('formats short addresses and honest exit gap statements', () => {
    expect(formatShortAddress('95ddWCEqs7bX1vAPFXgAxNKmYkCvpQFiurCk4KWg2AST')).toBe(
      '95dd…2AST'
    );
    expect(describeExitGap(31.24)).toBe('Full-position quote is 31.2% below reference');
    expect(describeExitGap(-0.42)).toBe('Full-position quote is 0.4% above reference');
    expect(describeExitGap(null)).toBeNull();
  });
});
