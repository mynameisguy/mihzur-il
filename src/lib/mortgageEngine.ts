/**
 * Israeli Mortgage Refinance, CPI Amortization, Bank of Israel Oct 2026 PTI
 * (Circular 2852), and Mortgage Insurance Savings Engine.
 *
 * All calculations are deterministic, client-side estimates for informational
 * purposes only (not licensed mortgage or insurance advice).
 */

export type TrackType = 'prime' | 'kalatz' | 'katz' | 'malatz' | 'matz';

export interface MortgageTrack {
  id: string;
  type: TrackType;
  balance: number; // Remaining principal in NIS
  annualRatePct: number; // Annual nominal interest rate (%)
  remainingMonths: number;
  yearsSinceOrigination?: number; // Used for statutory early-repayment discount
}

export interface TrackMetadata {
  code: TrackType;
  labelHe: string;
  shortHe: string;
  cpiLinked: boolean;
  hasEarlyRepaymentFee: boolean;
  benchmark2026RatePct: number;
}

/**
 * Late-2026 Israeli benchmark rates (illustrative market averages for refinance estimation).
 */
export const TRACK_METADATA: Record<TrackType, TrackMetadata> = {
  prime: {
    code: 'prime',
    labelHe: 'פריים (לא צמוד)',
    shortHe: 'פריים',
    cpiLinked: false,
    hasEarlyRepaymentFee: false,
    benchmark2026RatePct: 5.15,
  },
  kalatz: {
    code: 'kalatz',
    labelHe: 'קבועה לא צמודה (קל"צ)',
    shortHe: 'קל"צ',
    cpiLinked: false,
    hasEarlyRepaymentFee: true,
    benchmark2026RatePct: 4.65,
  },
  katz: {
    code: 'katz',
    labelHe: 'קבועה צמודה למדד (ק"צ)',
    shortHe: 'ק"צ',
    cpiLinked: true,
    hasEarlyRepaymentFee: true,
    benchmark2026RatePct: 3.15,
  },
  malatz: {
    code: 'malatz',
    labelHe: 'משתנה כל 5 לא צמודה (מל"צ)',
    shortHe: 'מל"צ',
    cpiLinked: false,
    hasEarlyRepaymentFee: true,
    benchmark2026RatePct: 4.55,
  },
  matz: {
    code: 'matz',
    labelHe: 'משתנה כל 5 צמודה למדד (מ"צ)',
    shortHe: 'מ"צ',
    cpiLinked: true,
    hasEarlyRepaymentFee: true,
    benchmark2026RatePct: 3.25,
  },
};

export interface AmortizationSummary {
  firstMonthPayment: number;
  peakMonthPayment: number;
  totalPaid: number;
  totalInterestAndCpi: number;
  cpiExtraCost: number;
  yearlyCumulativePaid: number[];
  yearlyRemainingBalance: number[];
}

export interface RefinanceResult {
  totalBalance: number;
  weightedCurrentRatePct: number;
  weightedNewRatePct: number;
  currentFirstMonthPayment: number;
  newFirstMonthPayment: number;
  monthlySavings: number;
  grossLifetimeSavings: number;
  estimatedEarlyFee: number;
  estimatedClosingCosts: number;
  netLifetimeSavings: number;
  breakEvenMonths: number | null;
  cpiExposureSharePct: number;
  currentSchedule: AmortizationSummary;
  refinanceSchedule: AmortizationSummary;
  verdict: 'high' | 'medium' | 'low';
  verdictLabelHe: string;
  leadGrade: 'A' | 'B' | 'C';
}

export interface PtiAnalysisInput {
  netMonthlyIncome: number; // N
  otherFixedMonthlyObligations: number; // F (car loans, consumer loans, alimony, etc.)
  existingMortgagePayment: number; // E (existing loan on property)
  requestedNewLoanRatePct?: number; // Default 5.0%
  requestedNewLoanYears?: number; // Default 20 years
}

