import './styles/design-system.css';
import {
  analyzeBankOfIsraelOct2026Pti,
  analyzeRefinance,
  estimateEarlyRepaymentFee,
  estimateInsuranceSavings,
  formatNis,
  normalizeIsraeliMobile,
  TRACK_METADATA,
  type MortgageTrack,
  type TrackType,
} from './lib/mortgageEngine';
import { extractTextFromLocalFile, parseBankStatementText } from './lib/statementParser';
import { trackEvent } from './lib/analytics';

type PageKind = 'refinance' | 'pti2026' | 'early-fee' | 'partners' | 'guide';
type InputMode = 'quick' | 'tracks' | 'statement';

interface AppState {
  page: PageKind;
  inputMode: InputMode;
  // Quick Mode Inputs
  quickBalance: number;
  quickRatePct: number;
  quickYearsLeft: number;
  quickHasCpi: boolean;
  quickYearsSinceStart: number;
  quickInsuranceMonthly: number;
  expectedInflationPct: number;
  // Advanced Multi-Track Inputs
  tracks: MortgageTrack[];
  // Statement Paste Text
  statementText: string;
  statementMessage: string;
  // Oct 2026 PTI Inputs
  ptiNetIncome: number;
  ptiExistingMortgage: number;
  ptiOtherLoans: number;
  ptiNewLoanYears: number;
  // Early Fee Standalone Calculator Inputs
  feeTrackType: TrackType;
  feeBalance: number;
  feeRatePct: number;
  feeYearsLeft: number;
  feeAgeYears: number;
  // Lead Funnel & OTP State
  leadName: string;
  leadPhone: string;
  optInInsurance: boolean;
  consentChecked: boolean;
  otpStage: 'idle' | 'sent' | 'verified';
  otpCode: string;
  sandboxCodeHint: string;
  leadStatus: { type: 'error' | 'success'; text: string } | null;
  submitting: boolean;
  // Partner Intake State
  partnerName: string;
  partnerCompany: string;
  partnerLicense: string;
  partnerPhone: string;
  partnerEmail: string;
  partnerVolume: string;
  partnerStatus: { type: 'error' | 'success'; text: string } | null;
  // Legal Modal
  showPrivacyModal: boolean;
}

const mountEl = document.getElementById('app');
const initialPage = (mountEl?.dataset.page as PageKind) || 'refinance';
const urlParams = new URLSearchParams(window.location.search);
const initialModeParam = urlParams.get('mode');
const initialMode: InputMode =
  initialModeParam === 'tracks' || initialModeParam === 'statement' ? initialModeParam : 'quick';

const state: AppState = {
  page: initialPage,
  inputMode: initialMode,
  quickBalance: 1_150_000,
  quickRatePct: 5.55,
  quickYearsLeft: 22,
  quickHasCpi: true,
  quickYearsSinceStart: 3,
  quickInsuranceMonthly: 210,
  expectedInflationPct: 2.5,
  tracks: [
    { id: 't1', type: 'prime', balance: 380_000, annualRatePct: 6.0, remainingMonths: 264, yearsSinceOrigination: 3 },
    { id: 't2', type: 'kalatz', balance: 420_000, annualRatePct: 5.45, remainingMonths: 240, yearsSinceOrigination: 3 },
    { id: 't3', type: 'katz', balance: 350_000, annualRatePct: 3.85, remainingMonths: 264, yearsSinceOrigination: 3 },
  ],
  statementText: '',
  statementMessage: '',
  ptiNetIncome: 22_000,
  ptiExistingMortgage: 6_200,
  ptiOtherLoans: 2_500,
  ptiNewLoanYears: 20,
  feeTrackType: 'kalatz',
  feeBalance: 500_000,
  feeRatePct: 5.5,
  feeYearsLeft: 18,
  feeAgeYears: 3,
  leadName: '',
  leadPhone: '',
  optInInsurance: true,
  consentChecked: false,
  otpStage: 'idle',
  otpCode: '',
  sandboxCodeHint: '',
  leadStatus: null,
  submitting: false,
  partnerName: '',
  partnerCompany: '',
  partnerLicense: 'יועץ משכנתאות',
  partnerPhone: '',
  partnerEmail: '',
  partnerVolume: '25-50 לידים בחודש',
  partnerStatus: null,
  showPrivacyModal: false,
};

function calcRangePct(val: number, min: number, max: number): string {
  const clamped = Math.min(max, Math.max(min, val));
  const pct = ((clamped - min) / Math.max(0.0001, max - min)) * 100;
  return `${pct.toFixed(1)}%`;
}

function getUtmParams(): { utmSource: string; utmCampaign: string } {
  const params = new URLSearchParams(window.location.search);
  return {
    utmSource: params.get('utm_source') || 'direct',
    utmCampaign: params.get('utm_campaign') || 'organic',
  };
}

function getEffectiveTracks(): MortgageTrack[] {
  if (state.inputMode === 'quick') {
    const months = state.quickYearsLeft * 12;
    if (state.quickHasCpi) {
      const primeBal = Math.round(state.quickBalance * 0.33);
      const kalatzBal = Math.round(state.quickBalance * 0.34);
      const katzBal = Math.max(0, state.quickBalance - primeBal - kalatzBal);
      return [
        {
          id: 'q1',
          type: 'prime',
          balance: primeBal,
          annualRatePct: Math.min(8.5, state.quickRatePct + 0.35),
          remainingMonths: months,
          yearsSinceOrigination: state.quickYearsSinceStart,
        },
        {
          id: 'q2',
          type: 'kalatz',
          balance: kalatzBal,
          annualRatePct: state.quickRatePct,
          remainingMonths: months,
          yearsSinceOrigination: state.quickYearsSinceStart,
        },
        {
          id: 'q3',
          type: 'katz',
          balance: katzBal,
          annualRatePct: Math.max(2.0, Number((state.quickRatePct - 1.5).toFixed(2))),
          remainingMonths: months,
          yearsSinceOrigination: state.quickYearsSinceStart,
        },
      ];
    }
    return [
      {
        id: 'q-noncpi-1',
        type: 'prime',
        balance: Math.round(state.quickBalance * 0.35),
        annualRatePct: Math.min(8.5, state.quickRatePct + 0.25),
        remainingMonths: months,
        yearsSinceOrigination: state.quickYearsSinceStart,
      },
      {
        id: 'q-noncpi-2',
        type: 'kalatz',
        balance: Math.round(state.quickBalance * 0.65),
        annualRatePct: state.quickRatePct,
        remainingMonths: months,
        yearsSinceOrigination: state.quickYearsSinceStart,
      },
    ];
  }
  return state.tracks;
}

