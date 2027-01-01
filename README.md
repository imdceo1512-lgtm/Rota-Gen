# DB2 / Oracle DBA Shift Rota Generator

Real-time React + TypeScript + Tailwind CSS shift scheduling dashboard for multi-city DBA teams (`Chennai`, `Pune`, `Bangalore`), backed by **Cloudflare Workers + D1** for instant cross-device sync, with color-coded Excel (`.xlsx`), CSV, and JSON backup exports.

## Features

- **Excel-Style Monthly Grid & Mobile Cards:** Sticky Member/Location/Role and Fairness summary columns, multi-city holiday dots, distinct weekend vs. weekday colors (`Wknd IM`, `Wknd IA`, `Wknd Gen`), month-end spillover through Sunday, daily shift coverage checks, and a responsive Day-by-Day Card View highlighting today&apos;s date automatically.
- **Role-Aware Scheduling Engine:**
  - Enforces mandatory `SME` presence on every shift (`IM` & `IA`, weekdays & weekends).
  - Continuous weekly `SLM` (`SME` only), `IML` / `IAL` (`Mid` / `Junior` / `Sub Junior` prioritizing consecutive unbroken days and same-week shift consistency), and `SLA` (`SME`, or `Mid` when no non-weekend `SME` is free, under `SME` guidance, or anchoring a week ahead of a mid-week `SME` gap). Plain `IA` is non-mandatory (least preference) and bargains down to `0` under heavy leaves without pulling Weekend DBAs into plain `IA`; weekend `IAL` exceptions prefer `Mid`/`Junior` before `SME`.
  - Bidirectional shared month-boundary sync (`worker/` + UI preview/pull) keeps split-week boundary dates (`Mon–Sun`) aligned across adjacent months while preserving inherited boundary notices across Draft regeneration.
  - Supports `Lead` (automatic weekday `IA` only; manual case-by-case assignments to shift roles are counted cleanly and logged as Lead overrides rather than missing-role errors), `New Joinee` (`IA`-only weekdays, excluded from workable coverage & weekends), and `Sub Junior` (weekday shifts & Alerts, excluded from weekends & `STANDBY`).
  - Default **3-person** weekends (`IM`, `IA`, `Gen` + `STANDBY` preferring Thu/Fri Afternoon DBAs while allowing weekday leave/morning shifts) and **4-person** weekends (`IM`, `IML`, `IA`, `IAL`), staggered next-week `CO`, multi-month weekend spacing, and Extreme No-Go override confirmation modal (never Thursdays or Morning roles).
- **Holidays, Mixed Leave & Pending CO:**
  - Per-city & All-Cities holiday pickers, `CL` / `FL` / `SL` / `CO` / `Redeem Pending CO` / `Mixed (Auto: H -> PCO -> CL)` / `Holiday Off (H)` requests, plus request editing.
  - Auto-compensatory `H` off placement in next week or the same month (avoiding Thursdays & preserving minimum headcounts) tagged with the worked holiday date, or credited to cumulative `Pending CO` across months. Unbacked `CO` assignments (lacking an earned weekend comp-off or available `Pending CO`) trigger Flag Summary & cell picker warnings and are blocked when generating or publishing a rota.
- **Publish-Only Viewer Mode, Admin Approvals & Post-Publish Audit Log:**
  - **Team View (Read-Only):** Opens on the current calendar month, showing **published rotas only** (`Pending CO`, `Holidays`, `CL/FL/SL List`, `Rota Rules`) — draft schedules stay hidden until published.
  - **Sandeep (Primary Admin):** Manages team members, generating/publishing rotas, approving or rejecting incoming **Request Edit Access** submissions, revoking access, and resetting Editor passwords.
  - **Approved Editors:** Can edit/publish rotas once approved by Sandeep and change their own login password.
  - **Audit Log:** Records who **First Published**, who **Last Published**, and every post-publish edit (`Manual Edit`, `Return to draft`, approvals) in `History & Audit`.
- **Cross-Device Sync & Exports:** Live shared state via Cloudflare Workers + D1 (`worker/`) with bounded request timeouts and responsive manual Sync recovery, offline `localStorage` fallback cache, row-scoped grid edits, multi-sheet `.xlsx` export, `.csv` export, and `.json` backup/restore.

See [Local setup and production deployment](./SETUP_AND_DEPLOYMENT.md) for the full runbook.

## Local development and QA

Use this PC for QA. Production is the GitHub Pages site and its Cloudflare Worker. There is no separate QA branch or hosted test environment.

Install both sets of dependencies once with Node 24, then start the app.

```bash
npm ci
npm ci --prefix worker
npm run dev
```

For an isolated local QA session seeded read-only with live data (without ever touching live D1), run:

```powershell
npm run dev:live
```

Sign in read-only when prompted if you also want private live Drafts & Inputs (such as `2027-01`) pulled into the local temporary database, or press Enter for public-only teams and published months (or pass `--backup="path/to/backup.json"`).

