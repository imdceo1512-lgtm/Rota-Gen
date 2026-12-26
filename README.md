# DB2 / Oracle DBA Shift Rota Generator

Real-time React + TypeScript + Tailwind CSS shift scheduling dashboard for multi-city DBA teams (`Chennai`, `Pune`, `Bangalore`), backed by **Cloudflare Workers + D1** for instant cross-device sync, with color-coded Excel (`.xlsx`), CSV, and JSON backup exports.

## Features

- **Excel-Style Monthly Grid & Mobile Cards:** Sticky Member/Location/Role and Fairness summary columns, multi-city holiday dots, distinct weekend vs. weekday colors (`Wknd IM`, `Wknd IA`, `Wknd Gen`), month-end spillover through Sunday, daily shift coverage checks, and a responsive Day-by-Day Card View highlighting today&apos;s date automatically.
- **Role-Aware Scheduling Engine:**
  - Enforces mandatory `SME` presence on every shift (`IM` & `IA`, weekdays & weekends).
  - Continuous weekly `SLM` (`SME` only), `IML` / `IAL` (`Mid` / `Junior` / `Sub Junior`), and `SLA` (`SME`, or `Mid` when another `SME` is in shift and Alert DBAs remain available).
  - Supports `Lead` and `New Joinee` (`IA`-only weekdays, excluded from workable coverage & weekends) and `Sub Junior` (weekday shifts & Alerts, excluded from weekends & `STANDBY`).
  - Default **3-person** weekends (`IM`, `IA`, `Gen` + `STANDBY`) and **4-person** weekends (`IM`, `IML`, `IA`, `IAL`), staggered next-week `CO`, multi-month weekend spacing, and Extreme No-Go override confirmation modal (never Thursdays or Morning roles).
- **Holidays, Mixed Leave & Pending CO:**
  - Per-city & All-Cities holiday pickers, `CL` / `FL` / `SL` / `CO` / `Redeem Pending CO` / `Mixed (Auto: H -> PCO -> CL)` / `Holiday Off (H)` requests, plus request editing.
  - Auto-compensatory `H` off placement in next week or the same month (avoiding Thursdays & preserving minimum headcounts) tagged with the worked holiday date, or credited to cumulative `Pending CO` across months.
- **Publish-Only Viewer Mode, Admin Approvals & Post-Publish Audit Log:**
  - **Team View (Read-Only):** Opens on the current calendar month, showing **published rotas only** (`Pending CO`, `Holidays`, `CL/FL/SL List`, `Rota Rules`) — draft schedules stay hidden until published.
  - **Sandeep (Primary Admin):** Manages team members, generating/publishing rotas, approving or rejecting incoming **Request Edit Access** submissions, revoking access, and resetting Editor passwords.
  - **Approved Editors:** Can edit/publish rotas once approved by Sandeep and change their own login password.
  - **Audit Log:** Records who **First Published**, who **Last Published**, and every post-publish edit (`Manual Edit`, `Force Unpublish (Emergency)`, approvals) in `History & Audit`.
- **Cross-Device Sync & Exports:** Live shared state via Cloudflare Workers + D1 (`worker/`), offline `localStorage` fallback cache, multi-sheet `.xlsx` export, `.csv` export, and `.json` backup/restore.

## Local Development

```bash
npm install
npm run dev
```

### Production Build, Type-Check & Worker Tests

```bash
npx tsc --noEmit
npm run build
npm --prefix worker run typecheck
npm --prefix worker run test
```

## Deployment Architecture

- **Frontend (GitHub Pages):** `https://imdceo1512-lgtm.github.io/Rota-Gen/` via [.github/workflows/deploy.yml](./.github/workflows/deploy.yml) (builds `./dist` on push to `main` with relative `./` asset paths in [vite.config.ts](./vite.config.ts)).
- **Live Sync API (Cloudflare Workers + D1):** Located in `worker/` (`worker/src/index.ts`, `worker/schema.sql`, `worker/cloudflare.config.ts`), enforcing role-based auth (`Bearer` HMAC session tokens), server-side publish-only filtering for unauthenticated viewers, and shared persistence across devices.

> **Security note:** Sign in as **Sandeep** and change the initial default password under **Admin -> Change My Password** right after setup. Approved team members can request edit access directly from the login modal.

See [MASTER_PROMPT.md](./MASTER_PROMPT.md) for the complete scheduling rules, architecture, and reusable master prompt specification.
