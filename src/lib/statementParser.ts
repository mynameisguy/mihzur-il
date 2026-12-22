/**
 * 100% Client-Side Israeli Bank Payoff Report (דוח יתרות לסילוק) Parser.
 * Runs exclusively inside the user's browser — no bank PDF or statement text
 * is ever transmitted to our servers (Amendment 13 privacy-by-design).
 */

import type { MortgageTrack, TrackType } from './mortgageEngine';

export interface ParsedStatementResult {
  tracks: MortgageTrack[];
  matchedLines: number;
  warningsHe: string[];
}

const TRACK_PATTERNS: Array<{ type: TrackType; regex: RegExp }> = [
  { type: 'prime', regex: /פריים|prime|P\s*[-+]/i },
  { type: 'kalatz', regex: /קבועה\s*לא\s*צמוד|קל["״׳']?צ|ללא\s*הצמדה.*קבועה/i },
  { type: 'katz', regex: /קבועה\s*צמוד|ק["״׳']?צ|צמודת?\s*מדד.*קבועה/i },
  { type: 'malatz', regex: /משתנה.*לא\s*צמוד|מל["״׳']?צ/i },
  { type: 'matz', regex: /משתנה.*צמוד|מ["״׳']?צ|עוגן\s*צמוד/i },
];

function detectTrackType(line: string): TrackType | null {
  for (const p of TRACK_PATTERNS) {
    if (p.regex.test(line)) return p.type;
  }
  return null;
}

/**
 * Parses pasted Hebrew bank payoff text or extracted text lines into structured MortgageTrack items.
 * Example line formats from Leumi / Hapoalim / Mizrahi-Tefahot / Discount:
 *   "פריים | יתרה: 340,000 ₪ | ריבית: 5.85% | 22 שנים"
 *   "קבועה צמודה (ק"צ) 280,000 4.1% 180 חודשים"
 */
export function parseBankStatementText(rawText: string): ParsedStatementResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 4);

  const tracks: MortgageTrack[] = [];
  const warningsHe: string[] = [];

  lines.forEach((line, idx) => {
    const type = detectTrackType(line);
    if (!type) return;

    // Extract balance (numbers >= 20,000, supporting comma separators)
    const balanceMatches = [...line.matchAll(/(?:₪\s*)?(\d{2,3}(?:,\d{3})+|\d{5,7})(?:\.\d{1,2})?/g)];
    const candidateBalances = balanceMatches
      .map((m) => Number(m[1].replace(/,/g, '')))
      .filter((n) => n >= 20000 && n <= 15000000);

    // Extract interest rate percentage (e.g., 4.85% or 5.9%)
    const rateMatch = line.match(/(\d{1,2}(?:\.\d{1,3})?)\s*%/);
    const annualRatePct = rateMatch ? Number(rateMatch[1]) : null;

    // Extract remaining term in months or years
    let remainingMonths = 240;
    const monthsMatch = line.match(/(\d{2,3})\s*(?:חודשים|חודש|תשלומים)/);
    const yearsMatch = line.match(/(\d{1,2})\s*(?:שנים|שנה)/);
    if (monthsMatch) {
      remainingMonths = Math.min(360, Math.max(12, Number(monthsMatch[1])));
    } else if (yearsMatch) {
      remainingMonths = Math.min(360, Math.max(12, Number(yearsMatch[1]) * 12));
    }

    if (candidateBalances.length > 0 && annualRatePct !== null && annualRatePct > 0 && annualRatePct < 20) {
      tracks.push({
        id: `parsed-${idx + 1}`,
        type,
        balance: candidateBalances[0],
        annualRatePct,
        remainingMonths,
        yearsSinceOrigination: 2,
      });
    }
  });

  if (tracks.length === 0) {
    warningsHe.push(
      'לא זוהו מסלולים מלאים בטקסט. ודאו שכל שורה כוללת שם מסלול (פריים / קל"צ / ק"צ / מל"צ / מ"צ), יתרה בש"ח וריבית באחוזים.'
    );
  }

  return {
    tracks,
    matchedLines: tracks.length,
    warningsHe,
  };
}

/**
 * Lightweight client-side text extraction for uncompressed/text-layer PDFs or TXT files.
 * Keeps processing 100% in-browser with zero external upload.
 */
export async function extractTextFromLocalFile(file: File): Promise<string> {
  if (file.type === 'text/plain' || file.name.toLowerCase().endsWith('.txt') || file.name.toLowerCase().endsWith('.csv')) {
    return file.text();
  }

  // Fallback UTF-8/Latin1 readable text extraction for text-based PDFs
  const buffer = await file.arrayBuffer();
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
  const parenChunks = [...decoded.matchAll(/\(([^()]{3,200})\)/g)].map((m) => m[1]);
  return parenChunks.length > 0 ? parenChunks.join('\n') : decoded;
}
