# Remaining mobile and accessibility testing

## Outcome

The automated local retest passed after fixes to text reflow and accessible labels. The live public schedule remained identical to the saved baseline. These fixes are local and have not been pushed or deployed.

## Checks performed

| Area | Result | Evidence |
| --- | --- | --- |
| Chrome and Edge | Pass | 78 checks passed, with two informational runtime entries. Coverage included sign-in, access approval, input locking, manual edits, publishing, audit, conflict recovery and responsive layouts from 320 to 1920 pixels |
| WebKit, Firefox and Chrome | Pass | 31 focused checks using isolated local data and phone-sized browser contexts |
| Text enlargement | Pass | Viewer, editor and Manage Teams at 200% root text size across all three engines |
| Mobile scrolling | Pass | Manage Teams at 320×640, 390×844, 844×390 and 768×1024, including reaching the create form |
| Keyboard and accessibility | Pass with manual review remaining | Login labels and focus containment, dialog Escape and focus restoration, and Chrome axe scan of Manage Teams with zero reported violations. Axe returned one item for manual review. |
| Exports | Pass in browsers | XLSX and CSV downloads succeeded in all three engines and were parsed locally |
| Live health and privacy | Pass | Public frontend assets and API responded; anonymous state excluded private requests, audit records and drafts |
| Live schedule integrity | Pass | 12 members, December 2026 and January 2027, 780 cells, matching grid digests and public data; zero live writes |
| Build and types | Pass | Production build, TypeScript and Git whitespace checks passed. Vite still warns that the spreadsheet chunk exceeds 500 kB. |

## Fixes made locally

- Allowed month and year controls to wrap at enlarged text sizes and restored visible keyboard focus indicators.
- Kept the day navigation within the viewport when text is enlarged.
- Linked the three new-team default dropdown labels to their controls.
- Restored focus to the Manage Teams button when the browser does not focus the opening button.
- Added 200% text reflow checks to the tracked browser regression suite.

## Google security status

Google's public Safe Browsing report returned **No available data** for the [Rota Gen URL](https://transparencyreport.google.com/safe-browsing/search?url=https%3A%2F%2Fimdceo1512-lgtm.github.io%2FRota-Gen%2F). This does not confirm that the earlier phishing warning was removed. The private Search Console security report and review outcome were not verified during this run. Check Security issues in the verified property for Google's authoritative review status.

## Physical checks still outstanding

The earlier Android checks are recorded in the local E2E_ANDROID_REVIEW.md report. Browser emulation and automated accessibility checks cannot verify physical iPhone or iPad Safari, spoken VoiceOver or TalkBack feedback, operating-system text scaling, or opening a saved export in a native phone app. These still require a physical device and manual review.

## Evidence and scope

- Local focused results and downloads are in the ignored `audit-results/remaining-mobile/` directory.
- Browser and public endpoint results are in `audit-results/browser.json` and `audit-results/live.json`.
- The schedule check used a disposable local database for write and enrollment rehearsals. Production was read only.
- The production schedule and Cloudflare plan were unchanged. No release was performed in this retest.
