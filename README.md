# InfluenceHub OCI Serverless Function (`social-daily-sync`)

OCI Serverless Function (Fn Project / Node 20) that consumes messages from **Oracle Cloud Infrastructure (OCI) Queue** and fetches 1 day of metrics from **YouTube**, **Instagram**, or **Facebook**, storing the result in PostgreSQL (`SocialDailyMetric`).

---

## 1. Queue Message Payload Format
Each day's message pushed by `influencehubbackend` (`enqueueSocialBackfillDays`) looks like:
```json
{
  "userId": "user_123",
  "socialAccountId": "sa_01",
  "platform": "YOUTUBE",
  "date": "2026-12-08"
}
```
- On account connect, `90` messages (1 per day for the last 90 days) are published to OCI Queue.
- The function processes messages **one by one (sequentially)** and uses `Pool({ max: 1 })` to protect PostgreSQL connection limits.

---

## 2. Environment Variables
Configure these on your OCI Function Application (or `.env` locally):
- `DATABASE_URL`
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `META_API_VERSION` (e.g. `v27.0`)

---

## 3. Build & Deploy to OCI Functions
```bash
npm install
npm run build
fn deploy --app <your-oci-fn-app-name>
```

In OCI Console:
1. Create an **OCI Queue** and copy its `OCI_QUEUE_ENDPOINT` + `OCI_QUEUE_ID` into `influencehubbackend/.env`.
2. Create an **OCI Service Connector** (Source: **Queue**, Target: **Functions → `social-daily-sync`**) with batch size `1` so messages execute sequentially one by one.