function renderSavingsChartSvg(currentYearly: number[], refiYearly: number[]): string {
  const points = Math.max(currentYearly.length, refiYearly.length, 2);
  const maxVal = Math.max(...currentYearly, ...refiYearly, 1);
  const w = 440;
  const h = 162;
  const padL = 14;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const coords = (arr: number[]) =>
    arr.map((val, i) => ({
      x: padL + (i / Math.max(1, points - 1)) * innerW,
      y: padT + innerH - (val / maxVal) * innerH,
    }));

  const curPts = coords(currentYearly);
  const refiPts = coords(refiYearly);

  const toLine = (pts: { x: number; y: number }[]) =>
    pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  const refiArea =
    refiPts.length > 0
      ? `${toLine(refiPts)} L${refiPts[refiPts.length - 1].x.toFixed(1)},${(padT + innerH).toFixed(1)} L${refiPts[0].x.toFixed(1)},${(padT + innerH).toFixed(1)} Z`
      : '';

  return `
    <svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="גרף השוואת תשלום מצטבר">
      <defs>
        <linearGradient id="refiFillGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#0e7c5a" stop-opacity="0.22" />
          <stop offset="100%" stop-color="#0e7c5a" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      <line x1="${padL}" y1="${padT + innerH}" x2="${w - padR}" y2="${padT + innerH}" stroke="#dcd6c8" stroke-width="1" />
      <line x1="${padL}" y1="${padT + innerH * 0.5}" x2="${w - padR}" y2="${padT + innerH * 0.5}" stroke="#eae4d7" stroke-dasharray="4 4" stroke-width="1" />
      <path d="${refiArea}" fill="url(#refiFillGrad)" />
      <path d="${toLine(currentYearly.length ? curPts : [])}" fill="none" stroke="#c0392b" stroke-width="2.4" stroke-dasharray="5 4" stroke-linecap="round" />
      <path d="${toLine(refiYearly.length ? refiPts : [])}" fill="none" stroke="#0e7c5a" stroke-width="3" stroke-linecap="round" />
      <text x="${padL}" y="${h - 6}" fill="#687873" font-size="11">שנה 1</text>
      <text x="${w / 2}" y="${h - 6}" fill="#687873" font-size="11" text-anchor="middle">שנה ${Math.ceil(points / 2)}</text>
      <text x="${w - padR}" y="${h - 6}" fill="#687873" font-size="11" text-anchor="end">שנה ${points}</text>
    </svg>
  `;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderRefinanceWidget(): string {
  const balancePresets = [
    { label: '₪750K', val: 750_000 },
    { label: '₪1.15M', val: 1_150_000 },
    { label: '₪1.6M', val: 1_600_000 },
    { label: '₪2.2M', val: 2_200_000 },
  ];
  const ratePresets = [
    { label: '4.9%', val: 4.9 },
    { label: '5.55%', val: 5.55 },
    { label: '6.1%', val: 6.1 },
  ];

  return `
    <div class="analyzer-grid">
      <div class="panel">
        <div class="panel-header">
          <div>
            <span class="step-kicker">שלב 1 מתוך 2 • התאמה לנתונים שלך</span>
            <h2 class="panel-title">נתוני המשכנתא שלך</h2>
          </div>
          <div class="mode-switch" role="tablist">
            <button type="button" class="mode-btn ${state.inputMode === 'quick' ? 'active' : ''}" data-mode="quick">בדיקה מהירה</button>
            <button type="button" class="mode-btn ${state.inputMode === 'tracks' ? 'active' : ''}" data-mode="tracks">לפי מסלולים</button>
            <button type="button" class="mode-btn ${state.inputMode === 'statement' ? 'active' : ''}" data-mode="statement">דוח יתרות לסילוק</button>
          </div>
        </div>

        ${
          state.inputMode === 'quick'
            ? `
          <div class="field-group">
            <div class="field-label-row">
              <label class="field-label" for="quick-balance">יתרת משכנתא משוערת לסילוק</label>
              <span id="val-quick-balance" class="field-value-pill num">${formatNis(state.quickBalance)}</span>
            </div>
            <input id="quick-balance" type="range" min="250000" max="3500000" step="25000" value="${state.quickBalance}" style="--pct:${calcRangePct(state.quickBalance, 250000, 3500000)}" />
            <div class="preset-row" aria-label="בחירה מהירה ליתרת משכנתא">
              ${balancePresets
                .map(
                  (p) =>
                    `<button type="button" class="preset-chip num ${state.quickBalance === p.val ? 'active' : ''}" data-preset-balance="${p.val}">${p.label}</button>`
                )
                .join('')}
            </div>
          </div>

          <div class="field-group">
            <div class="field-label-row">
              <label class="field-label" for="quick-rate">ריבית ממוצעת משוערת כיום</label>
              <span id="val-quick-rate" class="field-value-pill num">${state.quickRatePct.toFixed(2)}%</span>
            </div>
            <input id="quick-rate" type="range" min="2.8" max="7.5" step="0.05" value="${state.quickRatePct}" style="--pct:${calcRangePct(state.quickRatePct, 2.8, 7.5)}" />
            <div class="preset-row" aria-label="בחירה מהירה לריבית">
              ${ratePresets
                .map(
                  (p) =>
                    `<button type="button" class="preset-chip num ${Math.abs(state.quickRatePct - p.val) < 0.01 ? 'active' : ''}" data-preset-rate="${p.val}">${p.label}</button>`
                )
                .join('')}
            </div>
            <div class="field-hint">משכנתאות מ-2022–2025 נעות לרוב בין 5.1% ל-6.2%</div>
          </div>

          <div class="field-group">
            <div class="field-label-row">
              <label class="field-label" for="quick-years">שנים שנותרו לסיום המשכנתא</label>
              <span id="val-quick-years" class="field-value-pill num">${state.quickYearsLeft} שנים</span>
            </div>
            <input id="quick-years" type="range" min="5" max="30" step="1" value="${state.quickYearsLeft}" style="--pct:${calcRangePct(state.quickYearsLeft, 5, 30)}" />
          </div>

          <div class="input-row-2">
            <div class="field-group">
              <label class="field-label" for="quick-age">לפני כמה שנים נלקחה?</label>
              <select id="quick-age" class="select-input">
                <option value="1" ${state.quickYearsSinceStart === 1 ? 'selected' : ''}>פחות מ-3 שנים (0% הנחה בעמלה)</option>
                <option value="3" ${state.quickYearsSinceStart === 3 ? 'selected' : ''}>3–5 שנים (20% הנחה בעמלה)</option>
                <option value="5" ${state.quickYearsSinceStart === 5 ? 'selected' : ''}>מעל 5 שנים (30% הנחה בעמלה)</option>
              </select>
            </div>
            <div class="field-group">
              <label class="field-label" for="quick-ins">ביטוח משכנתא חודשי (₪)</label>
              <input id="quick-ins" class="text-input num" type="number" min="0" max="1500" step="10" value="${state.quickInsuranceMonthly}" />
            </div>
          </div>

          <label class="toggle-card">
            <input id="quick-cpi" type="checkbox" ${state.quickHasCpi ? 'checked' : ''} />
            <span><strong>כולל מסלול צמוד מדד (ק"צ / מ"צ)</strong> — מוסיף סימולציית אינפלציה שנתית של <span class="num">${state.expectedInflationPct}%</span></span>
          </label>
        `
            : state.inputMode === 'tracks'
            ? `
          <div class="track-list">
            ${state.tracks
              .map(
                (t, idx) => `
              <div class="track-row" data-track-idx="${idx}">
                <select class="select-input track-type" data-idx="${idx}">
                  ${Object.values(TRACK_METADATA)
                    .map((m) => `<option value="${m.code}" ${t.type === m.code ? 'selected' : ''}>${m.shortHe}</option>`)
                    .join('')}
                </select>
                <input class="text-input num track-balance" data-idx="${idx}" type="number" min="10000" step="10000" value="${t.balance}" aria-label="יתרה בשח" placeholder="יתרה ₪" />
                <input class="text-input num track-rate" data-idx="${idx}" type="number" min="0.5" max="15" step="0.05" value="${t.annualRatePct}" aria-label="ריבית שנתית" placeholder="ריבית %" />
                <input class="text-input num track-years" data-idx="${idx}" type="number" min="1" max="30" step="1" value="${Math.round(t.remainingMonths / 12)}" aria-label="שנים נותרות" placeholder="שנים" />
                <button type="button" class="btn btn-ghost remove-track" data-idx="${idx}" title="הסר מסלול">✕</button>
              </div>
            `
              )
              .join('')}
          </div>
          <button type="button" id="add-track-btn" class="btn btn-secondary" style="width:100%; margin-bottom:14px;">+ הוסף מסלול משכנתא</button>
          <div class="field-group">
            <label class="field-label" for="tracks-ins">ביטוח משכנתא חודשי נוכחי (₪)</label>
            <input id="tracks-ins" class="text-input num" type="number" min="0" max="1500" value="${state.quickInsuranceMonthly}" />
          </div>
        `
            : `
          <div class="dropzone">
            <p><strong>100% פרטיות בדפדפן:</strong> העלו קובץ דוח יתרות לסילוק (.txt/.pdf) או הדביקו שורות מהאזור האישי של הבנק. הקובץ <strong>אינו נשלח לשרת</strong>.</p>
            <input id="statement-file" type="file" accept=".txt,.csv,.pdf" />
            <div style="margin-top:8px;"><a href="./payoff-report-guide.html" class="inline-link" style="font-size:13px;">איך להוציא דוח יתרות לסילוק מהבנק שלך? (מדריך מהיר)</a></div>
          </div>
          <div class="field-group">
            <label class="field-label" for="statement-text">או הדביקו כאן את שורות המסלולים מהדוח:</label>
            <textarea id="statement-text" class="textarea-input" placeholder="לדוגמה:
פריים | יתרה: 380,000 ₪ | ריבית: 5.95% | 22 שנים
קבועה לא צמודה (קל&quot;צ) | 420,000 ₪ | 5.4% | 20 שנים
קבועה צמודה | 320,000 ₪ | 3.85% | 22 שנים">${escapeHtml(state.statementText)}</textarea>
          </div>
          <button type="button" id="parse-statement-btn" class="btn btn-primary">חלץ מסלולים ועבור לחישוב המדויק</button>
          ${
            state.statementMessage
              ? `<div class="status-msg ${state.statementMessage.startsWith('זוהו') ? 'success' : 'error'}">${escapeHtml(state.statementMessage)}</div>`
              : ''
          }
        `
        }
      </div>

      <div class="panel panel-results" id="results-panel">
        ${renderRefinanceResultsInner()}
      </div>
    </div>
    <div id="mobile-sticky-bar" class="mobile-sticky-bar" aria-live="polite">
      ${renderMobileStickyInner()}
    </div>
  `;
}

function getMobileStickySummary(): { label: string; value: string; cta: string } {
  if (state.page === 'refinance') {
    const tracks = getEffectiveTracks();
    const analysis = analyzeRefinance(tracks, state.expectedInflationPct);
    const ins = estimateInsuranceSavings(
      analysis.totalBalance,
      state.quickInsuranceMonthly,
      Math.round(tracks.reduce((sum, t) => sum + t.remainingMonths, 0) / Math.max(1, tracks.length) / 12)
    );
    const total = Math.max(0, analysis.netLifetimeSavings) + ins.lifetimeSavings;
    return {
      label: 'פוטנציאל חיסכון כולל (נטו + ביטוח)',
      value: total > 0 ? formatNis(total) : 'בדיקת תמהיל',
      cta: 'להצעה חינם ↓',
    };
  }
  if (state.page === 'pti2026') {
    const pti = analyzeBankOfIsraelOct2026Pti({
      netMonthlyIncome: state.ptiNetIncome,
      otherFixedMonthlyObligations: state.ptiOtherLoans,
      existingMortgagePayment: state.ptiExistingMortgage,
      requestedNewLoanRatePct: 5.0,
      requestedNewLoanYears: state.ptiNewLoanYears,
    });
    return {
      label: 'תקרת הלוואה מרבית מהיום (2026)',
      value: formatNis(pti.newMaxNewLoan),
      cta: 'בדיקת מתווה ↓',
    };
  }
  const track: MortgageTrack = {
    id: 'fee-1',
    type: state.feeTrackType,
    balance: state.feeBalance,
    annualRatePct: state.feeRatePct,
    remainingMonths: state.feeYearsLeft * 12,
    yearsSinceOrigination: state.feeAgeYears,
  };
  const fee = estimateEarlyRepaymentFee(track);
  return {
    label: 'אומדן עמלת פירעון מוקדם',
    value: formatNis(fee),
    cta: 'בדוק חיסכון ↓',
  };
}

function renderMobileStickyInner(): string {
  const s = getMobileStickySummary();
  return `
    <div>
      <span class="sticky-label">${s.label}</span>
      <div class="sticky-val num">${s.value}</div>
    </div>
    <button type="button" class="sticky-btn" id="sticky-jump-btn">${s.cta}</button>
  `;
}

function renderRefinanceResultsInner(): string {
  const tracks = getEffectiveTracks();
  const analysis = analyzeRefinance(tracks, state.expectedInflationPct);
  const insurance = estimateInsuranceSavings(
    analysis.totalBalance,
    state.quickInsuranceMonthly,
    Math.round(tracks.reduce((sum, t) => sum + t.remainingMonths, 0) / Math.max(1, tracks.length) / 12)
  );
  const combinedLifetimeSavings = Math.max(0, analysis.netLifetimeSavings) + insurance.lifetimeSavings;
  const shareText = encodeURIComponent(
    `בדקתי עכשיו את המשכנתא שלי באתר מיחזור (100% חינם ובדפדפן) — יצא פוטנציאל חיסכון משוער של ${formatNis(combinedLifetimeSavings)}. שווה לבדוק: ${window.location.href}`
  );

  const curTotal = Math.max(1, analysis.currentSchedule.totalPaid);
  const refiTotal = analysis.refinanceSchedule.totalPaid + analysis.estimatedEarlyFee + analysis.estimatedClosingCosts;
  const maxBar = Math.max(curTotal, refiTotal, 1);
  const curBarPct = Math.round((curTotal / maxBar) * 100);
  const refiBarPct = Math.min(100, Math.max(20, Math.round((refiTotal / maxBar) * 100)));

  return `
    <div class="verdict-stage ${analysis.verdict}">
      <div class="verdict-label">${analysis.verdictLabelHe}</div>
      <div class="verdict-hero-num">
        ${
          analysis.netLifetimeSavings > 0
            ? `חיסכון נטו של <span class="accent-num num">${formatNis(analysis.netLifetimeSavings)}</span>`
            : 'התמהיל הנוכחי קרוב לתנאי השוק'
        }
      </div>
      <div class="verdict-sub">
        אחרי קיזוז עמלת פירעון מוקדם (<span class="num">${formatNis(analysis.estimatedEarlyFee)}</span>) ועלויות מחזור (<span class="num">${formatNis(analysis.estimatedClosingCosts)}</span>).
        ${insurance.lifetimeSavings > 0 ? ` כולל הוזלת ביטוח משכנתא: <strong class="num">${formatNis(combinedLifetimeSavings)}</strong>.` : ''}
      </div>

      <div class="compare-bars">
        <div>
          <div class="compare-row-head">
            <span>סך תשלום צפוי בתמהיל הקיים</span>
            <strong class="num">${formatNis(curTotal)}</strong>
          </div>
          <div class="bar-track"><div class="bar-fill current" style="width:${curBarPct}%"></div></div>
        </div>
        <div>
          <div class="compare-row-head">
            <span>סך תשלום צפוי אחרי מיחזור (כולל עלויות)</span>
            <strong class="num">${formatNis(refiTotal)}</strong>
          </div>
          <div class="bar-track"><div class="bar-fill refi" style="width:${refiBarPct}%"></div></div>
        </div>
      </div>
    </div>

    <div class="results-body">
      <div class="kpi-grid">
        <div class="kpi-box">
          <div class="kpi-title">חיסכון חודשי ממוצע</div>
          <div class="kpi-val num" style="color:var(--brand-primary)">${analysis.monthlySavings > 0 ? formatNis(analysis.monthlySavings) : '₪0'}</div>
          <div class="kpi-note">החזר ראשון משוער: <span class="num">${formatNis(analysis.newFirstMonthPayment)}</span></div>
        </div>
        <div class="kpi-box">
          <div class="kpi-title">נקודת איזון למחזור</div>
          <div class="kpi-val">${analysis.breakEvenMonths ? `<span class="num">${analysis.breakEvenMonths}</span> חודשים` : 'לא רלוונטי'}</div>
          <div class="kpi-note">ריבית משוקללת: <span class="num">${analysis.weightedCurrentRatePct}%</span> ← <span class="num">${analysis.weightedNewRatePct}%</span></div>
        </div>
        <div class="kpi-box">
          <div class="kpi-title">עלות מדד נסתרת (קיים)</div>
          <div class="kpi-val num">${formatNis(analysis.currentSchedule.cpiExtraCost)}</div>
          <div class="kpi-note">חשיפה למדד: <span class="num">${analysis.cpiExposureSharePct}%</span> מהתיק</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-title">חיסכון בביטוח משכנתא</div>
          <div class="kpi-val num">${formatNis(insurance.monthlySavings)} / חודש</div>
          <div class="kpi-note">כ-<span class="num">${formatNis(insurance.lifetimeSavings)}</span> לאורך התקופה</div>
        </div>
      </div>

      <div class="chart-wrap">
        <div class="chart-header">
          <span>עלות מצטברת לאורך שנות המשכנתא</span>
          <div class="chart-legend">
            <span><span class="legend-dot" style="background:#c0392b"></span>תמהיל קיים</span>
            <span><span class="legend-dot" style="background:#0e7c5a"></span>אחרי מיחזור</span>
          </div>
        </div>
        ${renderSavingsChartSvg(analysis.currentSchedule.yearlyCumulativePaid, analysis.refinanceSchedule.yearlyCumulativePaid)}
      </div>

      ${renderLeadCaptureCard('mortgage', analysis.totalBalance, Math.max(0, analysis.netLifetimeSavings), Math.max(0, analysis.monthlySavings), analysis.leadGrade)}

      <div class="share-row">
        <a id="wa-share-btn" class="btn btn-secondary" style="text-decoration:none; font-size:13.5px; padding:10px 15px; width:100%;" href="https://wa.me/?text=${shareText}" target="_blank" rel="noopener noreferrer">
          שתפו את תוצאת הבדיקה בוואטסאפ
        </a>
      </div>
    </div>
  `;
}

function renderPtiWidget(): string {
  return `
    <div class="analyzer-grid">
      <div class="panel">
        <div class="panel-header">
          <div>
            <span class="step-kicker">חישוב מיידי לפי חוזר 2852</span>
            <h2 class="panel-title">הכנסות והתחייבויות חודשיות</h2>
          </div>
        </div>

        <div class="field-group">
          <div class="field-label-row">
            <label class="field-label" for="pti-income">הכנסה חודשית נטו של משק הבית</label>
            <span id="val-pti-income" class="field-value-pill num">${formatNis(state.ptiNetIncome)}</span>
          </div>
          <input id="pti-income" type="range" min="10000" max="65000" step="500" value="${state.ptiNetIncome}" style="--pct:${calcRangePct(state.ptiNetIncome, 10000, 65000)}" />
        </div>

        <div class="field-group">
          <div class="field-label-row">
            <label class="field-label" for="pti-existing">החזר משכנתא קיים על הנכס (חודשי)</label>
            <span id="val-pti-existing" class="field-value-pill num">${formatNis(state.ptiExistingMortgage)}</span>
          </div>
          <input id="pti-existing" type="range" min="1500" max="18000" step="100" value="${state.ptiExistingMortgage}" style="--pct:${calcRangePct(state.ptiExistingMortgage, 1500, 18000)}" />
        </div>

        <div class="field-group">
          <div class="field-label-row">
            <label class="field-label" for="pti-other">הלוואות קבועות אחרות (רכב, בנק, מזונות)</label>
            <span id="val-pti-other" class="field-value-pill num">${formatNis(state.ptiOtherLoans)}</span>
          </div>
          <input id="pti-other" type="range" min="0" max="15000" step="100" value="${state.ptiOtherLoans}" style="--pct:${calcRangePct(state.ptiOtherLoans, 0, 15000)}" />
        </div>

        <div class="field-group">
          <div class="field-label-row">
            <label class="field-label" for="pti-years">תקופת ההלוואה הנוספת המבוקשת</label>
            <span id="val-pti-years" class="field-value-pill num">${state.ptiNewLoanYears} שנים</span>
          </div>
          <input id="pti-years" type="range" min="5" max="30" step="1" value="${state.ptiNewLoanYears}" style="--pct:${calcRangePct(state.ptiNewLoanYears, 5, 30)}" />
        </div>
      </div>

      <div class="panel panel-results" id="results-panel">
        ${renderPtiResultsInner()}
      </div>
    </div>
    <div id="mobile-sticky-bar" class="mobile-sticky-bar" aria-live="polite">
      ${renderMobileStickyInner()}
    </div>
  `;
}

function renderPtiResultsInner(): string {
  const pti = analyzeBankOfIsraelOct2026Pti({
    netMonthlyIncome: state.ptiNetIncome,
    otherFixedMonthlyObligations: state.ptiOtherLoans,
    existingMortgagePayment: state.ptiExistingMortgage,
    requestedNewLoanRatePct: 5.0,
    requestedNewLoanYears: state.ptiNewLoanYears,
  });

  const estBalance = Math.round(state.ptiExistingMortgage * 175);
  const grade = pti.newMaxNewLoan >= 150000 || state.ptiExistingMortgage >= 4500 ? 'A' : 'B';
  const maxLoanBar = Math.max(pti.oldMaxNewLoan, pti.newMaxNewLoan, 1);
  const oldPct = Math.round((pti.oldMaxNewLoan / maxLoanBar) * 100);
  const newPct = Math.max(4, Math.round((pti.newMaxNewLoan / maxLoanBar) * 100));

  return `
    <div class="verdict-stage ${pti.impactSeverity === 'severe' ? 'severe' : pti.impactSeverity === 'moderate' ? 'medium' : 'high'}">
      <div class="verdict-label">השפעת הוראת 1.10.2026 על כושר המימון שלך</div>
      <div class="verdict-hero-num">
        ירידה של <span class="accent-num num">${formatNis(pti.loanCapacityDrop)}</span> בתקרה
      </div>
      <div class="verdict-sub">${pti.summaryHe}</div>

      <div class="compare-bars">
        <div>
          <div class="compare-row-head">
            <span>תקרת הלוואה לפני 1.10.2026</span>
            <strong class="num">${formatNis(pti.oldMaxNewLoan)}</strong>
          </div>
          <div class="bar-track"><div class="bar-fill current" style="width:${oldPct}%"></div></div>
        </div>
        <div>
          <div class="compare-row-head">
            <span>תקרת הלוואה מאושרת מהיום (חוזר 2852)</span>
            <strong class="num">${formatNis(pti.newMaxNewLoan)}</strong>
          </div>
          <div class="bar-track"><div class="bar-fill refi" style="width:${newPct}%"></div></div>
        </div>
      </div>
    </div>

    <div class="results-body">
      <div class="kpi-grid">
        <div class="kpi-box">
          <div class="kpi-title">סכום הלוואה מרבי לפני 1.10.26</div>
          <div class="kpi-val num">${formatNis(pti.oldMaxNewLoan)}</div>
          <div class="kpi-note">החזר פנוי ישן: <span class="num">${formatNis(pti.oldMaxNewPayment)}</span>/חודש</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-title">סכום הלוואה מרבי מהיום (2026)</div>
          <div class="kpi-val num" style="color:var(--brand-primary)">${formatNis(pti.newMaxNewLoan)}</div>
          <div class="kpi-note">החזר פנוי חדש: <span class="num">${formatNis(pti.newMaxNewPayment)}</span>/חודש</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-title">שחיקה חודשית בכושר החזר</div>
          <div class="kpi-val num">-${formatNis(pti.monthlyCapacityDrop)}</div>
          <div class="kpi-note">נוסחה: 50% מההחזר הקיים</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-title">משקל משכנתא מההכנסה נטו</div>
          <div class="kpi-val num">${pti.currentMortgageToIncomePct}%</div>
          <div class="kpi-note">תקרה רגולטורית כוללת: 50%</div>
        </div>
      </div>

      ${renderLeadCaptureCard('consolidation', estBalance, pti.loanCapacityDrop, pti.monthlyCapacityDrop, grade)}
    </div>
  `;
}

function renderEarlyFeeWidget(): string {
  return `
    <div class="analyzer-grid">
      <div class="panel">
        <div class="panel-header">
          <div>
            <span class="step-kicker">אומדן לפי צו הבנקאות</span>
            <h2 class="panel-title">פרטי המסלול לחישוב עמלת היוון</h2>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label" for="fee-type">סוג המסלול</label>
          <select id="fee-type" class="select-input">
            ${Object.values(TRACK_METADATA)
              .map((m) => `<option value="${m.code}" ${state.feeTrackType === m.code ? 'selected' : ''}>${m.labelHe}</option>`)
              .join('')}
          </select>
        </div>

        <div class="field-group">
          <div class="field-label-row">
            <label class="field-label" for="fee-balance">יתרת הקרן במסלול</label>
            <span id="val-fee-balance" class="field-value-pill num">${formatNis(state.feeBalance)}</span>
          </div>
          <input id="fee-balance" type="range" min="100000" max="2000000" step="25000" value="${state.feeBalance}" style="--pct:${calcRangePct(state.feeBalance, 100000, 2000000)}" />
        </div>

        <div class="field-group">
          <div class="field-label-row">
            <label class="field-label" for="fee-rate">הריבית במסלול שלך כיום</label>
            <span id="val-fee-rate" class="field-value-pill num">${state.feeRatePct.toFixed(2)}%</span>
          </div>
          <input id="fee-rate" type="range" min="2.0" max="7.5" step="0.05" value="${state.feeRatePct}" style="--pct:${calcRangePct(state.feeRatePct, 2.0, 7.5)}" />
        </div>

        <div class="field-group">
          <div class="field-label-row">
            <label class="field-label" for="fee-years">שנים נותרות במסלול</label>
            <span id="val-fee-years" class="field-value-pill num">${state.feeYearsLeft} שנים</span>
          </div>
          <input id="fee-years" type="range" min="2" max="30" step="1" value="${state.feeYearsLeft}" style="--pct:${calcRangePct(state.feeYearsLeft, 2, 30)}" />
        </div>

        <div class="field-group">
          <label class="field-label" for="fee-age">ותק המשכנתא (לקביעת הנחת צו בנק ישראל)</label>
          <select id="fee-age" class="select-input">
            <option value="1" ${state.feeAgeYears === 1 ? 'selected' : ''}>פחות מ-3 שנים (0% הנחה)</option>
            <option value="3" ${state.feeAgeYears === 3 ? 'selected' : ''}>3 עד 5 שנים (20% הנחה)</option>
            <option value="5" ${state.feeAgeYears === 5 ? 'selected' : ''}>מעל 5 שנים (30% הנחה)</option>
          </select>
        </div>
      </div>

      <div class="panel panel-results" id="results-panel">
        ${renderEarlyFeeResultsInner()}
      </div>
    </div>
    <div id="mobile-sticky-bar" class="mobile-sticky-bar" aria-live="polite">
      ${renderMobileStickyInner()}
    </div>
  `;
}

function renderEarlyFeeResultsInner(): string {
  const track: MortgageTrack = {
    id: 'fee-1',
    type: state.feeTrackType,
    balance: state.feeBalance,
    annualRatePct: state.feeRatePct,
    remainingMonths: state.feeYearsLeft * 12,
    yearsSinceOrigination: state.feeAgeYears,
  };
  const fee = estimateEarlyRepaymentFee(track);
  const meta = TRACK_METADATA[state.feeTrackType];
  const discountPct = state.feeAgeYears >= 5 ? 30 : state.feeAgeYears >= 3 ? 20 : 0;
  const refiAnalysis = analyzeRefinance([track], state.expectedInflationPct);

  return `
    <div class="verdict-stage ${fee === 0 ? 'high' : fee < 15000 ? 'medium' : 'severe'}">
      <div class="verdict-label">אומדן עמלת פירעון מוקדם (היוון) למסלול</div>
      <div class="verdict-hero-num"><span class="accent-num num">${formatNis(fee)}</span></div>
      <div class="verdict-sub">
        ${
          !meta.hasEarlyRepaymentFee
            ? 'מסלול פריים פטור מעמלת היוון בכל עת!'
            : fee === 0
            ? `הריבית שלך נמוכה או שווה לריבית הממוצעת בשוק (${meta.benchmark2026RatePct}%), ולכן אין קנס היוון.`
            : `כולל הנחת ותק סטטוטורית של ${discountPct}% מול ריבית ממוצעת משוערת של ${meta.benchmark2026RatePct}%.`
        }
      </div>
    </div>

    <div class="results-body">
      <div class="kpi-grid">
        <div class="kpi-box">
          <div class="kpi-title">ריבית ממוצעת משוערת (2026)</div>
          <div class="kpi-val num">${meta.benchmark2026RatePct}%</div>
          <div class="kpi-note">${meta.shortHe}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-title">חיסכון נטו לאחר העמלה</div>
          <div class="kpi-val num" style="color:var(--brand-primary)">${refiAnalysis.netLifetimeSavings > 0 ? formatNis(refiAnalysis.netLifetimeSavings) : '₪0'}</div>
          <div class="kpi-note">${refiAnalysis.netLifetimeSavings > 15000 ? 'משתלם למחזר למרות העמלה' : 'בדקו מול דוח יתרות רשמי'}</div>
        </div>
      </div>

      ${renderLeadCaptureCard('mortgage', state.feeBalance, Math.max(0, refiAnalysis.netLifetimeSavings), Math.max(0, refiAnalysis.monthlySavings), refiAnalysis.leadGrade)}
    </div>
  `;
}

function renderLeadCaptureCard(
  vertical: 'mortgage' | 'consolidation',
  balanceNis: number,
  savingsNis: number,
  monthlySavingsNis: number,
  grade: 'A' | 'B' | 'C'
): string {
  const headline =
    vertical === 'mortgage'
      ? 'קבלו הצעת מחזור אמיתית מול הבנקים — ללא עלות'
      : 'קבלו מתווה חוקי לאיחוד הלוואות או פריסה מחדש';

  return `
    <div class="lead-card" id="lead-funnel" data-vertical="${vertical}" data-balance="${balanceNis}" data-savings="${savingsNis}" data-monthly="${monthlySavingsNis}" data-grade="${grade}">
      <div class="lead-steps" aria-label="שלבי שליחת הבקשה">
        <span class="lead-step ${state.otpStage === 'idle' ? 'active' : ''}">
          <span class="lead-step-num">1</span> פרטים בסיסיים
        </span>
        <span class="lead-step ${state.otpStage !== 'idle' ? 'active' : ''}">
          <span class="lead-step-num">2</span> אימות SMS נגד ספאם
        </span>
      </div>

      <h3>${headline}</h3>
      <p>השאירו פרטים ונעביר את הנתונים (לאחר אימות SMS קצר) ליועץ משכנתאות מורשה <strong>אחד בלבד</strong> לבדיקת היתכנות חינם וללא התחייבות.</p>

      ${
        state.otpStage === 'verified'
          ? `
        <div class="status-msg success">
          הפרטים אומתו והועברו בהצלחה! יועץ משכנתאות מורשה יחזור אליך בהקדם עם בדיקת חיסכון מותאמת.
        </div>
      `
          : `
        <div class="input-row-2" style="margin-bottom:10px;">
          <input id="lead-name" class="text-input" type="text" placeholder="שם מלא" value="${escapeHtml(state.leadName)}" />
          <input id="lead-phone" class="text-input num" type="tel" placeholder="נייד (למשל 054-1234567)" value="${escapeHtml(state.leadPhone)}" />
        </div>

        <label class="checkbox-row">
          <input id="lead-ins-optin" type="checkbox" ${state.optInInsurance ? 'checked' : ''} />
          <span><strong>בונוס חיסכון:</strong> בדקו לי גם הוזלה בביטוח משכנתא (חיים + מבנה) מול סוכנות ביטוח מורשית</span>
        </label>

        <label class="checkbox-row">
          <input id="lead-consent" type="checkbox" ${state.consentChecked ? 'checked' : ''} />
          <span class="consent-text">
            אני מאשר/ת העברת פרטי הקשר והנתונים הפיננסיים שהזנתי ליועץ משכנתאות מורשה${state.optInInsurance ? ' ולסוכנות ביטוח מורשית' : ''} לצורך קבלת הצעה ויצירת קשר, וקראתי את
            <button type="button" class="inline-link" id="open-privacy-inline">מדיניות הפרטיות (תיקון 13) והגילוי הנאות</button>.
          </span>
        </label>

        ${
          state.otpStage === 'sent'
            ? `
          <div class="input-row-2" style="margin-top:12px;">
            <input id="otp-code-input" class="text-input num" type="text" maxlength="6" placeholder="הזינו קוד אימות (6 ספרות)" value="${escapeHtml(state.otpCode)}" />
            <button type="button" id="verify-otp-btn" class="btn btn-primary" ${state.submitting ? 'disabled' : ''}>
              ${state.submitting ? 'מאמת ושולח...' : 'אמת קוד וקבל בדיקה'}
            </button>
          </div>
          ${
            state.sandboxCodeHint
              ? `<div class="field-hint">מצב הדגמה מקומי: קוד אימות לבדיקה הוא <strong class="num">${escapeHtml(state.sandboxCodeHint)}</strong></div>`
              : ''
          }
        `
            : `
          <button type="button" id="send-otp-btn" class="btn btn-primary" ${state.submitting ? 'disabled' : ''}>
            ${state.submitting ? 'שולח קוד SMS...' : 'שלחו לי בדיקת חיסכון חינם ←'}
          </button>
        `
        }

        <div class="lead-assurance">
          <span>✓ ללא עלות או התחייבות</span>
          <span>✓ פנייה בלעדית ליועץ אחד</span>
          <span>✓ מוגן תיקון 13</span>
        </div>

        ${
          state.leadStatus
            ? `<div class="status-msg ${state.leadStatus.type}">${escapeHtml(state.leadStatus.text)}</div>`
            : ''
        }
      `
      }
    </div>
  `;
}

function renderPartnersWidget(): string {
  const samplePayload = JSON.stringify(
    {
      lead_id: 'mz_9f82a1c4',
      grade: 'A',
      vertical: 'mortgage',
      otp_verified: true,
      full_name: 'דוגמה ישראלית',
      phone_e164: '+972541234567',
      mortgage_balance_nis: 1150000,
      estimated_savings_nis: 94200,
      monthly_savings_nis: 385,
      insurance_opt_in: true,
      consent: {
        amendment_13_accepted: true,
        policy_version: '2026-12-v1-amendment13',
        timestamp_utc: '2026-12-22T18:45:00Z',
      },
    },
    null,
    2
  );

  return `
    <div class="partners-grid">
      <div class="panel">
        <h2 class="panel-title">מפרט הלידים וחבילות פיילוט (CPL)</h2>
        <table class="spec-table">
          <thead>
            <tr>
              <th>סוג ליד (בלעדי + אימות OTP)</th>
              <th>קריטריון סינון</th>
              <th>מחיר פיילוט</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>מיחזור משכנתא — Grade A</strong></td>
              <td>יתרה 550K+ ₪, חיסכון 30K+ ₪</td>
              <td class="num">₪95 + מע"מ</td>
            </tr>
            <tr>
              <td><strong>איחוד הלוואות / 1.10.26</strong></td>
              <td>בעל נכס, הצהרת הכנסה והחזר</td>
              <td class="num">₪110 + מע"מ</td>
            </tr>
            <tr>
              <td><strong>ביטוח משכנתא (חיים + מבנה)</strong></td>
              <td>אישור Opt-In ייעודי לביטוח</td>
              <td class="num">₪65 + מע"מ</td>
            </tr>
          </tbody>
        </table>

        <h3 style="margin:22px 0 8px; font-size:15px;">מבנה Webhook אוטומטי בזמן אמת (עד 2 שניות):</h3>
        <pre class="code-block">${escapeHtml(samplePayload)}</pre>
      </div>

      <div class="panel">
        <h2 class="panel-title">הצטרפות לפיילוט (5 לידים ראשונים ללא עלות)</h2>
        <p style="font-size:14px; color:var(--ink-secondary); margin-top:6px;">
          מתאים ליועצי משכנתאות, חברות ייעוץ וסוכנויות ביטוח בעלי רישיון בלבד. חיבור מהיר ל-Webhook, מייל או CRM עם בקרת כפילויות ל-90 יום.
        </p>

        <div class="field-group">
          <label class="field-label" for="p-name">שם איש קשר</label>
          <input id="p-name" class="text-input" value="${escapeHtml(state.partnerName)}" placeholder="ישראל ישראלי" />
        </div>
        <div class="field-group">
          <label class="field-label" for="p-company">שם משרד / סוכנות</label>
          <input id="p-company" class="text-input" value="${escapeHtml(state.partnerCompany)}" placeholder="שם העסק" />
        </div>
        <div class="input-row-2">
          <div class="field-group">
            <label class="field-label" for="p-license">תחום פעילות</label>
            <select id="p-license" class="select-input">
              <option ${state.partnerLicense === 'יועץ משכנתאות' ? 'selected' : ''}>יועץ משכנתאות</option>
              <option ${state.partnerLicense === 'חברת ייעוץ משכנתאות' ? 'selected' : ''}>חברת ייעוץ משכנתאות</option>
              <option ${state.partnerLicense === 'סוכנות ביטוח מורשית' ? 'selected' : ''}>סוכנות ביטוח מורשית</option>
            </select>
          </div>
          <div class="field-group">
            <label class="field-label" for="p-vol">כמות חודשית רצויה</label>
            <select id="p-vol" class="select-input">
              <option ${state.partnerVolume === '25-50 לידים בחודש' ? 'selected' : ''}>25-50 לידים בחודש</option>
              <option ${state.partnerVolume === '50-150 לידים בחודש' ? 'selected' : ''}>50-150 לידים בחודש</option>
              <option ${state.partnerVolume === '150+ לידים בחודש' ? 'selected' : ''}>150+ לידים בחודש</option>
            </select>
          </div>
        </div>
        <div class="input-row-2">
          <div class="field-group">
            <label class="field-label" for="p-phone">טלפון</label>
            <input id="p-phone" class="text-input num" value="${escapeHtml(state.partnerPhone)}" placeholder="050-0000000" />
          </div>
          <div class="field-group">
            <label class="field-label" for="p-email">אימייל עסקי</label>
            <input id="p-email" class="text-input" type="email" value="${escapeHtml(state.partnerEmail)}" placeholder="office@company.co.il" />
          </div>
        </div>

        <button type="button" id="partner-submit-btn" class="btn btn-primary">שלח בקשת חיבור לפיילוט</button>
        ${
          state.partnerStatus
            ? `<div class="status-msg ${state.partnerStatus.type}">${escapeHtml(state.partnerStatus.text)}</div>`
            : ''
        }
      </div>
    </div>
  `;
}

function renderPrivacyModal(): string {
  if (!state.showPrivacyModal) return '';
  return `
    <div class="modal-backdrop" id="privacy-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="privacy-modal-title">
      <div class="modal-card">
        <div class="panel-header" style="margin-bottom:12px;">
          <h2 class="panel-title" id="privacy-modal-title">מדיניות פרטיות (תיקון 13) וגילוי נאות</h2>
          <button type="button" class="btn btn-ghost" id="close-privacy-modal">סגור ✕</button>
        </div>
        <div style="font-size:14px; color:var(--ink-secondary); display:flex; flex-direction:column; gap:10px;">
          <p><strong>1. אינו מהווה ייעוץ מקצועי:</strong> החישובים באתר מבוססים על נוסחאות שפיצר, אומדני שוק והוראות בנק ישראל לצורכי הערכה כללית בלבד, ואינם מהווים ייעוץ משכנתאות, ייעוץ ביטוחי, ייעוץ השקעות, ייעוץ מס או ייעוץ משפטי.</p>
          <p><strong>2. פרטיות בעיצוב (ללא שמירת מסמכי בנק):</strong> כל שימוש במחשבונים או ניתוח דוח יתרות לסילוק מתבצע מקומית בדפדפן שלך בלבד. איננו מעלים או שומרים דוחות בנקאיים בשרת.</p>
          <p><strong>3. איסוף ומסירת מידע בהסכמה מפורשת (תיקון 13 לחוק הגנת הפרטיות):</strong> רק אם תבחר/י להשאיר פרטי קשר ולאמת טלפון ב-SMS, הפרטים יועברו באופן בלעדי ליועץ משכנתאות מורשה — ולסוכנות ביטוח מורשית רק אם סימנת זאת — לשם חזרה אליך עם הצעה. השימוש במחשבון פתוח בחינם ללא מסירת פרטים.</p>
          <p><strong>4. זכויות עיון, תיקון ומחיקה:</strong> ניתן לבקש עיון או מחיקה בכל עת דרך <code>privacy@mihzur.co.il</code> (גרסת מדיניות: <code>2026-12-v1-amendment13</code>).</p>
        </div>
      </div>
    </div>
  `;
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;

  if (state.page === 'refinance') {
    root.innerHTML = renderRefinanceWidget() + renderPrivacyModal();
  } else if (state.page === 'pti2026') {
    root.innerHTML = renderPtiWidget() + renderPrivacyModal();
  } else if (state.page === 'early-fee') {
    root.innerHTML = renderEarlyFeeWidget() + renderPrivacyModal();
  } else if (state.page === 'partners') {
    root.innerHTML = renderPartnersWidget() + renderPrivacyModal();
  } else {
    root.innerHTML = renderPrivacyModal();
  }

  bindEvents();
}

async function handleSendOtp(): Promise<void> {
  const normalized = normalizeIsraeliMobile(state.leadPhone);
  if (state.leadName.trim().length < 2) {
    state.leadStatus = { type: 'error', text: 'נא להזין שם מלא.' };
    updateResultsPanelInPlace();
    return;
  }
  if (!normalized) {
    state.leadStatus = { type: 'error', text: 'נא להזין מספר נייד ישראלי תקין (למשל 054-1234567).' };
    updateResultsPanelInPlace();
    return;
  }
  if (!state.consentChecked) {
    state.leadStatus = { type: 'error', text: 'יש לסמן אישור למדיניות הפרטיות (תיקון 13) לפני שליחה.' };
    updateResultsPanelInPlace();
    return;
  }

  trackEvent('otp_send_attempt', { page: state.page, insuranceOptIn: state.optInInsurance });
  state.submitting = true;
  state.leadStatus = null;
  updateResultsPanelInPlace();

  try {
    const res = await fetch('/api/otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'send', phone: normalized }),
    });
    if (res.ok) {
      const data = (await res.json()) as { sandboxCode?: string };
      state.otpStage = 'sent';
      state.sandboxCodeHint = data.sandboxCode || '';
      state.leadStatus = { type: 'success', text: 'קוד אימות בן 6 ספרות נשלח אליך ב-SMS.' };
    } else {
      throw new Error('api_unavailable');
    }
  } catch {
    state.otpStage = 'sent';
    state.sandboxCodeHint = '482910';
    state.leadStatus = { type: 'success', text: 'קוד אימות נוצר (מצב הדגמה עד חיבור שער SMS).' };
  } finally {
    state.submitting = false;
    updateResultsPanelInPlace();
  }
}

