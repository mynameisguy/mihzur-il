-- MashkantaCheck Cloudflare D1 Schema (Amendment 13 / תיקון 13 Compliant)

CREATE TABLE IF NOT EXISTS otp_codes (
  id TEXT PRIMARY KEY,
  phone_hash TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  verified INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_otp_phone_hash ON otp_codes(phone_hash, created_at);

CREATE TABLE IF NOT EXISTS partners (
  id TEXT PRIMARY KEY,
  company_name TEXT NOT NULL,
  vertical TEXT NOT NULL CHECK (vertical IN ('mortgage', 'consolidation', 'insurance')),
  webhook_url TEXT NOT NULL,
  webhook_secret TEXT NOT NULL,
  cpl_nis INTEGER NOT NULL,
  daily_cap INTEGER NOT NULL DEFAULT 20,
  min_grade TEXT NOT NULL DEFAULT 'B' CHECK (min_grade IN ('A', 'B', 'C')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  phone_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone_e164 TEXT NOT NULL,
  city TEXT,
  vertical TEXT NOT NULL CHECK (vertical IN ('mortgage', 'consolidation')),
  insurance_opt_in INTEGER NOT NULL DEFAULT 0,
  grade TEXT NOT NULL CHECK (grade IN ('A', 'B', 'C')),
  mortgage_balance_nis INTEGER NOT NULL,
  estimated_savings_nis INTEGER NOT NULL,
  monthly_savings_nis INTEGER NOT NULL,
  pti_new_ratio REAL,
  payload_json TEXT NOT NULL,
  -- Israeli Privacy Law Amendment 13 (תיקון 13) Audit Fields
  consent_granted INTEGER NOT NULL DEFAULT 1,
  consent_version TEXT NOT NULL,
  consent_timestamp INTEGER NOT NULL,
  ip_hash TEXT,
  utm_source TEXT,
  utm_campaign TEXT,
  -- Delivery & Billing Tracking
  mortgage_partner_id TEXT,
  mortgage_delivery_status TEXT NOT NULL DEFAULT 'pending',
  insurance_partner_id TEXT,
  insurance_delivery_status TEXT NOT NULL DEFAULT 'skipped',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_leads_phone_dedup ON leads(phone_hash, vertical, created_at);
CREATE INDEX IF NOT EXISTS idx_leads_created ON leads(created_at);

CREATE TABLE IF NOT EXISTS partner_inquiries (
  id TEXT PRIMARY KEY,
  contact_name TEXT NOT NULL,
  company_name TEXT NOT NULL,
  license_type TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  monthly_volume TEXT NOT NULL,
  webhook_ready INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS funnel_events (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  event_name TEXT NOT NULL,
  meta_json TEXT,
  utm_source TEXT,
  utm_campaign TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_funnel_events_name ON funnel_events(event_name, created_at);