export interface PtiAnalysisResult {
  oldMaxNewPayment: number; // Pre-Oct 2026: 0.5 * (N - F - E)
  newMaxNewPayment: number; // Post-Oct 1, 2026 (Circular 2852): 0.5 * (N - F) - E
  monthlyCapacityDrop: number; // Always 0.5 * E
  oldMaxNewLoan: number;
  newMaxNewLoan: number;
  loanCapacityDrop: number;
  currentMortgageToIncomePct: number;
  totalHousingPtiPct: number;
  impactSeverity: 'severe' | 'moderate' | 'minimal';
  summaryHe: string;
}

export interface InsuranceSavingsResult {
  currentMonthlyPremium: number;
  benchmarkMonthlyPremium: number;
  monthlySavings: number;
  annualSavings: number;
  lifetimeSavings: number;
}

export const DEFAULT_CLOSING_COSTS_NIS = 4200; // Appraisal + registration + bank file fee
export const DEFAULT_EXPECTED_INFLATION_PCT = 2.5;

/**
 * Standard Spitzer monthly payment for a non-indexed loan.
 */
export function spitzerPayment(
  principal: number,
  annualRatePct: number,
  months: number
): number {
  if (principal <= 0 || months <= 0) return 0;
  const r = annualRatePct / 100 / 12;
  if (r === 0) return principal / months;
  const factor = Math.pow(1 + r, months);
  return (principal * (r * factor)) / (factor - 1);
}

/**
 * Inverse Spitzer: maximum principal affordable for a given monthly payment.
 */
export function maxPrincipalForPayment(
  monthlyPayment: number,
  annualRatePct: number,
  months: number
): number {
  if (monthlyPayment <= 0 || months <= 0) return 0;
  const r = annualRatePct / 100 / 12;
  if (r === 0) return monthlyPayment * months;
  const factor = Math.pow(1 + r, months);
  return (monthlyPayment * (factor - 1)) / (r * factor);
}

/**
 * Simulates a single mortgage track month-by-month, accurately compounding CPI
 * inflation onto remaining principal for linked tracks (ק"צ / מ"צ).
 */
export function simulateTrack(
  track: MortgageTrack,
  expectedAnnualInflationPct = DEFAULT_EXPECTED_INFLATION_PCT
): AmortizationSummary {
  const months = Math.max(1, Math.round(track.remainingMonths));
  const principal0 = Math.max(0, track.balance);
  if (principal0 === 0) {
    return {
      firstMonthPayment: 0,
      peakMonthPayment: 0,
      totalPaid: 0,
      totalInterestAndCpi: 0,
      cpiExtraCost: 0,
      yearlyCumulativePaid: [0],
      yearlyRemainingBalance: [0],
    };
  }

  const meta = TRACK_METADATA[track.type];
  const monthlyRate = track.annualRatePct / 100 / 12;
  const monthlyInflation = meta.cpiLinked
    ? Math.pow(1 + expectedAnnualInflationPct / 100, 1 / 12) - 1
    : 0;

  let balance = principal0;
  let totalPaid = 0;
  let firstMonthPayment = 0;
  let peakMonthPayment = 0;
  const yearlyCumulativePaid: number[] = [];
  const yearlyRemainingBalance: number[] = [];

  for (let m = 1; m <= months; m++) {
    if (monthlyInflation > 0) {
      balance *= 1 + monthlyInflation;
    }
    const rem = months - m + 1;
    const payment = spitzerPayment(balance, track.annualRatePct, rem);
    const interest = balance * monthlyRate;
    const principalPaid = Math.min(balance, payment - interest);
    balance = Math.max(0, balance - principalPaid);
    totalPaid += payment;

    if (m === 1) firstMonthPayment = payment;
    if (payment > peakMonthPayment) peakMonthPayment = payment;

    if (m % 12 === 0 || m === months) {
      yearlyCumulativePaid.push(Math.round(totalPaid));
      yearlyRemainingBalance.push(Math.round(balance));
    }
  }

  // Compare with zero-inflation version of the same track to isolate CPI cost
  let cpiExtraCost = 0;
  if (meta.cpiLinked && expectedAnnualInflationPct > 0) {
    const noCpiPayment = spitzerPayment(principal0, track.annualRatePct, months);
    cpiExtraCost = Math.max(0, totalPaid - noCpiPayment * months);
  }

  return {
    firstMonthPayment,
    peakMonthPayment,
    totalPaid,
    totalInterestAndCpi: Math.max(0, totalPaid - principal0),
    cpiExtraCost,
    yearlyCumulativePaid,
    yearlyRemainingBalance,
  };
}