Open the local URL printed in the terminal. The same terminal shows the temporary Super Admin password for Sandeep. Look for **Test Member 1** and **Local QA** before editing. Use only sample data and test credentials.

The command starts the frontend, a local copy of the Worker and a temporary D1 database. Changes last until you stop the process with Ctrl+C. Restarting resets the database and generates a new password. Restart after editing Worker code. For a local check of the built frontend, run `npm run build` followed by `npm run preview`. It starts its own disposable data set.

### Production Build, Type-Check & Worker Tests

```bash
npx tsc --noEmit
npm run build
npm --prefix worker run typecheck
npm --prefix worker run test
```

## Deployment Architecture

**Cloudflare Free.** The entry point in `worker/src/edge.ts` forwards API requests to the Worker’s own SQLite-backed Durable Object, `RotaService`. Its only schedule store is D1. The object runs the existing authorization, scrypt and data-handling code. Measure the public Worker and the object separately against [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [Durable Object limits](https://developers.cloudflare.com/durable-objects/platform/limits/). Each API call uses both request quotas. No paid plan is required.

- **Frontend (GitHub Pages):** `https://imdceo1512-lgtm.github.io/Rota-Gen/` via [.github/workflows/deploy.yml](./.github/workflows/deploy.yml) (builds `./dist` on push to `main` with relative `./` asset paths in [vite.config.ts](./vite.config.ts)).
- **Live Sync API (Cloudflare Workers + D1):** Located in `worker/` (`worker/src/index.ts`, `worker/schema.sql`, `worker/cloudflare.config.ts`), enforcing role-based auth (`Bearer` HMAC session tokens), server-side publish-only filtering for unauthenticated viewers, and shared persistence across devices.

### Administrator setup and upgrade

Configure separate private Worker secrets `SESSION_SECRET` and `INITIAL_ADMIN_PASSWORD` before starting a fresh database. Use an independent random value for the initial password. The minimum is eight characters. Longer values are encouraged. Never put these values in frontend variables. The initial account is Sandeep. After sign-in, set a new password in the access panel. No viewer data is uploaded on a blank installation. Use Team Manager or an administrator JSON restore to initialize the roster.

On an existing legacy database, a private temporary enrollment password rotates the Super Admin credential and invalidates prior sessions. At first sign-in, the user must choose a different private password of at least 8 characters. The temporary credential alone cannot open a session. The new password is preserved across subsequent deployments. Keep the existing session secret. An inactive account cannot sign in or resume an old session. The Super Admin can reactivate it with a new password from access management.

### Edit history

History & Audit shows up to 300 recent team events to authorized editors and administrators. For rota saves the Worker compares the stored and submitted revisions before writing the audit entry in the same D1 batch. A schedule edit records the signed-in account and role, team, time, month, member, date and shift changes. Changes to leave notes are recorded without the text of the note. Roster changes include names, roles, locations and display order. Restores and deletions are recorded as operations. The log cannot distinguish people who share a login. Give each editor a separate account.

Record a D1 recovery point and a read-only baseline before upgrading. Run `node tests/audit-schedule.mjs` with the private aggregate baseline in `audit-results/staging/baseline-integrity.json` to compare the public grids and rehearse migration locally. The test reads the public site without logging personal data. It writes only to a disposable database. Deploy the Worker before Pages and verify the same published grids and roster after both deployments.

### Regression checks

Use Node 24. Install both project lockfiles. Run `node tests/audit-engine.mjs` before the rules, export and browser tests. Run `tests/audit-rules.mjs`, `tests/audit-exports.mjs`, `tests/audit-storage.mjs`, `tests/audit-worker.mjs`, `tests/audit-lifecycle.mjs`, `tests/audit-recovery.mjs` and `tests/audit-browser.mjs` with Node. They use temporary data. The optional `--live-viewer` browser flag and `node tests/audit-live.mjs` check the deployed public site read-only. See the workflow for the complete local test order.

### Where a monthly rota is saved

The GitHub Pages site calls the Cloudflare Worker. The Worker saves one `rota_months` record per `(team_id, month_key)` in the D1 database `rota-gen-db`. The `payload` JSON holds the shift grid, `is_published` controls viewer access and `updated_at` identifies the revision. For example, choose `2027-01` for January 2027. Browser storage is a local cache. A cloud save is confirmed only after the API accepts it. If a save conflicts, download the recovery copy before reloading the latest server version.

To inspect months in **Cloudflare → D1 → rota-gen-db → Console** without retrieving personal shift assignments, run the following read-only query.

```sql
SELECT team_id, month_key, is_published, updated_at
FROM rota_months
ORDER BY team_id, month_key;
```

See [MASTER_PROMPT.md](./MASTER_PROMPT.md) for the complete scheduling rules, architecture, and reusable master prompt specification.