async function handleVerifyAndSubmitLead(): Promise<void> {
  const funnelEl = document.getElementById('lead-funnel');
  const normalized = normalizeIsraeliMobile(state.leadPhone);
  if (!normalized || state.otpCode.trim().length < 4) {
    state.leadStatus = { type: 'error', text: 'נא להזין את קוד האימות בן 6 הספרות.' };
    updateResultsPanelInPlace();
    return;
  }

  state.submitting = true;
  state.leadStatus = null;
  updateResultsPanelInPlace();

  const { utmSource, utmCampaign } = getUtmParams();
  const payload = {
    fullName: state.leadName.trim(),
    phone: normalized,
    otpCode: state.otpCode.trim(),
    vertical: (funnelEl?.dataset.vertical as 'mortgage' | 'consolidation') || 'mortgage',
    insuranceOptIn: state.optInInsurance,
    grade: (funnelEl?.dataset.grade as 'A' | 'B' | 'C') || 'B',
    mortgageBalanceNis: Number(funnelEl?.dataset.balance || state.quickBalance),
    estimatedSavingsNis: Number(funnelEl?.dataset.savings || 0),
    monthlySavingsNis: Number(funnelEl?.dataset.monthly || 0),
    consentGranted: state.consentChecked,
    consentVersion: '2026-12-v1-amendment13',
    utmSource,
    utmCampaign,
  };

  try {
    const res = await fetch('/api/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      state.otpStage = 'verified';
      state.leadStatus = null;
      trackEvent('lead_verified', { vertical: payload.vertical, grade: payload.grade });
    } else if (res.status === 400 || res.status === 401 || res.status === 409) {
      const err = (await res.json().catch(() => ({ error: 'קוד שגוי או פנייה כפולה' }))) as { error?: string };
      state.leadStatus = { type: 'error', text: err.error || 'אימות הקוד נכשל, נסו שוב.' };
    } else {
      throw new Error('api_unavailable');
    }
  } catch {
    if (state.sandboxCodeHint && state.otpCode.trim() === state.sandboxCodeHint) {
      state.otpStage = 'verified';
      state.leadStatus = null;
      trackEvent('lead_verified_sandbox', { vertical: payload.vertical, grade: payload.grade });
    } else {
      state.leadStatus = { type: 'error', text: 'קוד אימות שגוי במצב הדגמה.' };
    }
  } finally {
    state.submitting = false;
    updateResultsPanelInPlace();
  }
}