/**
 * Estimates Bank of Israel statutory capitalization early-repayment penalty (עמלת היוון).
 * Applies 20% tenure discount after 3 years and 30% after 5 years.
 */
export function estimateEarlyRepaymentFee(track: MortgageTrack): number {
  const meta = TRACK_METADATA[track.type];
  if (!meta.hasEarlyRepaymentFee || track.balance <= 0) return 0;

  const rateDiffPct = track.annualRatePct - meta.benchmark2026RatePct;
  if (rateDiffPct <= 0) return 0;

  // For 5-year variable tracks (מל"צ / מ"צ), capitalization only applies until next reset (avg 2.5y)
  const effectiveMonths =
    track.type === 'malatz' || track.type === 'matz'
      ? Math.min(track.remainingMonths, 30)
      : track.remainingMonths;

  const oldPmt = spitzerPayment(track.balance, track.annualRatePct, effectiveMonths);
  const newPmt = spitzerPayment(track.balance, meta.benchmark2026RatePct, effectiveMonths);
  const monthlyDiff = Math.max(0, oldPmt - newPmt);

  // Present value of payment differential discounted at current benchmark rate
  const r = meta.benchmark2026RatePct / 100 / 12;
  const pv =
    r === 0
      ? monthlyDiff * effectiveMonths
      : monthlyDiff * ((1 - Math.pow(1 + r, -effectiveMonths)) / r);

  const age = track.yearsSinceOrigination ?? 2;
  const statutoryDiscount = age >= 5 ? 0.3 : age >= 3 ? 0.2 : 0;
  return Math.round(pv * (1 - statutoryDiscount));
}

/**
 * Aggregates multiple tracks into a combined amortization profile.
 */
export function combineTracks(
  tracks: MortgageTrack[],
  expectedAnnualInflationPct = DEFAULT_EXPECTED_INFLATION_PCT
): AmortizationSummary {
  const summaries = tracks.map((t) => simulateTrack(t, expectedAnnualInflationPct));
  const maxYears = summaries.reduce(
    (max, s) => Math.max(max, s.yearlyCumulativePaid.length),
    0
  );

  const yearlyCumulativePaid: number[] = [];
  const yearlyRemainingBalance: number[] = [];

  for (let y = 0; y < maxYears; y++) {
    let cumPaid = 0;
    let remBal = 0;
    for (const s of summaries) {
      const idx = Math.min(y, s.yearlyCumulativePaid.length - 1);
      cumPaid += s.yearlyCumulativePaid[idx] ?? 0;
      remBal += y < s.yearlyRemainingBalance.length ? s.yearlyRemainingBalance[y] : 0;
    }
    yearlyCumulativePaid.push(cumPaid);
    yearlyRemainingBalance.push(remBal);
  }

  return {
    firstMonthPayment: summaries.reduce((acc, s) => acc + s.firstMonthPayment, 0),
    peakMonthPayment: summaries.reduce((acc, s) => acc + s.peakMonthPayment, 0),
    totalPaid: summaries.reduce((acc, s) => acc + s.totalPaid, 0),
    totalInterestAndCpi: summaries.reduce((acc, s) => acc + s.totalInterestAndCpi, 0),
    cpiExtraCost: summaries.reduce((acc, s) => acc + s.cpiExtraCost, 0),
    yearlyCumulativePaid,
    yearlyRemainingBalance,
  };
}

