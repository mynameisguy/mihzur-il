# משכנתא-צ׳ק (MashkantaCheck) — Automated Israeli Mortgage & PTI Savings Engine

Zero-human-support, 100% client-side-privacy Hebrew RTL web app built for Cloudflare Pages + Workers + D1 (zero Google Cloud / Google Ads dependency).

## Features
- **Israeli Refinance Calculator (`בדיקת מחזור וביטוח`)**: Multi-track Spitzer + monthly-compounded CPI (`צמוד מדד`) simulator, statutory early-repayment fee (`עמלת היוון`) estimator, and mortgage insurance (`ביטוח חיים + מבנה`) overpayment check.
- **100% Client-Side Payoff Statement Parser (`דוח יתרות לסילוק`)**: Parses pasted/local Israeli bank statements exclusively in the browser.
- **Bank of Israel Oct 1, 2026 PTI Calculator (`חוזר 2852`)**: Compares pre- vs. post-Oct 2026 max additional loan capacity for debt consolidation & loans against property.
- **Zero-Support Automated Monetization Funnel**: SMS OTP verification (`019SMS Israel`), 90-day SHA-256 phone deduplication, Grade A/B/C lead scoring, HMAC-SHA256 signed real-time webhooks to licensed Mortgage + Insurance partners, and Amendment 13 (`תיקון 13`) consent audit trail.
- **Self-Serve B2B Partner Portal (`לשותפים ויועצים`)**: Automated intake for licensed Israeli mortgage brokers and insurance agencies.

## Local Development & Tests
```bash
npm install
npm test
npm run dev
npm run build
```

## 1-Command Cloudflare Pages Deployment (Non-Google Infrastructure)
1. Create a Cloudflare D1 database:
   ```bash
   npx wrangler d1 create mashkanta_check_db
   npx wrangler d1 execute mashkanta_check_db --file=./schema.sql
   ```
2. Put your D1 `database_id` into `wrangler.toml`.
3. Configure secrets in Cloudflare Pages dashboard:
   - `SMS019_TOKEN`, `SMS019_USERNAME`, `SMS019_SENDER` (for live Israeli SMS OTP)
   - `ADMIN_ALERT_WEBHOOK` (optional Telegram/Slack error & new-partner ping)
4. Deploy:
   ```bash
   npm run build
   npx wrangler pages deploy dist
   ```
