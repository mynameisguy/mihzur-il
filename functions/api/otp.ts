/**
 * Cloudflare Pages Function: POST /api/otp
 * Dispatches 6-digit SMS OTP via 019SMS Israel (or sandbox mode) with rate-limiting.
 */

interface Env {
  DB: D1Database;
  OTP_SANDBOX_MODE?: string;
  SMS019_TOKEN?: string;
  SMS019_USERNAME?: string;
  SMS019_SENDER?: string;
}

interface D1Database {
  prepare(query: string): {
    bind(...values: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      run(): Promise<{ success: boolean }>;
    };
  };
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateSixDigitCode(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

export async function onRequestPost(context: { request: Request; env: Env }): Promise<Response> {
  const { request, env } = context;
  const body = (await request.json().catch(() => null)) as { phone?: string } | null;
  const phone = body?.phone?.trim() || '';

  if (!/^\+9725\d{8}$/.test(phone)) {
    return Response.json({ error: 'מספר נייד ישראלי לא תקין.' }, { status: 400 });
  }

  const now = Date.now();
  const oneHourAgo = now - 60 * 60 * 1000;
  const phoneHash = await sha256Hex(phone);

  // Rate-limit: max 3 OTPs per phone per hour to protect SMS budget
  const recent = await env.DB.prepare(
    'SELECT COUNT(*) as cnt FROM otp_codes WHERE phone_hash = ? AND created_at > ?'
  )
    .bind(phoneHash, oneHourAgo)
    .first<{ cnt: number }>();

  if ((recent?.cnt ?? 0) >= 3) {
    return Response.json(
      { error: 'נשלחו יותר מדי קודי אימות למספר זה. נסו שוב בעוד שעה.' },
      { status: 429 }
    );
  }

  const code = generateSixDigitCode();
  const codeHash = await sha256Hex(`${phone}:${code}`);
  const id = crypto.randomUUID();
  const expiresAt = now + 5 * 60 * 1000;

  await env.DB.prepare(
    'INSERT INTO otp_codes (id, phone_hash, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
  )
    .bind(id, phoneHash, codeHash, expiresAt, now)
    .run();

  if (env.OTP_SANDBOX_MODE === 'true' || !env.SMS019_TOKEN) {
    return Response.json({ ok: true, sandboxCode: code });
  }

  // Production 019SMS Israel API dispatch (~₪0.08 per SMS)
  const localPhone = `0${phone.slice(4)}`;
  const smsRes = await fetch('https://019sms.co.il/api', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.SMS019_TOKEN}`,
    },
    body: JSON.stringify({
      sms: {
        user: { username: env.SMS019_USERNAME || 'mashkanta' },
        source: env.SMS019_SENDER || 'Mashkanta',
        destinations: { phone: [localPhone] },
        message: `קוד האימות שלך במשכנתא-צ׳ק: ${code} (תקף ל-5 דקות)`,
      },
    }),
  });

  if (!smsRes.ok) {
    return Response.json({ error: 'תקלה זמנית בשליחת SMS. נסו שוב.' }, { status: 502 });
  }

  return Response.json({ ok: true });
}