/**
 * Builds an optimized, non-CPI-heavy 2026 Israeli benchmark refinance mix
 * matching the weighted remaining term of the current mortgage.
 * Allocation: 33% Prime, 34% Kalatz (fixed non-indexed), 33% Malatz (5y var non-indexed).
 */
export function buildBenchmarkRefinanceTracks(
  totalBalance: number,
  targetMonths: number
): MortgageTrack[] {
  const b1 = Math.round(totalBalance * 0.33);
  const b2 = Math.round(totalBalance * 0.34);
  const b3 = Math.max(0, totalBalance - b1 - b2);

  return [
    {
      id: 'refi-prime',
      type: 'prime',
      balance: b1,
      annualRatePct: TRACK_METADATA.prime.benchmark2026RatePct,
      remainingMonths: targetMonths,
    },
    {
      id: 'refi-kalatz',
      type: 'kalatz',
      balance: b2,
      annualRatePct: TRACK_METADATA.kalatz.benchmark2026RatePct,
      remainingMonths: targetMonths,
    },
    {
      id: 'refi-malatz',
      type: 'malatz',
      balance: b3,
      annualRatePct: TRACK_METADATA.malatz.benchmark2026RatePct,
      remainingMonths: targetMonths,
    },
  ];
}

/**
 * Full refinance comparison analysis + automated B2B lead quality grading.
 */
