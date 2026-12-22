/**
 * Cloudflare Pages Function: POST /api/leads
 * Verifies SMS OTP, enforces 90-day deduplication, persists Amendment 13 consent audit,
 * and dispatches signed real-time webhooks to licensed Mortgage + Insurance B2B partners.
 */

interface Env {
  DB: D1Database;
  PRIVACY_POLICY_VERSION?: string;
}

interface D1Database {
  prepare(query: string): {
    bind(...values: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
      run(): Promise<{ success: boolean }>;
    };
  };
}

interface PartnerRow {
  id: string;
  company_name: string;
  vertical: string;
  webhook_url: string;
  webhook_secret: string;
  cpl_nis: number;
  daily_cap: number;
  min_grade: 'A' | 'B' | 'C';
}

interface LeadRequest {
  fullName: string;
  phone: string;
  otpCode: string;
  vertical: 'mortgage' | 'consolidation';
  insuranceOptIn: boolean;
  grade: 'A' | 'B' | 'C';
  mortgageBalanceNis: number;
  estimatedSavingsNis: number;
  monthlySavingsNis: number;
  consentGranted: boolean;
  consentVersion?: string;
  utmSource?: string;
  utmCampaign?: string;
}

async function sha256Hex(input: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function gradeRank(grade: 'A' | 'B' | 'C'): number {
  return grade === 'A' ? 3 : grade === 'B' ? 2 : 1;
}

async function pickPartner(
  db: D1Database,
  vertical: 'mortgage' | 'consolidation' | 'insurance',
  leadGrade: 'A' | 'B' | 'C'
): Promise<PartnerRow | null> {
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);

  const partners = await db
    .prepare(
      'SELECT * FROM partners WHERE vertical = ? AND active = 1 ORDER BY cpl_nis DESC'
    )
    .bind(vertical)
    .all<PartnerRow>();

  for (const p of partners.results) {
    if (gradeRank(leadGrade) < gradeRank(p.min_grade)) continue;

    const col = vertical === 'insurance' ? 'insurance_partner_id' : 'mortgage_partner_id';
    const countRow = await db
      .prepare(`SELECT COUNT(*) as cnt FROM leads WHERE ${col} = ? AND created_at >= ?`)
      .bind(p.id, startOfDay.getTime())
      .first<{ cnt: number }>();

    if ((countRow?.cnt ?? 0) < p.daily_cap) {
      return p;
    }
  }
  return null;
}

async function dispatchWebhook(
  partner: PartnerRow,
  payload: Record<string, unknown>
): Promise<'delivered' | 'failed'> {
  const bodyStr = JSON.stringify(payload);
  const signature = await hmacSha256Hex(partner.webhook_secret, bodyStr);

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(partner.webhook_url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-MashkantaCheck-Signature': signature,
        },
        body: bodyStr,
      });
      if (res.ok) return 'delivered';
    } catch {
      // Retry once on transient edge error
    }
  }
  return 'failed';
}

