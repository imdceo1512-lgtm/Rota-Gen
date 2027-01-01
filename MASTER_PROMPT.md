# Master Prompt — DB2 / Oracle DBA Shift Rota Generator

Use this specification prompt to understand, maintain, extend, or rebuild the **DB2 / Oracle DBA Shift Rota Generator** with full parity to the verified working application.

---

## Prompt Specification

Build a complete, interactive, multi-device web application for a **DB2 / Oracle DBA Shift Rota Generator** using **React 18 + TypeScript + Vite + Tailwind CSS v4 + `lucide-react` + `xlsx-js-style`**, backed by **Cloudflare Workers + D1** (`worker/`) for cross-device persistence with `localStorage` offline caching, styled Excel `.xlsx`, `.csv`, and `.json` backup/restore support.

---

### 1. Visual Design, Grid Layout & Color Coding

- **Clean modern admin dashboard** centered around an Excel-style monthly shift tracker grid:
  - **Sticky Left Columns:** `Member`, `Location`, `Role`.
  - **Date Columns:** Header row 1 = Day of week (`Mon`, `Tue`, etc.) + colored city holiday dots (`Chennai` orange, `Pune` indigo, `Bangalore` cyan); Header row 2 = short date (`1-Dec`, `2-Dec`, etc.).
  - **Month-End Spillover Columns:** If the selected month ends mid-week (not Sunday), automatically extend the grid through the coming **Sunday** (`getExtendedMonthDays`), visually marking overflow dates in italic blue (`1-Jan*`). Overflow days provide weekend/Mon–Fri continuity, exclude prior-month stats/carry-over (no double counting), and override cleanly when the next month is generated.
  - **Sticky Right Summary Columns (Editor View):** `Total Shifts`, `Wknd Shifts`, `Hol Shifts`, `Pending CO`, `SLM / SLA`, `IML / IAL`. *(Viewer mode shows only `Pending CO` — no audit metrics or warnings.)*
- **Shift Codes & Colors (Web Grid + Excel Export via `getShiftStyle(code, isWeekend)`):**
  - `IM` (India Morning) — Weekday Sky (`#E0F2FE`) / **Weekend Cyan (`#67E8F9`, `Wknd IM`)**
  - `IA` (India Afternoon) — Weekday Slate (`#E2E8F0`) / **Weekend Warm Stone (`#D6D3D1`, `Wknd IA`)**
  - `SLM` (Shift Lead Morning) — Dark Emerald Green (`#065F46`, white bold text)
  - `SLA` (Shift Lead Afternoon) — Amber Gold (`#FCD34D`, dark bold text)
  - `IML` (Morning Alerts) — Teal (`#CCFBF1`)
  - `IAL` (Afternoon Alerts) — Soft Amber (`#FEF3C7`)
  - `Gen` (General Shift) — Weekday Soft Indigo (`#EEF2FF`) / **Weekend Violet (`#DDD6FE`, `Wknd Gen`)**
  - `Weekend` (Weekday Mon–Fri marker for active weekend DBAs) — Soft Blue-Slate (`#BFDBFE`)
  - `CO` (Comp Off) — Rose (`#FFE4E6`, bold red-rose text; dot `CO•` when redeeming Pending CO)
  - `CL` (Casual Leave) — Dark Red (`#991B1B`, white text)
  - `FL` (Flexi Leave) — Fuchsia (`#FAE8FF`)
  - `SL` (Sick Leave) — Orange (`#FED7AA`)
  - `H` (Holiday / Compensatory Holiday Off) — Purple (`#7C3AED`, white bold text). When granted in lieu of another worked holiday (e.g., `20-Jan` marked `H` for `12-Jan` or `15-Jan`), display `H` with the small worked-holiday reference date underneath in the web grid and `H\n(date)` with taller Excel row height (`!rows` `hpt: 26`) in exports.
  - `STANDBY` (Weekend Backup) — Red outline border + bold red text (`#FEF2F2` / `#DC2626`)
  - Blank Sat/Sun cells for non-weekend workers (`bg-blue-50/90` web tint).
- **Bottom Coverage Check Rows (Editor View):**
  - `IM Count (excl. Lead/NJ)`, `IA Count (excl. Lead/NJ)`, `Gen / Status` with red alert highlights (`!`) if mandatory roles (`SLM`, `IML`, `SLA`, `IAL`), SMEs, or minimum headcounts fail, or if a Weekend DBA has an off/leave/holiday on their weekday `Weekend` run.

