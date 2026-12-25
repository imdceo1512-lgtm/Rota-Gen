# DB2 / Oracle DBA Shift Rota Generator

Client-side React + TypeScript + Tailwind CSS shift scheduling dashboard for multi-city DBA teams (`Chennai`, `Pune`, `Bangalore`), with color-coded Excel (`.xlsx`), CSV, and JSON backup exports.

## Features

- **Excel-Style Monthly Grid:** Sticky Member/Location/Role and Fairness summary columns, multi-city holiday dots, distinct weekend vs. weekday colors (`Wknd IM`, `Wknd IA`, `Wknd Gen`), month-end spillover through Sunday, and daily shift coverage checks.
- **Role-Aware Scheduling Engine:**
  - Enforces mandatory `SME` presence on every shift (`IM` & `IA`, weekdays & weekends).
  - Continuous weekly `SLM` (`SME` only), `IML` / `IAL` (`Mid` / `Junior` / `Sub Junior`), and `SLA` (`SME`, or `Mid` when another `SME` is in shift and Alert DBAs remain available).
  - Supports `Lead` and `New Joinee` (`IA`-only weekdays, excluded from workable coverage & weekends) and `Sub Junior` (weekday shifts & Alerts, excluded from weekends & `STANDBY`).
  - Default **3-person** weekends (`IM`, `IA`, `Gen` + `STANDBY`) and **4-person** weekends (`IM`, `IML`, `IA`, `IAL`), staggered next-week `CO`, multi-month weekend spacing, and Extreme No-Go override confirmation modal (never Thursdays or Morning roles).
- **Holidays, Mixed Leave & Pending CO:**
  - Per-city & All-Cities holiday pickers, `CL` / `FL` / `SL` / `CO` / `Redeem Pending CO` / `Mixed (Auto: H -> PCO -> CL)` / `Holiday Off (H)` requests, plus request editing.
  - Auto-compensatory `H` off placement in next week or the same month (avoiding Thursdays & preserving minimum headcounts) tagged with the worked holiday date, or credited to cumulative `Pending CO` across months.
- **Draft, Publish, Manual Edit & Audit:**
  - Read-only Viewer view (`Rota`, `Pending CO`, `Holidays`, `CL/FL/SL List`, `Rota Rules`) vs. PIN-gated Authorized Editors (`Audit Log`, `Team Manager`, `Fairness` flags, `Final Publish`, explicit `Manual Edit`, and PIN + reason-gated `Force Unpublish (Emergency)`).
- **Exports & Backups:** Color-coded multi-sheet `.xlsx` export, `.csv` export, and full `.json` backup/restore.

## Local Development

```bash
npm install
npm run dev
```

### Production Build & Type-Check

```bash
npx tsc --noEmit
npm run build
```

## GitHub Pages Deployment

Live URL: `https://imdceo1512-lgtm.github.io/Rota-Gen/`

- Uses [.github/workflows/deploy.yml](./.github/workflows/deploy.yml) to type-check, build with relative `./` asset paths ([vite.config.ts](./vite.config.ts)), and publish `./dist` on every push to `main`.
- **One-time repo setup:** In GitHub open **Settings -> Pages -> Build and deployment -> Source** and select **GitHub Actions**.

> Default seeded Editor accounts use PIN `2026` (customizable inside **Admin Access Settings**). Data is persisted locally in browser `localStorage` (use **Backup JSON / Import JSON** under **History & Audit** to transfer schedules between devices/browsers).

See [MASTER_PROMPT.md](./MASTER_PROMPT.md) for the complete scheduling rules, architecture, and reusable master prompt specification.
