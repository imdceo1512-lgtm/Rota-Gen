import React from 'react';
import { BookOpen, Calendar, Clock, ShieldCheck, Users } from 'lucide-react';

export const RotaRulesPanel: React.FC = () => {
  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <BookOpen className="h-4 w-4 text-emerald-700" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Team Shift Rota Rules &amp; Constraints
            </h2>
            <p className="text-xs text-slate-500">
              Active scheduling logic enforced automatically during rota generation and coverage checks
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 p-5 lg:grid-cols-2 text-xs text-slate-700">
        {/* 1. Team Roles & Eligibility */}
        <section className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-slate-900 text-sm">
            <Users className="h-4 w-4 text-indigo-600" />
            <span>1. Team Roles &amp; Eligibility</span>
          </div>
          <ul className="list-disc pl-4 space-y-1.5 leading-relaxed">
            <li>
              <strong>Lead:</strong> Fixed automatically to <code>IA</code> on non-holiday weekdays
              for management duties and excluded from automatic weekend/special-role scheduling and
              holiday credits. If manually assigned a shift role (e.g. <code>SLM</code>,{' '}
              <code>IML</code>, <code>IM</code>, <code>SLA</code>, <code>IAL</code>,{' '}
              <code>Gen</code>, <code>STANDBY</code>, or weekend <code>IA</code>) on a case-by-case
              basis, Coverage Check counts that Lead cover and Flag Summary reports a notice showing
              which role the Lead covered instead of flagging it as missing.
            </li>
            <li>
              <strong>New Joinee (NJ):</strong> Onboarding/shadowing only — assigned weekday{' '}
              <code>IA</code> (<code>H</code> on city holidays), never works weekends,{' '}
              <code>STANDBY</code>, Shift Lead, Alerts, or holiday credits, and excluded from
              workable headcount counts (same as Lead).
            </li>
            <li>
              <strong>SME:</strong> At least <strong>1 SME mandatory</strong> on every shift (
              <code>IM</code> and <code>IA</code>, weekdays &amp; weekends). <code>SLM</code>{' '}
              (Morning Shift Lead) requires an SME during generation, and <code>SLA</code>{' '}
              primarily rotates among SMEs. Eligible for Alerts (<code>IML</code> /{' '}
              <code>IAL</code>) <strong>only in rare/no-option cases</strong> when no{' '}
              <code>Mid</code>, <code>Junior</code>, or <code>Sub Junior</code> is free.
            </li>
            <li>
              <strong>Mid:</strong> Rotates regular shifts, Alerts (<code>IML</code> /{' '}
              <code>IAL</code>), and weekends. After filling <code>SLM</code> and <code>IML</code>,
              the scheduler assigns an available Mid to <code>SLA</code> before proposing a Weekend
              DBA when no non-weekend SME is free — or anchors <code>SLA</code> for the full week
              when today&apos;s only free SME leaves after 1 day ahead of an upcoming SME shortage
              (keeping that SME in Afternoon <code>IA</code> on day 1 and preserving &ge; 2 primary
              Alert DBAs). Missing SME coverage still raises a warning.
            </li>
            <li>
              <strong>Junior:</strong> Rotates regular shifts, Alerts (<code>IML</code> /{' '}
              <code>IAL</code>), and weekend duty (<code>IM</code>, <code>IA</code>,{' '}
              <code>Gen</code>, <code>IML</code>, <code>IAL</code>).
            </li>
            <li>
              <strong>Sub Junior:</strong> Never scheduled on weekends or <code>STANDBY</code>{' '}
              (Sat/Sun blank); eligible on weekdays for Alerts (<code>IML</code> /{' '}
              <code>IAL</code>) and regular <code>IM</code> / <code>IA</code> (never{' '}
              <code>SLM</code> / <code>SLA</code>).
            </li>
          </ul>
        </section>

        {/* 2. Weekday Shifts & Mandatory Headcount */}
        <section className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-slate-900 text-sm">
            <Clock className="h-4 w-4 text-sky-700" />
            <span>2. Weekday Shifts &amp; Coverage Minimums</span>
          </div>
          <ul className="list-disc pl-4 space-y-1.5 leading-relaxed">
            <li>
              <strong>Morning (<code>IM</code>):</strong> Mandatory <code>SLM</code> (SME only) +{' '}
              <code>IML</code> (Mid / Junior / Sub Junior, with an SME as a fallback).
              Both roles take priority over afternoon assignments. Morning staffing defaults to{' '}
              <strong>2</strong> and can be set from <code>2–6</code> per team or month.
            </li>
            <li>
              <strong>Afternoon (<code>IA</code>):</strong> Mandatory <code>SLA</code> (SME, or
              conditional Mid) + <code>IAL</code> (Mid / Junior / Sub Junior; rare SME fallback when
              size &ge; 2) + optional plain <code>IA</code> (least preference) to help meet the
              configured ticket-handling target (default <strong>4</strong> workable DBAs excluding
              Lead &amp; New Joinee; configurable <code>1&ndash;8</code> per team or month).
            </li>
            <li>
              <strong>Exception Bargaining:</strong> Other roles (<code>SLM</code>,{' '}
              <code>IML</code>, <code>SLA</code>, <code>IAL</code>) are mandatory; plain{' '}
              <code>IA</code> is not mandatory. We try to maintain the configured count (e.g. 2,
              3, or 4) when non-weekend staff are free, and under heavy leaves/availability gaps
              plain <code>IA</code> bargains down to <strong>0</strong> (<code>SLA + IAL</code> only)
              without pulling Weekend DBAs into plain <code>IA</code>; gaps are flagged in Coverage
              Check and <strong>Flag Summary</strong>.
            </li>
            <li>
              <strong>Weekly Continuity &amp; Shift Totals:</strong> <code>SLM</code>,{' '}
              <code>SLA</code>, <code>IML</code>, and <code>IAL</code> holders prioritize{' '}
              <strong>consecutive uninterrupted days</strong> from today (ahead of scattered
              post-leave availability), preserve each DBA&apos;s shift side (Morning vs Afternoon)
              within the same week whenever possible, and rotate fairly by cumulative counts and
              Morning/Afternoon balance. Active shifts plus weekday <code>Weekend</code> roles
              all count toward <code>Total Shifts</code>.
            </li>
          </ul>
        </section>

        {/* 3. Weekend Rotation & Recovery CO */}
        <section className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-slate-900 text-sm">
            <Calendar className="h-4 w-4 text-emerald-700" />
            <span>3. Weekend Shifts, Standby &amp; Recovery CO</span>
          </div>
          <ul className="list-disc pl-4 space-y-1.5 leading-relaxed">
            <li>
              <strong>Weekend Modes &amp; Colors:</strong> Default <strong>3 people</strong> (
              <code>IM</code>, <code>IA</code>, <code>Gen</code> + <code>STANDBY</code> ON), or
              configurable per team/weekend to <strong>2 people</strong> (<code>IM</code>,{' '}
              <code>IA</code> for small teams) or <strong>4 people</strong> (<code>IM</code>,{' '}
              <code>IML</code>, <code>IA</code>, <code>IAL</code>). Weekend <code>IM</code>,{' '}
              <code>IA</code>, and <code>Gen</code> use distinct weekend colors; non-weekend
              workers (and anyone requesting leave on Sat/Sun) stay blank on Sat/Sun.
            </li>
            <li>
              <strong>Weekday <code>Weekend</code> Status:</strong> Active weekend DBAs normally have
              Mon&ndash;Fri marked <code>Weekend</code> and cannot hold any weekday Morning role. Prefer
              zero weekday shift roles. At most two non-Thursday mandatory afternoon exceptions (
              <code>SLA</code> preferring <code>SME</code> before <code>Mid</code>, or{' '}
              <code>IAL</code> preferring <code>Mid / Junior</code> before <code>SME</code> fallback;
              never plain <code>IA</code>) may be proposed when no non-weekend candidate exists. Any
              off or leave on their Mon&ndash;Fri is flagged.
            </li>
            <li>
              <strong>Active weekend duty.</strong> Aim for one assignment every 2–3 weekends.
              Anyone with weekday leave or a holiday off needs approval for active weekend duty.
              When staffing is tight, the scheduler favors a following Monday city holiday
              paired with Monday–Tuesday <code>CO</code>.
            </li>
            <li>
              <strong>Weekend standby.</strong> Weekday leave, holidays and morning shifts are allowed.
              Prefer a DBA who worked afternoons (<code>IA</code>, <code>SLA</code> or <code>IAL</code>)
              on both Thursday and Friday, then one of those days. Neither day is required.
              Avoid consecutive standby weekends when possible. Weekend leave and active weekend
              duty still exclude a DBA from standby.
            </li>
            <li>
              <strong>Month-End Spillover &amp; Shared Boundary Sync:</strong> Months ending
              mid-week extend through Sunday (<code>Mon–Sun</code> boundary week). Assigned shifts and
              recovery <code>CO</code> from a straddling boundary week (e.g., <code>Dec 28 – Jan 3</code>)
              carry smoothly into the next month without breaking the week mid-way or double-counting
              totals. Edits to shared boundary dates synchronize across adjacent generated months, and
              regeneration preserves pre-existing boundary conflicts from the adjacent month as
              visible notices without blocking Draft generation.
            </li>
            <li>
              <strong>Manual overrides.</strong> Weekend DBAs cannot work weekday mornings in the same
              week, including weeks split across months. This restriction applies even to manual edits.
              Generated exceptions allow at most two afternoon duties and exclude Thursdays.
              For other manual exceptions, review the affected dates and enter an approval reason.
              History &amp; Audit records who approved the change and why.
            </li>
          </ul>
        </section>

        {/* 4. Holidays, Leaves, Fairness & Publishing */}
        <section className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-slate-900 text-sm">
            <ShieldCheck className="h-4 w-4 text-rose-600" />
            <span>4. Holidays, Pending CO, Fairness &amp; Access</span>
          </div>
          <ul className="list-disc pl-4 space-y-1.5 leading-relaxed">
            <li>
              <strong>Holiday Coverage Rule:</strong> Supports per-city (configured per team, e.g.{' '}
              <code>Chennai</code>, <code>Pune</code>, <code>Bangalore</code>) or{' '}
              <strong>All-Cities</strong> holidays.
              Non-holiday cities cover shifts first; holidays (<code>H</code>) are granted to
              unscheduled holiday-city DBAs <strong>only after</strong> all mandatory shift roles
              and headcounts are met. Any leave (<code>CL</code>/<code>FL</code>/<code>SL</code>/
              <code>CO</code>) on a city holiday defaults to <code>H</code>.
            </li>
            <li>
              <strong>Holiday Credits &amp; Auto Alternate H Tagging:</strong> An active shift or a <code>Weekend</code> role on a weekday city holiday without an
              off counts as a worked Holiday shift. When coverage safely permits, the scheduler
              auto-grants a compensatory <code>H</code> off (preferring clubbing near weekend
              recovery <code>CO</code>, then the next week, then elsewhere in the month, avoiding
              Thursdays) tagged with the worked holiday&apos;s date (e.g. <code>20-Jan</code>{' '}
              marked <code>H</code> + <code>12-Jan</code>); otherwise it remains{' '}
              <strong>+1 Pending CO</strong>.
            </li>
            <li>
              <strong>Leave Types &amp; Comp-Off Validation:</strong> Supports <code>CL</code>,{' '}
              <code>FL</code>, <code>SL</code>, <code>CO</code>, <code>Redeem Pending CO</code>, and{' '}
              <code>Mixed (Auto: H &rarr; PCO &rarr; CL)</code> with preceding-weekend &amp;
              explicit-CO pairing. Assigning <code>CO</code> requires an earned preceding weekend
              recovery comp-off (up to 2 days per worked weekend) or available <code>Pending CO</code>
              ; unbacked <code>CO</code> shows negative PCO balances (<code>-1</code>,{' '}
              <code>-2</code>) with warning flags in PCO boxes, Fairness Summary, Flag Summary,
              and cell pickers, requires audited review on manual edit, and is blocked when
              generating or publishing a rota.
            </li>
            <li>
              <strong>Fairness &amp; Multi-Month Carry-Over:</strong> Cumulative Shifts, Weekends,
              Holidays, Pending CO, <code>SLM/SLA</code>, <code>IML/IAL</code>, <code>IM/IA</code>{' '}
              split, and <code>STANDBY</code> carry across months. Imbalances are auto-flagged under{' '}
              <strong>Fairness</strong>.
            </li>
            <li>
              <strong>Draft vs Publish &amp; Access:</strong> Authorized Editors manage Drafts, click{' '}
              <strong>Final Publish</strong> to lock regeneration, and use explicit{' '}
              <strong>Manual Edit</strong> mode for ad-hoc cell changes (without unpublishing). On
              emergencies requiring full input edits or re-generation,{' '}
              <strong>Return to draft</strong> unlocks a Published rota back to Draft
              after Password / PIN verification and a logged reason. Viewers see only the Rota, Pending CO,
              Holidays, Leave list, and these rules.
            </li>
          </ul>
        </section>
      </div>
    </div>
  );
};
