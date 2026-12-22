/**
 * Privacy-first, cookie-free funnel telemetry (Amendment 13 friendly).
 * Tracks anonymous session interaction milestones without third-party cookies.
 */

const SESSION_KEY = 'mihzur_anon_sid';

function getSessionId(): string {
  try {
    let sid = sessionStorage.getItem(SESSION_KEY);
    if (!sid) {
      sid = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem(SESSION_KEY, sid);
    }
    return sid;
  } catch {
    return 'anon';
  }
}

export function trackEvent(eventName: string, meta?: Record<string, string | number | boolean>): void {
  const params = new URLSearchParams(window.location.search);
  const payload = {
    sessionId: getSessionId(),
    eventName,
    path: window.location.pathname,
    meta: meta || {},
    utmSource: params.get('utm_source') || 'direct',
    utmCampaign: params.get('utm_campaign') || 'organic',
    ts: Date.now(),
  };

  // Non-blocking beacon to edge telemetry when backend is attached (Cloudflare Pages / custom domain)
  try {
    const host = window.location.hostname;
    const isStaticPreview =
      host === 'localhost' || host === '127.0.0.1' || host.endsWith('.github.io');
    if (navigator.sendBeacon && !isStaticPreview) {
      const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      navigator.sendBeacon('/api/events', blob);
    }
  } catch {
    // Silent no-op on static hosts
  }
}