---

### 2. Default Seed Roster & Editable Team Manager

Pre-load these 12 members in **exact default order**, editable anytime via **Team Manager** (Add, inline Edit with `Enter`/`Escape`, Delete, Restore Default 12):

1. `Vinay` — `Bangalore` — `SME`
2. `Kiran` — `Bangalore` — `SME`
3. `Hari` — `Chennai` — `Lead`
4. `Alisha` — `Pune` — `SME`
5. `Sudhakar` — `Bangalore` — `SME`
6. `Niveththa` — `Chennai` — `SME`
7. `Sandeep` — `Chennai` — `SME`
8. `Sriram` — `Chennai` — `Junior`
9. `Lavanth` — `Chennai` — `Junior`
10. `Surekha` — `Bangalore` — `Junior`
11. `Vaibhav` — `Pune` — `Mid`
12. `Dnyandip` — `Pune` — `Junior`

Supported Locations: `Chennai`, `Pune`, `Bangalore`.
Supported Roles: `Lead`, `SME`, `Mid`, `Junior`, `Sub Junior` (0 seeded), `New Joinee` (0 seeded).

---

### 3. Access Control, Lifecycle & Editing Model

- **Editor vs. Viewer Modes:**
  - App opens in **Read-Only Viewer Mode** on the current calendar month: displays monthly selector (`Prev`/`Next` + dropdowns), **published rotas only** (draft months are masked/hidden until published), `Rota Rules` toggle, shift legend, grid/day-card view without audit columns, and 3 read-only cards (`Pending CO List`, `Holidays`, `CL / FL / SL List`).
  - **Sandeep-Only Admin & Access Approval (`AccessModal`):** **Sandeep** is the sole seeded Primary Admin with full access (Team Manager, Coverage Check, Fairness flags, Audit Log, History/Backup, Manual Edit, Final Publish, Emergency Unpublish, Grant/Revoke Edit Access, Approve/Reject incoming **Request Edit Access** requests, Reset Editor passwords). Approved Editors can edit/publish rotas and change only their own password.
- **Draft -> Final Publish -> Emergency Unpublish:**
  - **Draft:** Editors can configure inputs and run **`Generate Rota`** / **`Re-Generate Draft`** / **`Reset Draft`**.
  - **`Final Publish`:** Locks all inputs, morning headcount, reset, and regeneration, and logs to the Audit Log.
  - **`Manual Edit`:** Explicit toggle available on **both Draft and Published** rotas (for ad-hoc cell fixes like `SL`, `FL`, `CL`, `CO`, `H (date)`). Includes a sticky active-edit banner above the grid (`Save Changes` / `Cancel`), click-hint when locked, popover distinction between `CO` vs `CO (Redeem PCO)`, quick `"Give H for holiday"` chips + custom date + `Redeem PCO` checkbox, and `beforeunload` protection against discarding unsaved edits.
  - **`Force Unpublish (Emergency)`:** On Published rotas, Authorized Editors can revert `Published` back to `Draft` via `EmergencyUnpublishModal`, requiring a non-empty **Emergency Reason** + **Password / PIN** re-verification, unlocking full inputs and regeneration while logging the reason and prior publish metadata permanently in the Audit Log.

---

### 4. Pre-Generation Control Panel

1. **Month & Year Selector** with quick `Previous` / `Next` buttons.
2. **Morning Shift Size Toggle:** Default **`2 (SLM+IML)`**; Editor can toggle to **`3 (+IM)`**.
3. **Location-Wise Holidays:** Quick **`All Cities`** date picker + individual **`Chennai`**, **`Pune`**, **`Bangalore`** holiday tag pickers.
4. **Leave & Comp-Off Requests (`CL`, `FL`, `SL`, `CO`, `Redeem Pending CO`, `Mixed (Auto)`, `Holiday Off (H)`):**
   - Date range (`From` / `To`), live Pending CO balance preview (subtracting queued unapplied redemptions), optional `For Holiday Date` picker when `Holiday Off (H)` is chosen, and inline Edit/Remove request buttons (supporting non-contiguous multi-date edits).
5. **Per-Week Weekend Configuration:**
   - Default **`3 (IM/IA/Gen)` + `STANDBY` ON**.
   - Option for **`4 (IM/IML/IA/IAL)` + `STANDBY` OFF** (with explicit checkbox to toggle `STANDBY` independently and `Reset All to 3`).

---

### 5. Core Scheduling Rules & Hard Constraints

