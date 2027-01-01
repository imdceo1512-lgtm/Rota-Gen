# Local setup and production deployment

This runbook covers Rota Gen on a developer PC and in production. Local QA uses disposable data. Production uses GitHub Pages for the frontend and Cloudflare Workers, Durable Objects and D1 for the API and stored rotas. There is no separate hosted QA environment.

## Environments

| Component | Local QA | Production |
| --- | --- | --- |
| Frontend | Vite URL printed by the terminal | [Rota Gen on GitHub Pages](https://imdceo1512-lgtm.github.io/Rota-Gen/) |
| API | Local Worker simulator, reached through the Vite proxy | `https://rota-gen-api.imdceo1512.workers.dev` |
| Database | Temporary local D1 database | Cloudflare D1 `rota-gen-db` |
| Deployment | No cloud account required | Worker deployed separately, Pages published by a push to `main` |

Production runs on the Cloudflare Free tier. Check the account plan and usage before a release. Both the Worker and its Durable Object consume request quotas. Do not enable paid products or change the plan without approval.

## Local setup

Install Node 24 and npm, then open PowerShell in the repository root.

```powershell
node --version
npm --version
npm ci
npm ci --prefix worker
npm run dev
```

To open the local server seeded read-only from live data (still backed by an isolated temporary local D1 database so zero writes touch production), run:

```powershell
npm run dev:live
```

When prompted in `npm run dev:live`, enter your live username and hidden password to pull both published months (`2026-12`) and private Drafts + Inputs (`2027-01`) read-only, or press Enter for public-only live data (`--public-only`), or pass `--backup="C:\path\to\backup.json"` using an exported JSON backup file.

Open the local URL printed in the terminal. The terminal prints a temporary password for the test Super Admin, Sandeep. Confirm the roster shows **Test Member 1** and **Local QA** before making changes. The test credentials and sample data are created for each run.

Stop with Ctrl+C. Restarting resets the temporary database and password. Restart after Worker changes. Keep the terminal and credentials private.

To exercise the built frontend against a new disposable database, run

```powershell
npm run build
npm run preview
```

The default production API URL is embedded in a normal build. Use the QA preview command above for local testing. Do not point a test browser at the live API or use real credentials for QA.

## Local verification

Run the checks from the repository root. The Pages workflow runs the same release checks, including the Chrome journey. Browser checks require a compatible installed browser.

```powershell
npx tsc --noEmit
npm run build
npm --prefix worker run typecheck
npm --prefix worker test
node tests/audit-worst-case-worker.mjs
node tests/audit-weekend-boundaries.mjs
node tests/audit-new-features.mjs
node tests/audit-worst-case.mjs
node tests/audit-morning-priority.mjs
node tests/audit-schedule-properties.mjs
node tests/audit-engine.mjs
node tests/audit-rules.mjs
node tests/audit-exports.mjs
node tests/audit-storage.mjs
node tests/audit-worker.mjs
node tests/audit-lifecycle.mjs
node tests/audit-recovery.mjs
node tests/audit-browser.mjs
```

For scheduling changes, inspect the generated month and its overlapping weeks in both directions. Check that weekend staff have no weekday Morning assignments, have at most two weekday working assignments in the same week, and are preferably assigned zero. Check existing published months and manual edit validation. Use the synthetic local data for edit and publish journeys.

Some live checks are optional and read public data. `node tests/audit-live.mjs` checks the deployed site. `node tests/audit-schedule.mjs` requires the private baseline at `audit-results/staging/baseline-integrity.json` and compares publicly visible published months. It can fail when the public API omits a month present in the baseline. Investigate that difference with authorized read-only D1 access. Do not overwrite the baseline to make the check pass. A public check cannot verify private drafts or every team.

## Production access and configuration

The Worker configuration is in `worker/cloudflare.config.ts`. Confirm the Cloudflare account, Worker name `rota-gen-api`, D1 binding `DB` and database ID against the intended production resources. The configured Durable Object is `RotaService`. The Worker handles authorization and writes schedules to D1. Browser storage is a cache.

The allowed frontend origin is `https://imdceo1512-lgtm.github.io`. An origin has no repository path. If the frontend domain changes, review the Worker CORS configuration and frontend API URL together.

From the repository root, authenticate using the installed CLI if needed.

```powershell
Set-Location worker
.\node_modules\.bin\cf.cmd auth login
.\node_modules\.bin\cf.cmd auth whoami
Set-Location ..
```

In the Cloudflare dashboard, inspect the Worker’s **Settings → Variables and Secrets**. Store `SESSION_SECRET` and `INITIAL_ADMIN_PASSWORD` as secrets. Use independent private values. Never put them in Git, a frontend environment variable, a screenshot or chat. Preserve the existing session secret during normal releases. Rotating it invalidates sessions.

A new database uses the initial administrator credential. A legacy database may require a temporary enrollment credential and a new private password at sign-in. Follow the application’s enrollment prompt. Existing upgraded accounts retain their passwords across deployments. The application currently accepts passwords of at least eight characters. Prefer a longer unique password and give each editor a separate account for audit attribution.

For an existing production database, do not reinitialize it, import a test backup, reset accounts or change secrets as part of an ordinary release. If a credential change is needed, handle it as a separate authorized operation.

## Before release

1. Review the working tree and changes. Run `git status --short --branch` and `git diff`. Check staged changes with `git diff --cached`. Keep QA artifacts, exports, secrets and local databases out of Git. Review `.gitignore` and the actual staged file list.
2. Record the currently deployed Worker version and Pages commit. Confirm the Cloudflare account, Free plan, D1 binding and existing secrets.
3. Coordinate a quiet release window with active editors. Record a D1 Time Travel recovery point and, where permitted, securely export the database from the Cloudflare D1 dashboard. Store exports privately because they may contain personal data and credential hashes. Confirm recovery availability before deploying.
4. Capture an authorized read-only baseline for all relevant teams and months. Include roster order, publication status, revision metadata and full schedule payload hashes or a private export for comparison. Public endpoints only expose published data. Keep the baseline outside Git.
5. Run the local checks above. Rehearse any migration against disposable copies. Stop if checks fail, baseline coverage is incomplete, or the Worker points to an unexpected database.

## Release order

Deploy the Worker first. A Git push alone does not deploy the Worker.

From the repository root, after the checks pass and the release is authorized, build the Worker and inspect the dry run.

```powershell
npm --prefix worker run build
Set-Location worker
.\node_modules\.bin\cf.cmd deploy --dry-run
Set-Location ..
```

Verify the target account and bindings in the output. Then deploy the Worker.

```powershell
npm --prefix worker run deploy
```

Check the Worker deployment status and test the API with read-only requests. Compare the live schedule and roster against the baseline before proceeding. If anything differs unexpectedly, stop the release and investigate.

Commit only reviewed files. Use the normal Git workflow for this repository and push the approved commit to `main` when ready. The Pages workflow in `.github/workflows/deploy.yml` runs checks, builds the frontend and publishes it. Watch the GitHub Actions run until the deploy job succeeds. A push to `main` can publish production immediately after the checks.

## After release

1. Open the production site and confirm the expected version and assets load over HTTPS. Check desktop and mobile layouts, navigation, viewer mode and the browser console.
2. Use an authorized account for a sign-in and sign-out smoke test if approved. Check role boundaries and History & Audit. Avoid editing, generating, publishing or restoring live rotas during smoke testing.
3. Compare the same authorized D1 baseline with the live records. Verify the current published grid, adjacent months, roster order and publication status. Account for legitimate concurrent edits through the audit log. Record any unverified private data explicitly.
4. Run the read-only live checks where available. Check Cloudflare logs, errors and usage. Keep a private release record with commit, Worker version, recovery point, results and outstanding manual checks.

## Rollback and recovery

If the frontend fails, revert the release commit through the normal Git process and confirm the Pages workflow publishes the intended version. If the API fails, use Cloudflare’s Worker version history to roll back to the recorded compatible version. Check frontend/API compatibility and repeat read-only validation.

Code rollback does not restore D1 data. If data changed unexpectedly, pause writes and investigate audit history and the baseline. D1 Time Travel restore can overwrite legitimate newer edits. Obtain explicit approval and a recovery plan before restoring. Preserve the current state where possible and validate schedules after recovery.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Local startup fails | Verify Node 24, install both lockfiles and check whether the local port is already in use. |
| Local data disappears | The QA database resets when the process stops. Export synthetic data locally if needed. |
| Cloud save fails | Check the API response, sign-in state and revision conflict message. Download the recovery copy before reloading a conflicting save. |
| Pages shows an old build | Check the latest Actions run, deployment commit and browser cache. |
| API or CORS errors | Check Worker deployment, the D1 binding, allowed origin and the frontend API URL. |
| Browser security warning | Do not bypass it or enter credentials. Check Google Search Console Security issues and request review only after correcting the reported issue. |
