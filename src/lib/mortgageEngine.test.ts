import { describe, expect, it } from 'vitest';
import {
  analyzeBankOfIsraelOct2026Pti,
  analyzeRefinance,
  estimateEarlyRepaymentFee,
  estimateInsuranceSavings,
  normalizeIsraeliMobile,
  simulateTrack,
  spitzerPayment,
  type MortgageTrack,
} from './mortgageEngine';
import { parseBankStatementText } from './statementParser';

describe('Israeli Mortgage Math Engine', () => {
  it('calculates exact Spitzer monthly payment', () => {
    // ₪1,000,000 at 5.0% for 20 years (240 months) ≈ ₪6,599.56
    const pmt = spitzerPayment(1_000_000, 5.0, 240);
    expect(Math.round(pmt)).toBe(6600);
  });

  it('captures hidden CPI compounding cost on CPI-linked tracks (ק"צ)', () => {
    const katz: MortgageTrack = {
      id: 't1',
      type: 'katz',
      balance: 400_000,
      annualRatePct: 3.8,
      remainingMonths: 240,
    };
    const res = simulateTrack(katz, 2.5);
    // Peak payment should be significantly higher than first month payment due to 2.5% annual CPI
    expect(res.peakMonthPayment).toBeGreaterThan(res.firstMonthPayment * 1.45);
    expect(res.cpiExtraCost).toBeGreaterThan(100_000);
  });

  it('reproduces Bank of Israel Oct 1, 2026 Circular 2852 PTI impact accurately', () => {
    // Verified published Oct 2026 example:
    // Net income ₪20,000, existing mortgage ₪6,000, other obligations ₪2,700 (car 1,200 + consumer 1,500)
    // Pre-Oct 2026 max new payment = 0.5 * (20,000 - 2,700 - 6,000) = ₪5,650 (~₪856K at 5% / 20y)
    // Post-Oct 2026 max new payment = 0.5 * (20,000 - 2,700) - 6,000 = ₪2,650 (~₪401K at 5% / 20y)
    // Exact drop = ₪3,000/mo (~₪455K loan drop)
    const pti = analyzeBankOfIsraelOct2026Pti({
      netMonthlyIncome: 20_000,
      otherFixedMonthlyObligations: 2_700,
      existingMortgagePayment: 6_000,
      requestedNewLoanRatePct: 5.0,
      requestedNewLoanYears: 20,
    });

    expect(pti.oldMaxNewPayment).toBe(5650);
    expect(pti.newMaxNewPayment).toBe(2650);
    expect(pti.monthlyCapacityDrop).toBe(3000);
    expect(pti.oldMaxNewLoan).toBeGreaterThan(850_000);
    expect(pti.oldMaxNewLoan).toBeLessThan(862_000);
    expect(pti.newMaxNewLoan).toBeGreaterThan(398_000);
    expect(pti.newMaxNewLoan).toBeLessThan(406_000);
    expect(pti.loanCapacityDrop).toBeGreaterThan(450_000);
    expect(pti.impactSeverity).toBe('severe');
  });

  it('identifies high refinance savings & Grade A lead for 2023-2024 high-rate + CPI mortgage', () => {
    const tracks: MortgageTrack[] = [
      { id: '1', type: 'prime', balance: 400_000, annualRatePct: 6.1, remainingMonths: 264, yearsSinceOrigination: 3 },
      { id: '2', type: 'kalatz', balance: 450_000, annualRatePct: 5.45, remainingMonths: 240, yearsSinceOrigination: 3 },
      { id: '3', type: 'katz', balance: 350_000, annualRatePct: 3.9, remainingMonths: 264, yearsSinceOrigination: 3 },
    ];

    const result = analyzeRefinance(tracks, 2.5);
    expect(result.totalBalance).toBe(1_200_000);
    expect(result.netLifetimeSavings).toBeGreaterThan(80_000);
    expect(result.verdict).toBe('high');
    expect(result.leadGrade).toBe('A');
    expect(result.breakEvenMonths).not.toBeNull();
  });

  it('applies statutory tenure discounts to early repayment fees', () => {
    const base: MortgageTrack = {
      id: 'k1',
      type: 'kalatz',
      balance: 500_000,
      annualRatePct: 5.65,
      remainingMonths: 240,
      yearsSinceOrigination: 1,
    };
    const fee1y = estimateEarlyRepaymentFee(base);
    const fee5y = estimateEarlyRepaymentFee({ ...base, yearsSinceOrigination: 5 });
    expect(fee1y).toBeGreaterThan(0);
    expect(fee5y).toBeCloseTo(fee1y * 0.7, -1);
  });

  it('estimates mortgage insurance savings cleanly', () => {
    const ins = estimateInsuranceSavings(1_000_000, 240, 20);
    expect(ins.monthlySavings).toBeGreaterThan(80);
    expect(ins.lifetimeSavings).toBeGreaterThan(15_000);
  });

  it('normalizes valid Israeli mobile numbers and rejects invalid ones', () => {
    expect(normalizeIsraeliMobile('054-123-4567')).toBe('+972541234567');
    expect(normalizeIsraeliMobile('972529876543')).toBe('+972529876543');
    expect(normalizeIsraeliMobile('03-5551234')).toBeNull();
    expect(normalizeIsraeliMobile('12345')).toBeNull();
  });

  it('parses pasted Hebrew bank payoff report lines locally', () => {
    const sample = `
      פריים | יתרה: 360,000 ₪ | ריבית: 5.95% | 22 שנים
      קבועה לא צמודה (קל"צ) 420,000 ₪ 5.35% 240 חודשים
      קבועה צמודה למדד 310,000 ₪ 3.85% 20 שנים
    `;
    const parsed = parseBankStatementText(sample);
    expect(parsed.tracks).toHaveLength(3);
    expect(parsed.tracks[0].type).toBe('prime');
    expect(parsed.tracks[0].balance).toBe(360_000);
    expect(parsed.tracks[0].annualRatePct).toBe(5.95);
    expect(parsed.tracks[1].type).toBe('kalatz');
    expect(parsed.tracks[2].type).toBe('katz');
  });
});
