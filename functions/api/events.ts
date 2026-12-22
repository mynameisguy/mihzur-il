/**
 * Cloudflare Pages Function: POST /api/events
 * Persists cookie-free funnel telemetry into Cloudflare D1 for automated CRO & SEO stats.
 */

interface Env {
  DB: {
    prepare(q: string): {
      bind(...v: unknown[]): { run(): Promise<{ success: boolean }> };
    };
  };
}

export async function onRequestPost(context: { request: Request; env: Env }): Promise<Response> {
  const body = (await context.request.json().catch(() => null)) as {
    sessionId?: string;
    eventName?: string;
    meta?: Record<string, unknown>;
    utmSource?: string;
    utmCampaign?: string;
  } | null;

  if (!body?.eventName) {
    return new Response(null, { status: 204 });
  }

  await context.env.DB.prepare(
    'INSERT INTO funnel_events (id, session_id, event_name, meta_json, utm_source, utm_campaign, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(
      crypto.randomUUID(),
      (body.sessionId || 'anon').slice(0, 64),
      body.eventName.slice(0, 64),
      JSON.stringify(body.meta || {}).slice(0, 1000),
      (body.utmSource || 'direct').slice(0, 64),
      (body.utmCampaign || 'organic').slice(0, 64),
      Date.now()
    )
    .run()
    .catch(() => undefined);

  return new Response(null, { status: 204 });
}