1. **Role Hierarchy & Eligibility:**
   - **`Lead`:** Fixed automatically to `IA` on non-holiday weekdays (`H` on city holidays); excluded from automatic special roles, holiday credits, and weekends (Sat/Sun blank). On a case-by-case basis, manual edits can assign `Lead` to any shift role (`SLM`, `IML`, `IM`, `SLA`, `IAL`, `Gen`, `STANDBY`, or weekend `IA`); `computeDayCoverage` counts that cover toward role/headcount/SME checks and `computeFlagSummary` logs `Lead (<name>) was assigned to <role>` rather than missing-role errors.
   - **`New Joinee`:** Onboarding/shadowing only — fixed weekday `IA` (`H` on city holidays), never assigned `SLM`, `SLA`, `IML`, `IAL`, `STANDBY`, or weekends, excluded from workable coverage & holiday credits.
   - **`SME`:** **Mandatory >= 1 SME on every shift** (`IM` & `IA`, weekdays & weekends). `SLM` is strictly **`SME` only**.
   - **`Mid`:** Regular shifts, Alerts (`IML`/`IAL`), and weekends. Eligible for **`SLA` when** no non-weekend `SME` is free, another `SME` is in `IA` with sufficient Alert DBAs free (`>= 2`), or today's only free Afternoon `SME` leaves after `1` day ahead of an upcoming weekly `SME` gap while a continuous `Mid` (`>= 3` consecutive days) can anchor `SLA` across the week (never `SLM`).
   - **`Junior`:** Regular shifts, Alerts (`IML`/`IAL`), and weekends (`IM`, `IA`, `Gen`, `IML`, `IAL`).
   - **`Sub Junior`:** Eligible for weekday `IM`, `IA`, `IML`, `IAL` (never `SLM`/`SLA`), **never weekends or `STANDBY`** (Sat/Sun blank).

2. **Weekday Shifts, Coverage & Continuity:**
   - **Morning (`IM`):** Mandatory `SLM` + `IML` (`morningHeadcount` = `2` default, configurable `2–6`).
   - **Afternoon (`IA`):** Mandatory `SLA` + `IAL` (when target `>= 2`) + optional plain `IA` (least preference) targeting configured headcount (`afternoonHeadcount` = `4` default, configurable `1–8` excl. Lead & NJ). Under heavy leaves/holidays where non-weekend availability cannot fill plain `IA`, headcount may bargain down to **`0` plain `IA`** (`SLA+IAL` only) with explicit flags in Coverage Check, Flag Summary, and Scheduling Notices — never pulling Weekend DBAs into plain `IA`.
   - **Weekly Continuity:** Prioritize **consecutive uninterrupted days** starting today (`3+` > `2` > `1`, ignoring scattered days after mid-week leave/CO gaps), preserve each DBA's same-week shift side (Morning vs Afternoon) when reassigning holders or balancing shifts, and rotate fairly by cumulative counts.

3. **Weekend Rotation, Weekday Marker, Spacing & Recovery `CO`:**
   - **Modes:** `3` (`IM`, `IA`, `Gen` + `STANDBY`) vs `4` (`IM`, `IML`, `IA`, `IAL`).
   - **Weekend Eligibility, Standby & Spacing:** Target `1 every 2–3 weekends` for active weekend duty and **no continuous weekends**. Active weekend duty prefers DBAs free all 5 weekdays (`CL`/`CO`/holiday off triggers confirmation approval via `ExtremeOverrideModal`, prioritizing a following Monday holiday paired with Mon–Tue `CO` when staffing is tight). **Weekend `STANDBY`** does **not** require weekday availability (weekday leave, holiday, or morning shifts allowed), **prefers DBAs who worked Afternoon (`IA`, `SLA`, or `IAL`) on Thursday + Friday** (both days preferred, then one of those days), avoids consecutive `STANDBY` weekends and active weekend duty, and respects Sat/Sun leave.
   - **Weekday `Weekend` Marker:** Active weekend DBAs have Mon–Fri of that week marked `Weekend` (counted in `Total Shifts`; earns holiday credit if on a weekday city holiday without an off), do **not** get default `H`, and cannot hold weekday special roles. Any off/leave on their Mon–Fri is flagged.
   - **Staggered Next-Week `CO`:** Assign 2 consecutive `CO` days (`Mon–Tue`, `Tue–Wed`, `Wed–Thu`, or `Thu–Fri`) in the following week (crossing month boundaries via `carryOver`), or defer unplaced recovery days to `Pending CO` if the following week is packed with leaves.
   - **Extreme No-Go Override Approval (`ExtremeOverrideModal`):** Under severe staffing gaps where no non-weekend candidate exists, Weekend DBAs may be proposed **only** for missing mandatory Afternoon roles (`SLA` prioritizing `SME > Mid`; `IAL` prioritizing `Mid / Junior > SME` fallback; never plain `IA`), **strictly blocked on Thursdays** and **never Morning weekday roles (`SLM`, `IML`, `IM`)**, with a hard cap of `2` weekday duties per week including shared month boundaries.
   - **Live Cross-Month Shared Boundary Sync (`boundarySync` & `weekendWeekRules`):** Editing shared month-end overflow dates (e.g., `Jan 1–3`) atomically synchronizes changes across adjacent generated months in D1 and previews newer adjacent edits live on Drafts with a one-click sync banner. Pre-existing conflicts inherited unchanged from an adjacent month's boundary week remain visible in notices without blocking Draft regeneration, while newly introduced conflicts remain strictly blocked.