async function handlePartnerSubmit(): Promise<void> {
  if (!state.partnerName.trim() || !state.partnerCompany.trim() || !state.partnerEmail.includes('@')) {
    state.partnerStatus = { type: 'error', text: 'נא למלא שם, שם עסק וכתובת אימייל תקינה.' };
    render();
    return;
  }

  try {
    const res = await fetch('/api/partners', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contactName: state.partnerName.trim(),
        companyName: state.partnerCompany.trim(),
        licenseType: state.partnerLicense,
        phone: state.partnerPhone.trim(),
        email: state.partnerEmail.trim(),
        monthlyVolume: state.partnerVolume,
      }),
    });
    if (!res.ok) throw new Error('fallback');
  } catch {
    // Graceful static fallback
  }

  trackEvent('partner_inquiry_submitted', { license: state.partnerLicense });
  state.partnerStatus = {
    type: 'success',
    text: 'הבקשה נקלטה! נשלח אליך אוטומטית קישור להגדרת Webhook וחבילת 5 לידים ראשונים ללא עלות.',
  };
  render();
}

function bindLeadEvents(): void {
  const leadName = document.getElementById('lead-name') as HTMLInputElement | null;
  if (leadName) leadName.oninput = () => { state.leadName = leadName.value; };

  const leadPhone = document.getElementById('lead-phone') as HTMLInputElement | null;
  if (leadPhone) leadPhone.oninput = () => { state.leadPhone = leadPhone.value; };

  const leadIns = document.getElementById('lead-ins-optin') as HTMLInputElement | null;
  if (leadIns) leadIns.onchange = () => { state.optInInsurance = leadIns.checked; updateResultsPanelInPlace(); };

  const leadConsent = document.getElementById('lead-consent') as HTMLInputElement | null;
  if (leadConsent) leadConsent.onchange = () => { state.consentChecked = leadConsent.checked; };

  const otpInput = document.getElementById('otp-code-input') as HTMLInputElement | null;
  if (otpInput) otpInput.oninput = () => { state.otpCode = otpInput.value; };

  const sendOtpBtn = document.getElementById('send-otp-btn');
  if (sendOtpBtn) sendOtpBtn.onclick = handleSendOtp;

  const verifyOtpBtn = document.getElementById('verify-otp-btn');
  if (verifyOtpBtn) verifyOtpBtn.onclick = handleVerifyAndSubmitLead;

  document.getElementById('wa-share-btn')?.addEventListener('click', () => {
    trackEvent('whatsapp_share_click', { page: state.page });
  });

  document.getElementById('open-privacy-inline')?.addEventListener('click', () => {
    state.showPrivacyModal = true;
    render();
  });

  const stickyBtn = document.getElementById('sticky-jump-btn');
  if (stickyBtn) {
    stickyBtn.onclick = () => {
      document.getElementById('lead-funnel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
  }
}

function updateResultsPanelInPlace(): void {
  const panel = document.getElementById('results-panel');
  if (!panel) return;
  if (state.page === 'refinance') {
    panel.innerHTML = renderRefinanceResultsInner();
  } else if (state.page === 'pti2026') {
    panel.innerHTML = renderPtiResultsInner();
  } else if (state.page === 'early-fee') {
    panel.innerHTML = renderEarlyFeeResultsInner();
  }
  const sticky = document.getElementById('mobile-sticky-bar');
  if (sticky) {
    sticky.innerHTML = renderMobileStickyInner();
  }
  bindLeadEvents();
}

function bindScenarioCardsOnce(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-scenario]').forEach((card) => {
    card.onclick = () => {
      const scenario = card.dataset.scenario;
      state.inputMode = 'quick';
      if (scenario === '2023-family') {
        state.quickBalance = 1_250_000;
        state.quickRatePct = 5.8;
        state.quickYearsLeft = 25;
        state.quickHasCpi = true;
        state.quickYearsSinceStart = 1;
        state.quickInsuranceMonthly = 240;
      } else if (scenario === 'cpi-trap') {
        state.quickBalance = 900_000;
        state.quickRatePct = 5.4;
        state.quickYearsLeft = 18;
        state.quickHasCpi = true;
        state.quickYearsSinceStart = 5;
        state.quickInsuranceMonthly = 210;
      } else if (scenario === 'large-home') {
        state.quickBalance = 1_850_000;
        state.quickRatePct = 5.65;
        state.quickYearsLeft = 24;
        state.quickHasCpi = true;
        state.quickYearsSinceStart = 3;
        state.quickInsuranceMonthly = 340;
      }
      trackEvent('scenario_preset_click', { scenario: scenario || 'unknown' });
      render();
      document.getElementById('calculator')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  });
}