export function analyzeRefinance(
  currentTracks: MortgageTrack[],
  expectedAnnualInflationPct = DEFAULT_EXPECTED_INFLATION_PCT,
  closingCostsNis = DEFAULT_CLOSING_COSTS_NIS
): RefinanceResult {
  const validTracks = currentTracks.filter(
    (t) => t.balance > 0 && t.remainingMonths > 0
  );
  const totalBalance = validTracks.reduce((sum, t) => sum + t.balance, 0);

  if (totalBalance <= 0) {
    const empty: AmortizationSummary = {
      firstMonthPayment: 0,
      peakMonthPayment: 0,
      totalPaid: 0,
      totalInterestAndCpi: 0,
      cpiExtraCost: 0,
      yearlyCumulativePaid: [0],
      yearlyRemainingBalance: [0],
    };
    return {
      totalBalance: 0,
      weightedCurrentRatePct: 0,
      weightedNewRatePct: 0,
      currentFirstMonthPayment: 0,
      newFirstMonthPayment: 0,
      monthlySavings: 0,
      grossLifetimeSavings: 0,
      estimatedEarlyFee: 0,
      estimatedClosingCosts: 0,
      netLifetimeSavings: 0,
      breakEvenMonths: null,
      cpiExposureSharePct: 0,
      currentSchedule: empty,
      refinanceSchedule: empty,
      verdict: 'low',
      verdictLabelHe: 'נא להזין יתרת משכנתא לחישוב',
      leadGrade: 'C',
    };
  }

  const weightedMonths = Math.round(
    validTracks.reduce((sum, t) => sum + t.remainingMonths * t.balance, 0) /
      totalBalance
  );
  const weightedCurrentRatePct =
    validTracks.reduce((sum, t) => sum + t.annualRatePct * t.balance, 0) /
    totalBalance;

  const cpiBalance = validTracks
    .filter((t) => TRACK_METADATA[t.type].cpiLinked)
    .reduce((sum, t) => sum + t.balance, 0);
  const cpiExposureSharePct = Math.round((cpiBalance / totalBalance) * 100);

  const currentSchedule = combineTracks(validTracks, expectedAnnualInflationPct);
  const refiTracks = buildBenchmarkRefinanceTracks(totalBalance, weightedMonths);
  const refinanceSchedule = combineTracks(refiTracks, expectedAnnualInflationPct);

  const weightedNewRatePct =
    refiTracks.reduce((sum, t) => sum + t.annualRatePct * t.balance, 0) /
    totalBalance;

  const estimatedEarlyFee = validTracks.reduce(
    (sum, t) => sum + estimateEarlyRepaymentFee(t),
    0
  );
  const totalUpfrontCosts = estimatedEarlyFee + closingCostsNis;

  const grossLifetimeSavings = Math.round(
    currentSchedule.totalPaid - refinanceSchedule.totalPaid
  );
  const netLifetimeSavings = Math.round(grossLifetimeSavings - totalUpfrontCosts);

  // Use average monthly savings across remaining term for transparent break-even
  const avgMonthlyCurrent = currentSchedule.totalPaid / weightedMonths;
  const avgMonthlyRefi = refinanceSchedule.totalPaid / weightedMonths;
  const monthlySavings = Math.round(avgMonthlyCurrent - avgMonthlyRefi);

  const breakEvenMonths =
    monthlySavings > 0 ? Math.ceil(totalUpfrontCosts / monthlySavings) : null;

  let verdict: 'high' | 'medium' | 'low' = 'low';
  let verdictLabelHe = 'כדאיות נמוכה כרגע — התנאים שלך קרובים לשוק';
  if (netLifetimeSavings >= 45000 || (netLifetimeSavings >= 25000 && cpiExposureSharePct >= 30)) {
    verdict = 'high';
    verdictLabelHe = 'פוטנציאל חיסכון גבוה מאוד במחזור';
  } else if (netLifetimeSavings >= 15000) {
    verdict = 'medium';
    verdictLabelHe = 'כדאיות בינונית — מומלץ להשוות הצעה בנקאית';
  }

  let leadGrade: 'A' | 'B' | 'C' = 'C';
  if (totalBalance >= 550000 && netLifetimeSavings >= 30000) {
    leadGrade = 'A';
  } else if (totalBalance >= 350000 && netLifetimeSavings >= 12000) {
    leadGrade = 'B';
  }

  return {
    totalBalance: Math.round(totalBalance),
    weightedCurrentRatePct: Number(weightedCurrentRatePct.toFixed(2)),
    weightedNewRatePct: Number(weightedNewRatePct.toFixed(2)),
    currentFirstMonthPayment: Math.round(currentSchedule.firstMonthPayment),
    newFirstMonthPayment: Math.round(refinanceSchedule.firstMonthPayment),
    monthlySavings,
    grossLifetimeSavings,
    estimatedEarlyFee,
    estimatedClosingCosts: closingCostsNis,
    netLifetimeSavings,
    breakEvenMonths,
    cpiExposureSharePct,
    currentSchedule,
    refinanceSchedule,
    verdict,
    verdictLabelHe,
    leadGrade,
  };
}

/**
 * Bank of Israel Circular 2852 (effective Oct 1, 2026) PTI Calculator
 * for additional loans against an already-mortgaged property (איחוד הלוואות / לכל מטרה).
 *
 * Pre-Oct 2026:  maxNewPmt = 0.5 * (N - F - E)
 * Post-Oct 2026: maxNewPmt = 0.5 * (N - F) - E
 * Difference is always exactly 0.5 * E per month.
 */