4. **Holidays, Auto Compensatory `H` & `Mixed (Auto)` Leave:**
   - **City Holiday Priority:** Cover shifts from non-holiday cities first; excess holiday-city staff receive `H` **only after** all mandatory roles and shift headcounts are satisfied. Any leave requested on a city holiday defaults to `H`.
   - **Auto Compensatory `H` Tagging (Step 4):** Whenever a workable DBA works a city holiday (active shift, weekday `Weekend` marker without off, or weekend holiday), automatically attempt to place a compensatory `H` off on a later in-month weekday:
     - Priority: (1) clubbed adjacent to a subsequent weekend recovery `CO`, (2) next calendar week, (3) later in the same month.
     - Strictly skips **Thursdays**, never overwrites `Weekend` / `SLM` / `SLA` / `IML` / `IAL` / leaves / holidays, and only downgrades plain `IM` / `IA` when removing the member preserves `IM >= morningHeadcount`, `IA >= 4`, and `>= 1 SME`.
     - Tags `holidayRefCells` with the worked holiday ISO and sets `redeemedCOCells = true` (`Pending CO` nets cleanly); leaves unplaceable credits as `+1 Pending CO`.
   - **`Mixed (Auto)` & Comp-Off Validation:** Auto-splits requested leave dates as **`H` (city holidays) -> `Pending CO` -> `CL`**, prioritizes assigning the immediately preceding weekend (`hasMixedLeaveRightAfter`) so recovery `CO` offsets `Mixed (Auto)` dates, and re-applies any released Pending CO onto remaining `CL` days. Assigning `CO` without an earned preceding weekend comp-off (up to 2 days per worked weekend) or available `Pending CO` warns in PCO boxes, Fairness Summary, Flag Summary, and cell pickers (`findUnbackedCOCells` / `getMemberCOStatusForDate`), requires an audited reason on manual save, and is blocked by both `Generate` and `Publish` (frontend + `worker/` API).

---

### 6. Fairness Summary, Multi-Month Carry-Over & Exports

- **Cumulative Carry-Over (`computeCarryOver`):** Computes prior-month balances across strictly earlier generated months using strict calendar days (`!d.isOverflow`) and frozen `rosterSnapshot` (protecting history from later city/role changes), carrying forward `Pending CO`, `weekendBlocks`, `holidayShifts`, `slmSla`, `imlIal`, `standbyDays`, `imShifts`, `iaShifts`, `totalShifts`, `lastWeekendSatIso`, `lastStandbySatIso`, Week-1 boundary `CO` recovery, and overflow `Weekend` preference.
- **Fairness Alerts (`computeFairnessAlerts`):** Auto-flags spreads in `Total Shifts`, SME & Mid/Junior `Weekends`, `SLM / SLA`, zero-`SLA` eligible `Mid`, `IML / IAL`, Morning `IM Balance`, `Standby`, and `Holidays`.
- **Exports:** Color-coded multi-sheet `.xlsx` export (`Monthly Rota`, `Fairness Summary`, `Holidays` sheets with multi-line `H\n(date)` formatting & auto row heights), `.csv` export, and full `.json` backup/import.

---

## Repository File Map