export async function onRequestPost(context: { request: Request; env: Env }): Promise<Response> {
  const { request, env } = context;
  const body = (await request.json().catch(() => null)) as LeadRequest | null;

  if (!body || !body.consentGranted || !/^\+9725\d{8}$/.test(body.phone || '')) {
    return Response.json({ error: 'נתונים חסרים או אישור פרטיות לא סומן.' }, { status: 400 });
  }

  const now = Date.now();
  const phoneHash = await sha256Hex(body.phone);
  const expectedCodeHash = await sha256Hex(`${body.phone}:${body.otpCode?.trim() || ''}`);

  // 1. Verify SMS OTP
  const otpRow = await env.DB.prepare(
    'SELECT id, expires_at, verified FROM otp_codes WHERE phone_hash = ? AND code_hash = ? ORDER BY created_at DESC LIMIT 1'
  )
    .bind(phoneHash, expectedCodeHash)
    .first<{ id: string; expires_at: number; verified: number }>();

  if (!otpRow || otpRow.verified === 1 || otpRow.expires_at < now) {
    return Response.json({ error: 'קוד האימות שגוי או שפג תוקפו.' }, { status: 401 });
  }

  await env.DB.prepare('UPDATE otp_codes SET verified = 1 WHERE id = ?')
    .bind(otpRow.id)
    .run();

  // 2. Enforce 90-day deduplication per vertical (B2B buyer quality guarantee)
  const ninetyDaysAgo = now - 90 * 24 * 60 * 60 * 1000;
  const existing = await env.DB.prepare(
    'SELECT id FROM leads WHERE phone_hash = ? AND vertical = ? AND created_at > ? LIMIT 1'
  )
    .bind(phoneHash, body.vertical, ninetyDaysAgo)
    .first<{ id: string }>();

  if (existing) {
    return Response.json(
      { error: 'פנייתך כבר נקלטה במערכת ב-90 הימים האחרונים ונמצאת בטיפול.' },
      { status: 409 }
    );
  }

  const leadId = `mc_${crypto.randomUUID().slice(0, 12)}`;
  const ipHash = await sha256Hex(request.headers.get('CF-Connecting-IP') || 'unknown');
  const policyVersion = body.consentVersion || env.PRIVACY_POLICY_VERSION || '2026-12-v1-amendment13';

  const outboundPayload = {
    lead_id: leadId,
    grade: body.grade,
    vertical: body.vertical,
    otp_verified: true,
    full_name: body.fullName.trim(),
    phone_e164: body.phone,
    mortgage_balance_nis: Math.round(body.mortgageBalanceNis),
    estimated_savings_nis: Math.round(body.estimatedSavingsNis),
    monthly_savings_nis: Math.round(body.monthlySavingsNis),
    insurance_opt_in: Boolean(body.insuranceOptIn),
    consent: {
      amendment_13_accepted: true,
      policy_version: policyVersion,
      timestamp_utc: new Date(now).toISOString(),
    },
  };

  // 3. Route to primary licensed Mortgage/Consolidation partner + optional Insurance partner
  const primaryPartner = await pickPartner(env.DB, body.vertical, body.grade);
  const primaryStatus = primaryPartner
    ? await dispatchWebhook(primaryPartner, outboundPayload)
    : 'queued_no_partner';

  let insurancePartner: PartnerRow | null = null;
  let insuranceStatus: string = 'skipped';
  if (body.insuranceOptIn) {
    insurancePartner = await pickPartner(env.DB, 'insurance', body.grade);
    insuranceStatus = insurancePartner
      ? await dispatchWebhook(insurancePartner, { ...outboundPayload, vertical: 'insurance' })
      : 'queued_no_partner';
  }

  // 4. Persist immutable Amendment 13 audit trail & delivery status
  await env.DB.prepare(
    `INSERT INTO leads (
      id, phone_hash, full_name, phone_e164, vertical, insurance_opt_in, grade,
      mortgage_balance_nis, estimated_savings_nis, monthly_savings_nis, payload_json,
      consent_granted, consent_version, consent_timestamp, ip_hash, utm_source, utm_campaign,
      mortgage_partner_id, mortgage_delivery_status, insurance_partner_id, insurance_delivery_status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      leadId,
      phoneHash,
      body.fullName.trim(),
      body.phone,
      body.vertical,
      body.insuranceOptIn ? 1 : 0,
      body.grade,
      Math.round(body.mortgageBalanceNis),
      Math.round(body.estimatedSavingsNis),
      Math.round(body.monthlySavingsNis),
      JSON.stringify(outboundPayload),
      policyVersion,
      now,
      ipHash,
      body.utmSource || 'direct',
      body.utmCampaign || 'organic',
      primaryPartner?.id || null,
      primaryStatus,
      insurancePartner?.id || null,
      insuranceStatus,
      now
    )
    .run();

  return Response.json({ ok: true, leadId });
}