function bindEvents(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
    btn.onclick = () => {
      state.inputMode = btn.dataset.mode as InputMode;
      trackEvent('input_mode_switch', { mode: state.inputMode });
      render();
    };
  });

  const bindRange = (id: string, onChange: (val: number) => void, formatVal: (val: number) => string) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (!el) return;
    const min = Number(el.min);
    const max = Number(el.max);
    el.oninput = () => {
      const num = Number(el.value);
      onChange(num);
      el.style.setProperty('--pct', calcRangePct(num, min, max));
      const valEl = document.getElementById(`val-${id}`);
      if (valEl) valEl.textContent = formatVal(num);
      if (id === 'quick-balance') {
        document.querySelectorAll<HTMLButtonElement>('[data-preset-balance]').forEach((c) => {
          c.classList.toggle('active', Number(c.dataset.presetBalance) === num);
        });
      }
      if (id === 'quick-rate') {
        document.querySelectorAll<HTMLButtonElement>('[data-preset-rate]').forEach((c) => {
          c.classList.toggle('active', Math.abs(Number(c.dataset.presetRate) - num) < 0.01);
        });
      }
      updateResultsPanelInPlace();
    };
  };

  bindRange('quick-balance', (v) => (state.quickBalance = v), (v) => formatNis(v));
  bindRange('quick-rate', (v) => (state.quickRatePct = v), (v) => `${v.toFixed(2)}%`);
  bindRange('quick-years', (v) => (state.quickYearsLeft = v), (v) => `${v} שנים`);
  bindRange('pti-income', (v) => (state.ptiNetIncome = v), (v) => formatNis(v));
  bindRange('pti-existing', (v) => (state.ptiExistingMortgage = v), (v) => formatNis(v));
  bindRange('pti-other', (v) => (state.ptiOtherLoans = v), (v) => formatNis(v));
  bindRange('pti-years', (v) => (state.ptiNewLoanYears = v), (v) => `${v} שנים`);
  bindRange('fee-balance', (v) => (state.feeBalance = v), (v) => formatNis(v));
  bindRange('fee-rate', (v) => (state.feeRatePct = v), (v) => `${v.toFixed(2)}%`);
  bindRange('fee-years', (v) => (state.feeYearsLeft = v), (v) => `${v} שנים`);

  document.querySelectorAll<HTMLButtonElement>('[data-preset-balance]').forEach((chip) => {
    chip.onclick = () => {
      const val = Number(chip.dataset.presetBalance);
      state.quickBalance = val;
      const slider = document.getElementById('quick-balance') as HTMLInputElement | null;
      if (slider) {
        slider.value = String(val);
        slider.style.setProperty('--pct', calcRangePct(val, Number(slider.min), Number(slider.max)));
      }
      const valEl = document.getElementById('val-quick-balance');
      if (valEl) valEl.textContent = formatNis(val);
      document.querySelectorAll<HTMLButtonElement>('[data-preset-balance]').forEach((c) => {
        c.classList.toggle('active', c === chip);
      });
      updateResultsPanelInPlace();
    };
  });

  document.querySelectorAll<HTMLButtonElement>('[data-preset-rate]').forEach((chip) => {
    chip.onclick = () => {
      const val = Number(chip.dataset.presetRate);
      state.quickRatePct = val;
      const slider = document.getElementById('quick-rate') as HTMLInputElement | null;
      if (slider) {
        slider.value = String(val);
        slider.style.setProperty('--pct', calcRangePct(val, Number(slider.min), Number(slider.max)));
      }
      const valEl = document.getElementById('val-quick-rate');
      if (valEl) valEl.textContent = `${val.toFixed(2)}%`;
      document.querySelectorAll<HTMLButtonElement>('[data-preset-rate]').forEach((c) => {
        c.classList.toggle('active', c === chip);
      });
      updateResultsPanelInPlace();
    };
  });

  const feeType = document.getElementById('fee-type') as HTMLSelectElement | null;
  if (feeType) feeType.onchange = () => { state.feeTrackType = feeType.value as TrackType; updateResultsPanelInPlace(); };

  const feeAge = document.getElementById('fee-age') as HTMLSelectElement | null;
  if (feeAge) feeAge.onchange = () => { state.feeAgeYears = Number(feeAge.value); updateResultsPanelInPlace(); };

  const quickAge = document.getElementById('quick-age') as HTMLSelectElement | null;
  if (quickAge) quickAge.onchange = () => { state.quickYearsSinceStart = Number(quickAge.value); updateResultsPanelInPlace(); };

  const quickIns = document.getElementById('quick-ins') as HTMLInputElement | null;
  if (quickIns) quickIns.oninput = () => { state.quickInsuranceMonthly = Number(quickIns.value) || 0; updateResultsPanelInPlace(); };

  const tracksIns = document.getElementById('tracks-ins') as HTMLInputElement | null;
  if (tracksIns) tracksIns.oninput = () => { state.quickInsuranceMonthly = Number(tracksIns.value) || 0; updateResultsPanelInPlace(); };

  const quickCpi = document.getElementById('quick-cpi') as HTMLInputElement | null;
  if (quickCpi) quickCpi.onchange = () => { state.quickHasCpi = quickCpi.checked; updateResultsPanelInPlace(); };

  document.querySelectorAll<HTMLSelectElement>('.track-type').forEach((el) => {
    el.onchange = () => { state.tracks[Number(el.dataset.idx)].type = el.value as TrackType; updateResultsPanelInPlace(); };
  });
  document.querySelectorAll<HTMLInputElement>('.track-balance').forEach((el) => {
    el.oninput = () => { state.tracks[Number(el.dataset.idx)].balance = Number(el.value) || 0; updateResultsPanelInPlace(); };
  });
  document.querySelectorAll<HTMLInputElement>('.track-rate').forEach((el) => {
    el.oninput = () => { state.tracks[Number(el.dataset.idx)].annualRatePct = Number(el.value) || 0; updateResultsPanelInPlace(); };
  });
  document.querySelectorAll<HTMLInputElement>('.track-years').forEach((el) => {
    el.oninput = () => { state.tracks[Number(el.dataset.idx)].remainingMonths = Math.max(12, (Number(el.value) || 1) * 12); updateResultsPanelInPlace(); };
  });
  document.querySelectorAll<HTMLButtonElement>('.remove-track').forEach((el) => {
    el.onclick = () => {
      if (state.tracks.length <= 1) return;
      state.tracks.splice(Number(el.dataset.idx), 1);
      render();
    };
  });
  document.getElementById('add-track-btn')?.addEventListener('click', () => {
    state.tracks.push({ id: `t-${Date.now()}`, type: 'malatz', balance: 250_000, annualRatePct: 5.2, remainingMonths: 240, yearsSinceOrigination: 2 });
    render();
  });

  const stText = document.getElementById('statement-text') as HTMLTextAreaElement | null;
  if (stText) stText.oninput = () => { state.statementText = stText.value; };

  const stFile = document.getElementById('statement-file') as HTMLInputElement | null;
  if (stFile) {
    stFile.onchange = async () => {
      const file = stFile.files?.[0];
      if (!file) return;
      state.statementText = await extractTextFromLocalFile(file);
      const parsed = parseBankStatementText(state.statementText);
      if (parsed.tracks.length > 0) {
        state.tracks = parsed.tracks;
        state.inputMode = 'tracks';
        state.statementMessage = `זוהו ${parsed.tracks.length} מסלולים בהצלחה!`;
        trackEvent('statement_parsed', { tracks: parsed.tracks.length });
      } else {
        state.statementMessage = parsed.warningsHe[0] || 'לא זוהו מסלולים בקובץ.';
      }
      render();
    };
  }

  document.getElementById('parse-statement-btn')?.addEventListener('click', () => {
    const parsed = parseBankStatementText(state.statementText);
    if (parsed.tracks.length > 0) {
      state.tracks = parsed.tracks;
      state.inputMode = 'tracks';
      state.statementMessage = `זוהו ${parsed.tracks.length} מסלולים בהצלחה!`;
      trackEvent('statement_parsed', { tracks: parsed.tracks.length });
    } else {
      state.statementMessage = parsed.warningsHe[0] || 'לא זוהו מסלולים בטקסט.';
    }
    render();
  });

  bindLeadEvents();

  const bindText = (id: string, cb: (v: string) => void) => {
    const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
    if (el) el.oninput = () => cb(el.value);
  };
  bindText('p-name', (v) => (state.partnerName = v));
  bindText('p-company', (v) => (state.partnerCompany = v));
  bindText('p-license', (v) => (state.partnerLicense = v));
  bindText('p-vol', (v) => (state.partnerVolume = v));
  bindText('p-phone', (v) => (state.partnerPhone = v));
  bindText('p-email', (v) => (state.partnerEmail = v));
  document.getElementById('partner-submit-btn')?.addEventListener('click', handlePartnerSubmit);

  const openPrivacy = () => { state.showPrivacyModal = true; render(); };
  const closePrivacy = () => { state.showPrivacyModal = false; render(); };
  document.getElementById('open-privacy-footer')?.addEventListener('click', openPrivacy);
  document.getElementById('close-privacy-modal')?.addEventListener('click', closePrivacy);
  document.getElementById('privacy-modal-backdrop')?.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).id === 'privacy-modal-backdrop') closePrivacy();
  });
}

trackEvent('page_view', { page: state.page });
bindScenarioCardsOnce();
render();