- `src/types.ts` — Core domain types (`TeamMember`, `ShiftCode`, `LeaveRequest`, `WeekendConfig`, `MonthRecord`, `MemberStats`, `DayCoverage`, `MemberCarryOver`, `AccessConfig`, `FairnessAlert`, etc.)
- `src/constants.ts` — Ordered `SEED_ROSTER`, `ROLES`, `LOCATIONS`, `SHIFT_STYLES`, `WEEKEND_SHIFT_STYLE_OVERRIDES`, `getShiftStyle`
- `src/engine/scheduler.ts` — Deterministic constraint scheduler (`generateRota`)
- `src/engine/boundarySync.ts` — Bidirectional shared boundary diff & synchronization across adjacent months (`sharedBoundaryDates`, `changedBoundaryDates`, `applyBoundaryCells`)
- `src/engine/monthSave.ts` — Atomic multi-month save planner and shared-boundary review helpers (`planMonthSave`, `reviewMonthSave`)
- `src/engine/weekendWeekRules.ts` — Protected weekend weekday limits, inherited boundary conflict preservation (`isPreservedBoundaryWeekConflict`, `changedWeekendViolations`)
- `src/engine/morningRoleRules.ts` — Mandatory weekday Morning role (`SLM`/`IML`) validation
- `src/engine/stats.ts` — `computeMemberStats`, `computeDayCoverage`, `computeFairnessAlerts`, `computeFlagSummary`
- `src/engine/carryOver.ts` — Multi-month carry-over & spillover continuity (`computeCarryOver`)
- `src/utils/dateUtils.ts` — Date ISO helpers, `getExtendedMonthDays`, `buildWeekendsForMonth`, `formatShortDate`
- `src/utils/storage.ts` — Versioned `localStorage` cache persistence helpers
- `src/utils/cloudApi.ts` — Frontend API client for live Cloudflare Workers + D1 synchronization & session tokens with bounded connect/body timeouts
- `src/utils/rotaCellSelection.ts` — Row-scoped grid copy & bulk-edit helpers (`editRotaCells`, `isEditableGridDay`)
- `src/utils/exportUtils.ts` — Styled Excel (`.xlsx`), `.csv`, and `.json` backup export/import
- `src/components/ControlPanel.tsx` — Pre-generation inputs (auto-hidden on Published months and collapsible on mobile), draft/publish/edit/emergency-unlock toolbar, and export triggers
- `src/components/RotaGridTable.tsx` — Memoized row rendering (`MemberDates`), sticky Excel-style rota grid (responsive sticky left `Member` on mobile), coverage footer, and click-to-edit shift/H popover
- `src/components/DayCardView.tsx` — Mobile/tablet-friendly Day-by-Day Card View toggle grouping shifts cleanly per day with tap-to-edit support
- `src/components/ViewerDashboard.tsx` — Read-only team dashboard (`Published`/`Draft` status, Grid/Day Cards toggle, Pending CO, Holidays, Leave list, Rules toggle)
- `src/components/FairnessSummaryTable.tsx` — Sortable fairness metrics (`This Month` vs `Cumulative (with Prev Month)` tabs) and fairness alert flags banner
- `src/components/HistoryView.tsx` — Saved monthly rotas, carry-over preview table, JSON backup/import, and Audit Log
- `src/components/RotaRulesPanel.tsx` — Interactive in-app reference of active rules and constraints
- `src/components/ShiftLegend.tsx` — Color-coded legend including `Wknd IM`, `Wknd IA`, `Wknd Gen`
- `src/components/TeamManagerModal.tsx` — Add/edit/delete/restore roster modal
- `src/components/AccessModal.tsx` — Sign-in, Edit Access Request workflow, Sandeep Admin approvals, and password management modal
- `src/components/ExtremeOverrideModal.tsx` — Approval modal for Weekend weekday-off exceptions & Afternoon-only fallback proposals
- `src/components/EmergencyUnpublishModal.tsx` — Password / PIN + reason-gated emergency unlock modal for Published months
- `src/App.tsx` — Application state orchestration, cloud sync, edit buffers, audit logging, and modal wiring
- `worker/src/index.ts`, `worker/src/weekendValidation.ts`, `worker/schema.sql`, `worker/cloudflare.config.ts` — Multi-team Cloudflare Workers + D1 live API backend with HMAC session auth, publish-only viewer filtering, atomic shared-boundary month synchronization, version retention snapshots, access requests, and shared state storage
- `vite.config.ts` — Vite + Tailwind v4 config (`base: './'` on production builds for subpath/GitHub Pages hosting)
- `.github/workflows/deploy.yml` — Automated GitHub Actions build & GitHub Pages deployment on push to `main`
