/**
 * Cloudflare Pages Function: POST /api/partners
 * Self-serve intake for licensed Israeli mortgage advisors & insurance agencies.
 */

interface Env {
  DB: D1Database;
  ADMIN_ALERT_WEBHOOK?: string;
}

interface D1Database {
  prepare(query: string): {
    bind(...values: unknown[]): {
      run(): Promise<{ success: boolean }>;
    };
  };
}

export async function onRequestPost(context: { request: Request; env: Env }): Promise<Response> {
  const { request, env } = context;
  const body = (await request.json().catch(() => null)) as {
    contactName?: string;
    companyName?: string;
    licenseType?: string;
    phone?: string;
    email?: string;
    monthlyVolume?: string;
  } | null;

  if (!body?.contactName || !body?.companyName || !body?.email?.includes('@')) {
    return Response.json({ error: 'נא להזין את כל פרטי השותף.' }, { status: 400 });
  }

  const id = `prt_${crypto.randomUUID().slice(0, 10)}`;
  const now = Date.now();

  await env.DB.prepare(
    `INSERT INTO partner_inquiries (id, contact_name, company_name, license_type, phone, email, monthly_volume, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      body.contactName.trim(),
      body.companyName.trim(),
      body.licenseType || 'יועץ משכנתאות',
      body.phone?.trim() || '',
      body.email.trim(),
      body.monthlyVolume || '25-50',
      now
    )
    .run();

  if (env.ADMIN_ALERT_WEBHOOK) {
    await fetch(env.ADMIN_ALERT_WEBHOOK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: `New B2B Partner Pilot Inquiry: ${body.companyName} (${body.licenseType}) — ${body.contactName} | ${body.email} | ${body.monthlyVolume}`,
      }),
    }).catch(() => undefined);
  }

  return Response.json({ ok: true, id });
}