export function analyzeBankOfIsraelOct2026Pti(
  input: PtiAnalysisInput
): PtiAnalysisResult {
  const N = Math.max(0, input.netMonthlyIncome);
  const F = Math.max(0, input.otherFixedMonthlyObligations);
  const E = Math.max(0, input.existingMortgagePayment);
  const rate = input.requestedNewLoanRatePct ?? 5.0;
  const months = (input.requestedNewLoanYears ?? 20) * 12;

  const oldMaxNewPayment = Math.max(0, 0.5 * (N - F - E));
  const newMaxNewPayment = Math.max(0, 0.5 * (N - F) - E);
  const monthlyCapacityDrop = Math.max(0, oldMaxNewPayment - newMaxNewPayment);

  const oldMaxNewLoan = Math.round(maxPrincipalForPayment(oldMaxNewPayment, rate, months));
  const newMaxNewLoan = Math.round(maxPrincipalForPayment(newMaxNewPayment, rate, months));
  const loanCapacityDrop = Math.max(0, oldMaxNewLoan - newMaxNewLoan);

  const currentMortgageToIncomePct = N > 0 ? Number(((E / N) * 100).toFixed(1)) : 0;
  const disposableAfterOther = Math.max(1, N - F);
  const totalHousingPtiPct = N > 0 ? Number(((E / disposableAfterOther) * 100).toFixed(1)) : 0;

  let impactSeverity: 'severe' | 'moderate' | 'minimal' = 'minimal';
  let summaryHe =
    'יחס ההחזר הקיים שלך מתון — הוראת בנק ישראל מ-1.10.26 משאירה לך מרחב מימון טוב.';

  if (currentMortgageToIncomePct >= 28 || newMaxNewLoan <= 150000) {
    impactSeverity = 'severe';
    summaryHe =
      'ההוראה החדשה חותכת משמעותית את תקרת האשראי שלך. מיחזור והארכת תקופת המשכנתא הקיימת עשויים לפנות כושר החזר.';
  } else if (currentMortgageToIncomePct >= 20 || loanCapacityDrop >= 250000) {
    impactSeverity = 'moderate';
    summaryHe =
      'ההוראה החדשה מקטינה את סכום ההלוואה הזמין — תכנון תמהיל נכון לפני פנייה לבנק קריטי.';
  }

  return {
    oldMaxNewPayment: Math.round(oldMaxNewPayment),
    newMaxNewPayment: Math.round(newMaxNewPayment),
    monthlyCapacityDrop: Math.round(monthlyCapacityDrop),
    oldMaxNewLoan,
    newMaxNewLoan,
    loanCapacityDrop,
    currentMortgageToIncomePct,
    totalHousingPtiPct,
    impactSeverity,
    summaryHe,
  };
}

/**
 * Estimates potential savings on Israeli mortgage insurance (ביטוח חיים + מבנה).
 */
export function estimateInsuranceSavings(
  mortgageBalance: number,
  currentMonthlyInsurance: number,
  remainingYears: number
): InsuranceSavingsResult {
  const safeCurrent = Math.max(0, currentMonthlyInsurance);
  // Typical competitive direct Israeli life + structure benchmark (~₪95 base + ~₪0.055 per ₪1K balance)
  const benchmark = Math.round(Math.max(75, Math.min(240, 65 + (mortgageBalance / 1000) * 0.055)));
  const monthlySavings = Math.max(0, Math.round(safeCurrent - benchmark));
  const annualSavings = monthlySavings * 12;
  const effectiveYears = Math.max(1, Math.min(25, remainingYears));
  const lifetimeSavings = Math.round(annualSavings * effectiveYears * 0.72); // Declining balance factor

  return {
    currentMonthlyPremium: Math.round(safeCurrent),
    benchmarkMonthlyPremium: benchmark,
    monthlySavings,
    annualSavings,
    lifetimeSavings,
  };
}

/**
 * Validates and normalizes an Israeli mobile phone number (05X-XXXXXXX) to E.164 (+9725XXXXXXXX).
 */
export function normalizeIsraeliMobile(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (/^05\d{8}$/.test(digits)) {
    return `+972${digits.slice(1)}`;
  }
  if (/^9725\d{8}$/.test(digits)) {
    return `+${digits}`;
  }
  return null;
}

export function formatNis(amount: number): string {
  const rounded = Math.round(amount);
  return `₪${rounded.toLocaleString('he-IL')}`;
}
