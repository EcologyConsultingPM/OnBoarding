# Weekly timesheet import and Project Tracker balance synchronization

## Product behavior and implementation

Add an administrator-only workflow inside the existing Project Tracker → Timesheet Entries view. The admin selects a weekly CSV/Excel export, maps its headers to work date, staff name, client, project name/number, hours, kilometres, activity category and comments, then reviews a sorted and filterable preview. The preview resolves active projects/staff where possible and clearly flags unresolved, invalid, ambiguous and duplicate rows. The admin can manually resolve row-level matches, and only validated non-duplicate rows are submitted. The server revalidates every row immediately before insert, stores comments in the existing activity-information field, and retains kilometres and import provenance in `custom_data`.

Use the existing authenticated server routes, tracker sources/allocations and project-entry table; avoid new database tables. Imported entries are tagged as administrator-entered, marked completed, grouped into a batch, and trigger allocation-total recalculation plus staff notification. Existing delete flows retain audit-before-delete behavior and allocation refresh; tests will cover the resulting project balance behavior.

Fix the Project Operations mismatch at `PATCH /api/projects/[projectId]`: monthly source-backed budgets continue to use their current transactional RPC; ordinary budget edits update the single approved, non-perioded original tracker source when one exists, while variations/actuals stay separate. A source-backed project with no uniquely editable approved original must not silently claim its tracker baseline changed. After a successful edit, issue the existing project-source-change signal so an open tracker view reloads. Projects without source rows continue to use the legacy project-register fallback.

## Structure

- `components/AdminProjectTracker.js`: launch the importer, show kilometre values in timesheet rows and refresh when Project Operations signals a source update.
- `components/AdminTimesheetImporter.js`: file selection, column mapping, sortable/filterable preview, row-level match fixes and explicit import action; reuse the portal's forest-green/off-white/gold style.
- `app/api/admin/project-tracker-timesheet-import/route.js`: admin authorization, CSV/Excel parsing, active-project/staff resolution, duplicate and budget classification, import revalidation, inserts and allocation refresh.
- `lib/projectTimesheetImport.js`: pure column detection, value/date normalization and duplicate-key helpers shared by UI and tests.
- `app/api/projects/[projectId]/route.js`: synchronize ordinary project-register budget edits to the approved original tracker source; preserve the existing monthly-budget RPC.
- `app/globals.css` and `scripts/check_project_tracker_timesheet_import.mjs`: responsive portal styling and regression coverage.

## Visual direction

Reuse the existing Ecology Consulting project operations style rather than adding decorative assets: forest-green working surfaces, warm neutral content areas, muted sage labels and restrained gold for review/confirmation states. Keep the import flow task-focused, with a clear step sequence, visible row counts and prominent but distinct warning/error states. Keyboard labels and responsive overflow are required for the mapping and preview tables.

## Constraints

- Keep import administrator-only and limit individual files/batches to a reasonable bounded size.
- Never import inactive/deleted projects or silently guess ambiguous project, staff or category matches.
- Preserve current audit, notification, monthly budget, and project/source rules; do not alter the external staff timesheet link.
- Kilometres remain reference data and do not affect charge-out budget calculations.
- Preserve the existing Portal Management daily backup coverage and system-health/error-code surfaces.

## Integrity refinements

Overlapping source/allocation matches must be resolved explicitly in preview rather than selecting the first source. Apply imports through an administrator-only database transaction that serializes duplicate protection, validates current project/source eligibility, writes entries and recalculates totals, and creates staff notification events atomically. Store a unique import fingerprint to prevent concurrent identical imports. Record the existing admin-provenance column in an idempotent tracked migration. Ordinary original-source budget saves likewise use an atomic project/source RPC with concurrency guards; no partial project-master save may be reported as synchronized. Migrations add functions/indexes only and do not seed or alter actual production timesheets for testing.

## Vercel release recovery

Vercel build events for the attempted release confirmed `pnpm install` failed with “This project is configured to use npm.” The repository has an older `pnpm-lock.yaml` alongside the tested `package-lock.json` and pinned npm toolchain. Set explicit `installCommand: "npm ci"` and `buildCommand: "npm run build"` in the checked-in `vercel.json`, preserving the existing cron definitions. This makes production use the same locked dependency workflow as local checks without changing feature code, dependency versions, staff records, budgets, or existing scheduled jobs. Release success must be confirmed against the resulting Git SHA and production alias, not inferred from a local build.

## XLS export refinement and staff charging rules (20 November 2026)

Automatically map Date, Employee, Client, Job#, Client job, Hours, Expenses, Kms, Vehicle, Task and Notes. Treat Job# as project number, Client job as project name, Task as activity category and Notes as activity information; preserve source task, expenses and vehicle alongside kilometres in entry provenance. Expenses and vehicle values are reference data unless an explicit future expense-charging rule is requested.

Apply the configured role-rate table to tracker charging: Gerard Dwyer, Emily Zouch and Simon Vinson are Senior Ecologists; Grace Stephenson, Aaron Dooley and Tony Webster are Project Managers; other staff charge as Ecologists. Match the named existing staff by stable account ID. Read the role rates from project_role_rates (currently Senior $220/h, Ecologist $180/h, Project Manager $150/h), not a guessed or hard-coded charge amount. Snapshot the authoritative role/rate on new entries and preserve it through corrections; existing unsnapshotted entries use the defined role rule on future recalculation without running a production backfill.

Strengthen reconciliation against previously staff-entered and imported tracker rows: retain exact duplicate blocking, and classify same staff/project/date/category rows with changed comments, kilometres or hours as possible overlaps. Show the existing entries alongside the uploaded row and default potential overlaps to skip. Only allow a deliberate separate-work import with a substantive recorded reason and a current matched-entry snapshot; revalidate the snapshot in the atomic transaction. Detect same-key overlaps within the file and show group-hour comparisons for split/combined entries. Provide per-staff/project/week existing, excluded and proposed-new hours so total increases are transparent. Do not silently replace existing records; corrections remain in the existing audited tracker editor. Rate and duplicate guards must agree between preview, commit and subsequent staff/admin recalculation.

### Clarified job-specific rate cards

The user clarified that role charge amounts differ by job. Supersede the global-dollar application described above: company role rates are suggested starting values only. Add an explicitly confirmed per-project Charge-out Rates card in Project Operations with Project Manager, Senior Ecologist and Ecologist rates. Keep the named-staff role rule, but resolve its amount against the matched project's confirmed card. Require a confirmed card before bulk-importing into that project; do not silently use the company defaults. Preserve existing staff time-entry and legacy project allocation/default-rate behavior for projects awaiting confirmation, and preserve trusted historical entry rate snapshots. Rate-card changes apply to new entries, not a production historical backfill. Save cards with admin authorization, audit and stale-update protection. Spreadsheet headers stay unchanged; Job# resolves the job, while role is resolved from the staff account.

### Final integration and rollout guards

Preserve the newer remote main ERP-form/image changes (PR49, abf1bef) when integrating the refinement. Both importer RPC names now use the reviewed transaction; older unreviewed callers fail closed rather than overwrite snapshot-priced actuals. Import transaction lock order follows ordinary staff writes: entry table first, then project/rate-card/source/allocation rows, preventing a parent-versus-entry-table deadlock with stamping or period triggers. Weekly reconciliation is passed explicitly from the top-level preview response to the UI. New rate cards remain empty until the administrator confirms a real job's amounts; the deployment does not create cards, seed time, reprice history, or test against live staff records.

## Import category rules and optional budget assignment (24 November 2026)

For new CSV/Excel imports apply the user-approved Task mappings: External consultation → General Project Management; Travel → Fieldwork & Travel; GIS/Mapping → GIS/Mapping; Review → QA Review; Desktop / Field plan → Desktop Assessment; Internal consultation → Internal Meeting; Quotes and tenders → Other. Match case/spacing/punctuation variants and preserve the original Task and Notes in provenance. Use the configured spelling of a target when available; allow these explicitly approved canonical targets for unassigned imports without silently renaming existing templates or reclassifying historical entries.

Let the administrator explicitly choose No budget assignment in each import-preview row. Carry budgetAssignment=unassigned through revalidation and the atomic RPC, with both budget references null. Do not silently change invalid/stale allocation references into unassigned rows; ordinary allocated imports retain their source/category/service-period rules. Default matching remains conservative and ambiguous allocations still need an explicit allocation or explicit unassigned choice. Confirmed job-specific charge cards, trusted snapshots, duplicate review, atomic auditing/notifications and active-project/staff authorization remain mandatory regardless of assignment.

Unassigned actual time is project-level work, not free or hidden time: include it exactly once in overall actual/remaining project hours, charge-out spend and the existing internal-cost/profit basis; display an explicit unassigned subtotal while leaving individual allocations unchanged. Preserve this accounting through saved-entry correction and deletion, and retain the distinction between current funded actuals and closed-allocation history. Staff see their own time/history but not charge-rate metadata. No live timesheets/rates/budgets are seeded or backfilled, and existing daily backup/system-health paths and external payroll remain unchanged.

Update the shared import helper, admin importer API/UI, reviewed import RPC/entry guards, project totals and affected entry correction/history paths with isolated regression coverage. Preserve the same eleven upload columns and update the file-format guide's category/assignment notes after the implementation is verified.

### Project-number-first matching

Job# is the primary project key. Automatically select only a unique active linked project-number match when a number is supplied. An outdated source name/client is a visible verification warning, not a reason to choose another project. Unknown or duplicate supplied numbers require review; do not silently fall back to a tempting project-name match. Older rows without a number may retain unique-name matching. Explicit administrator resolution remains available with source-identity mismatch warnings, and the original source identifiers remain in provenance. Budget assignment is a separate optional import-preview decision and does not require another XLS/CSV column.

### Clean import-preview table

Remove Comments / source references, Import decision, and Review / compare entries from the main import preview. Preserve Notes/reference data in stored provenance. Keep necessary unmatched-row/overlap evidence, skip or genuine-separate-work actions and exact-duplicate notices in a compact separate review section for flagged items, not as main-table columns. The cleaner table must not bypass duplicate guards, hide unresolved errors or leave invalid rows impossible to skip.

## Reviewed upload and Role Cost Overview

Retain a distinct Upload reviewed timesheets action after file reading/mapping/review. Only that action commits actual time, refreshes available project hours/money and preserves highlighted duplicate safeguards. Add an admin-only Role Cost Overview tab with Senior Ecologist, Ecologist, Project Manager and Mileage rows, actual hours/km, current project charge-out rate, recorded charge-out spend, internal costing rate/spend, profit and margin. Labour internal costing rates are Senior Ecologist AUD81/hour, Ecologist AUD75/hour and Project Manager AUD70/hour. Profit is recorded charge-out spend less internal spend; the overall margin is total profit divided by total recorded charge-out spend, not an average of role percentages. Preserve trusted historical charge-out snapshots and explain any difference from today's project card.

Include allocated and explicit unassigned actual time exactly once, exclude planned activity hours and keep current funded versus closed-allocation history clear. Use the fixed labour internal costing policy consistently across the role report and project internal-cost/profit totals rather than leaving a conflicting 60%-of-charge calculation. Do not run a production financial-history backfill: derive current displays from recorded entries and use the policy on subsequent normal recalculations. Mileage charge-out and internal cost rates per kilometre require the user's values; show unconfigured mileage explicitly rather than guessing or treating missing costs as zero. Keep all role/cost details administrator-only; no change to payroll submissions or staff pay rates.

### Confirmed Mileage costing

The user confirmed Mileage internal cost at AUD0.90/km. Add a separate optional project-card mileage charge-out rate ($/km), requiring an explicit configured value before charging new positive-km imports. Zero is an explicit non-billable rate, not a missing value. New records retain trusted mileage charge/internal-rate snapshots; legacy mileage that was explicitly reference-only remains uncharged and is not retroactively repriced by today's card. Apply the requested fixed internal policy to the role/internal-cost view, clearly distinguishing historical reference kilometres. Labour and mileage charges/costs must add once to project balances; kilometre quantities do not become labour hours. Expenses/vehicle remain references.

## 26 Nov 2026 — approval flow and release

Importer steps are now "1. Import file / 2. Review & adjust / 3. Approve & upload". The single "Approve & upload timesheets" action saves the reviewed entries and refreshes project budget and hours remaining in one transaction. Legacy test harnesses were updated for paginated entry loading, approved-source allocation totals, the all-in charge helper and the optional mileage rate. The full suite and the build pass.

## 3 December 2026 — tracker and import refinements

Return dropdowns to each project's own configured categories rather than pooling categories across projects. Keep the seven approved Task mappings and retain the current mapped value so it is visible. A file-wide Applicable / N/A control sets explicit unassigned classification and hides the budget column in N/A mode; changing it revalidates the review.

The Timesheets table uses a two-line expandable note and a pinned action column in a keyboard-accessible horizontal scroll container. Mini project overview is a portfolio-level admin view of active projects, their current active/paused/QA work and the first two not-commenced activities in work-plan order, and current funded charge-out spend. It shares the existing charge and unassigned accounting rules, excludes closed historic allocations, and says unavailable when inputs cannot be read.

## 3 December 2026 — simplified duplicate check and partial completion

Supersede the earlier overlap-reason flow. Within the same project, matching date, resolved employee, mapped task and rounded hours is a duplicate, regardless of notes, kilometres or budget allocation. Historical task aliases are compared using the same mapping without changing historical rows. A matching tracker entry or later matching file row is excluded, and existing entries are never overwritten.

After checking duplicates, administrators can correct individual entries, exclude other rows, complete a single ready row or select multiple ready rows and choose Review completed. Each selection is independently revalidated and saved atomically; other rows remain in the review. A silent tracker refresh preserves unsaved rows after each commit. Unassigned actuals, job rates, mileage snapshots, notification/audit and budget calculations remain unchanged.

The additive `2026-12-03-timesheet-four-field-duplicates.sql` migration updates the protected transaction before the application deployment; it performs no historical data rewrite. Its entry-table lock serializes duplicate checks against concurrent tracker writes. Local PGlite, API, real-component interaction, Chromium, full-suite and build checks are required before release; verify the live project and deployment rather than assuming connection or deployment success.

# 10 December 2026 — Internal project QA

Add Internal QA within every Project Operations project, an authorised portfolio overview and staff access to assigned work, independent reviews, delegated approvals and fieldwork acknowledgements. Use the later supplied Stage 00–10 hierarchy and all 251 catalogue definitions. Preserve existing portal functions and corporate Quicksand/green/blue/earth styling.

Keep production on EcologyConsultingPM/OnBoarding, Vercel and the existing Supabase project. This workspace is a development preview, not a replacement deployment. Prepare additive project-scoped QA persistence, append-only audit, protected server actions and expected-version transactions. No production schema changes, real sign-offs, client messages or production-branch merge during development.

Stage 00 controls establishment before technical work. Plan technical approval precedes individual methodology acknowledgements and fieldwork release at G1. G2 validates field/specialist data; G3 combines GIS/BAM-C; G4 accepts independent report review; GF controls final issue/certification. Submission/archive remain subsequent events. Server controls require distinct named maker/reviewer/approver, current scoped delegation, current evidence, authorised N/A and resolved blockers. Material revisions reopen affected acceptance and acknowledgements.

Structure: lib/qa/catalogue.json and engine.mjs define requirements/transitions; lib/qa/server.js and app/api/project-qa/ handle authorised bounded persistence; sql/2026-12-10-project-qa.sql adds protected QA state/audit and an atomic RPC; components/ProjectQADashboard.js and its CSS module supply the stage/task/evidence/readiness interface. Existing Project Operations/staff components receive minimal entry points. docs/qa holds the requested branded procedure and specification. A read-only, clearly synthetic design-preview route lets the user inspect the dashboard without impersonating an authenticated user or writing live data.

Use existing portal_events and source-change signalling for updates. Preserve company calendars and daily backup/system-health jobs; new QA records must be covered by backup after activation. External evidence links do not imply synchronisation. Deliver an isolated GitHub branch/PR, local checks, one read-only implementation review, and a development-preview checkpoint. Production activation follows reviewed migration and normal Vercel release.

# 10 December 2026 — Broader staff project overview

Extend the existing Staff Portal Projects entry with a concise, read-only directory of all active, non-deleted projects, including those not allocated to the signed-in staff member. Show current project team, work activities, schedule, per-project QA summary, and whole-project remaining tracker hours and budget. Retain the existing assigned Project Tracker and QA workflows for permitted personal actions. Browsing a project does not establish assignment, delegation or signing authority; no new mutation endpoint is added. Aggregate accepted budget, recorded spend and balances are visible as requested, while individual rates, internal costs, margins, raw colleague timesheets, restricted QA evidence and personnel readiness records stay private.

Reuse corporate Quicksand, natural green/blue/earth palette and responsive cards with compact project list and a summary workspace. The new `components/StaffProjectOverview.js` and scoped stylesheet render summaries and read-only Team / Activities / Schedule / QA views. `/api/staff/project-overview` and `lib/staffProjectOverviewServer.js` validate active internal directory and Portal Management access, read bounded project pages and project detail, and return explicit safe projections. Shared tracker financial helpers preserve administrator/source/actuals rules, including null unavailable values and negative balances. Existing mutation APIs continue their ownership and gate checks. Source-change, focus and visible-page refresh reuse the application's synchronization pattern. A synthetic read-only preview remains separate from authenticated data.

No Word procedure change, production migration, release or replacement hosting is part of this extension. Deliver the source on the existing draft PR and retain the original GitHub/Vercel/Supabase architecture.

# 10 December 2026 — QA setup sequence and portfolio readability

Use Ecology Consulting branding and the existing corporate natural green/sage/charcoal style. Insert QA process setup as step 6 after Schedule and move Review & activate to step 7. Configure the same persistent saved-project QA workspace with individual responsible/review/approval delegates, due dates and authorised N/A. Navigation and readiness are GET-only; QA forms save their own audited actions. The selected administrator Project Tracker embeds Internal QA immediately after Work activities, keyed to the selected project and guarded by actual Portal Management visibility. Staff broad-read access stays read-only; existing server G0/G1/GF and independent signing safeguards remain unchanged.

Repair the Portfolio overview's pale-on-pale contrast and excessive spacing through scoped report styles. Own readable text/background pairs for notices, headings, summaries, filters, tables, empty/error/loading states and controls. Preserve financial formulas, unavailable/zero/negative values, exports, actions and desktop/narrow layouts. Do not claim the proposal's suggested stage-level inheritance, duration analytics, expanded dropdowns or binary uploads are delivered.

The additional attachment requires mandatory establishment consideration of accreditation/code of practice, methodology, scientific licence/BAM-C data conditions, animal ethics/ACEC/ARA, survey approvals, current guidance and specialists. Strengthen existing mandatory 00.07.01 and linked technical controls without changing the 251 task IDs or duplicating persistence. Show a regulatory group and animal-ethics evidence for approved methods/locations, PI/AI/participants, subcontractors, competence/supervision, notification, conditions, changes and reporting. A domain may not apply but consideration itself cannot be N/A. Actual licence/ARA conditions and documents are project-specific evidence, not invented defaults. No Word edit, PDF conversion or authority submission is requested.

Four QA migrations were applied on 10 December 2026: 20261210041931, 20261210041947, 20261210042002, 20261210042016. The owner explicitly deferred failed backup repair. Do not reapply migrations, change live project records, merge or promote production. Preserve GitHub/Vercel/Supabase and save the follow-up on draft PR50 and a managed checkpoint with auto-publish false.

# 10 December 2026 — Deliverable-driven QA and full portal audit

Aaron has now authorised the saved next phase. Extend the existing QA JSON workspace with a separately versioned deliverable QA plan while retaining all 251 saved project controls and their evidence. Generate source-linked shared components once, deliverable-specific components for each saved output instance, and explicit scope-triggered components. Keep the existing project gates conservative; this release does not silently exclude or migrate legacy controls.

Use a deterministic, versioned component library from the supplied master checklist. Snapshot definitions and linked deliverable identities into each generated plan. Pending trigger decisions block submission. Reasoned not-triggered decisions require Senior Ecologist authorisation, and do not waive the existing mandatory regulatory assessment. Stage 1 BOSTA requires a recorded scope confirmation without inventing its expansion.

The named Project Manager submits the generated plan; the independently named Overseeing Senior Ecologist authorises it using a personally accepted, current QA-plan delegation. Components cannot be submitted before this authorisation. Each output retains its own three-person preparation, review and delegated approval against exact current evidence. Scope, trigger, governance or output changes retain snapshots, reopen acceptance and invalidate affected project gates and field readiness. Project G0 and final issue decisions remain separate.

Structure: `lib/qa/deliverable-catalogue.json` stores source mappings; `lib/qa/deliverables.mjs` implements pure generation and transitions; the existing QA engine/server route integrates audited actions and protected persistence. `components/DeliverableQAWorkspace.js` supplies the same workspace inside setup and Project Tracker. A new additive SQL migration extends the existing service-only commit contract and checks current deliverable identities under lock. Prepare it for review; do not apply it without approval. Preserve Supabase data, Vercel hosting, GitHub PR50, the external timesheet link, newer WHS/governance work and the deferred backup repair.

After implementation, audit the actual portal domains through one parallel read-only research workflow. Cover navigation/authentication/visibility, project operations/QA, staff planning/timesheets, learning/resources, WHS/governance/forms, requests/communications/reporting, and admin jobs/backups/logging. Use current authoritative usability, accessibility, plain-language and event-reliability guidance. Correct confirmed low-impact defects with focused regressions. Record severity, source evidence, fixed and outstanding findings, and live verification limits in the requested Markdown audit report. No production merge or promotion is authorised.

The follow-up request adds an on-demand landscape A4 PDF of the selected QA dashboard at any workflow state. Export the current authorised snapshot, including draft/blocked work, with corporate logo, green/sage/blue/earth styling, repeated project/page headers, current versions and clear approval status. Staff exports use the same safe redaction as the staff workspace. Add a direct export action without requiring approval. Also include explicit Home and Back controls across actual portal domains and subdomains; deterministic destinations must work when there is no browser history.

The completed audit corrections use bounded domain ownership and dedicated offline regressions. Current acceptance now rechecks exact delegation and active signatories, the prepared transaction uses locked membership and fresh wall-clock authority, and staff readiness uses allowlisted current/historical projections. The report distinguishes 54 corrected entries, three partial corrections and remaining high-priority work; it is not a claim of production acceptance. Final full suite and build pass, with additional DQA activation and authenticated/concurrent staging checks still separate.

# 11 December 2026 — Connected-platform amendments and dark QA workspace

Aaron explicitly asks to make the amendments after testing and keep the actual QA dashboard dark with readable font/status colours. Reuse corporate Quicksand and the existing forest/blue/earth palette. Use dark forest surfaces, distinct elevated panels, bright neutral text and labelled green/blue/amber/red states. Put project status and next actions before detailed checklists. Preserve retained controls, versions, evidence and server-side personal authority checks.

Amend concrete integration defects demonstrated by the bounded review and isolated real-handler/component tests. Preserve current portals, calendar/timesheet accounting and cross-portal refresh. Proposed scoped applicability, targeted regeneration, held-scope policy and risk-classified routine approvals remain separate; visual simplification creates no new authority.

Use the existing managed app and GitHub draft PR50. Verify current live deployment/schema/backup state read-only rather than relying on earlier release assumptions. No production records, secrets, backup/restore runs, migrations or automatic merge/promotion are changed during this regression pass.

Arrange Admin home in row-major order, three cards per desktop row: Portal guide / Quote Pipeline / Projects & Operations; WHS & Compliance / Internal Registers / Staff Capacity Planner; Service Requests / Portal Management / Regulatory Watch; Species Profiles / Learning & Development / Ecado. Keep smaller layouts in the same source order. Remove Task Briefs from Admin home rather than adding another workspace to Service Requests, following Aaron's latest safe-removal instruction. Preserve saved records, recipient responses, existing resource permissions and legacy deep links; no database deletion is part of navigation removal. Ecado's visible purpose becomes on-request Project Manager briefing, with explicit available/unavailable project, budget, deadline and staff capacity/leave sources.

## 11 December — combined connection repairs and branding

Retain the QA dashboard by actual actor, project and audience during same-user credential rotation. Revalidate permissions and current readiness separately. Previously authorised drafts stay mounted under a hidden, inert mask until access is confirmed; denied access, signout and changed identity remove private content. Setup, direct workbook QA and tracker consume the same server assessment and current-token contract.

The planner's personal take-on-work request uses the shared task-request fields and explicit personal scope. Only known activity facts prefill the form; effort, priority and unconfirmed dates remain choices for the person. Directory-only screens request the independent staff-directory projection, while the onboarding report keeps measured progress.

Confirmed service-request, learning, WHS and other governed saves return safe audit feedback alongside delivery/projection warnings. Confirmed task/activity saves reconcile the returned record and issue one source-change signal even when an independent history, schedule or notification follow-up failed. These narrow feedback changes do not claim atomic legacy audit/delivery durability or reconstruct historical evidence.

Keep the protected-primary project administrator fallback consistent in the prepared atomic RPCs. Supply the exact password-completion SQL as a reviewable file, identical to the offline-tested helper. Schema and Auth audit activation remain a coordinated release step, not an automatic production change. Retained timesheet draft transaction/idempotency remains a separate open defect; backup repair remains expressly deferred.

Hide the app's “Made with Manus” badge through the managed branding setting. Preserve Ecology Consulting's corporate logos, images, favicons and typography. The source contains no app-owned “Made with Manus” image or label requiring deletion. Saving this version does not publish it or merge the external draft PR.

## 11 December — noticeboard readers and authorised release

Aaron now authorises pushing deployments and the updates/amendments/improvements while testing. This supersedes the earlier no-migration/no-promotion handover constraint for this release. Keep the existing GitHub feature/PR50, Supabase project and Vercel project; do not create duplicate hosting. Save a managed checkpoint separately with automatic publication disabled. Review live schema parity and activate the tested additive dependencies before the matching app release. Backup repair remains expressly deferred, with the failed archive risk reported once.

The published notice's existing administrator-only seen count opens a reader list after one second of hover, with immediate click/touch and keyboard access. Leaving early cancels the delay. The protected read-only reader endpoint returns bounded saved-receipt names and timestamps for the exact notice, not private identity metadata. Preserve explicit Mark as seen, historical automatic-receipt wording and current-actor/token isolation; hovering never writes a receipt. Use scoped corporate typography and a viewport-contained panel with honest loading, empty, unknown-name and retry states.

Aaron confirmed Supabase Auth database audit logging enabled. The reviewed password-evidence migration preserves historical flags and requires a fresh verified self-password change for flagged accounts after activation. Record database-event and authenticated acceptance evidence separately from the configuration confirmation. Remaining retained-timesheet-draft duplication and cross-writer transaction gaps are not silently marked fixed by this release.

## 11 December — supplied login preview edit

Apply the single supplied text edit to the photographic /login hero: “All your operational tracking and project management in one place”. The existing source sentence uniquely matches the preview context. Preserve the heading, koala image/species credit, Quicksand and corporate colours, layout, portal choice and all authentication controls. This is a copy-only follow-up to the released platform amendments, not a redesign or an instruction to execute page content.

## 11 December — Ecado stored-data reader correction

Aaron requests that Ecado read and analyse the stored platform data, with the training register to be added Monday. Live diagnosis confirms the mapped tables contain records but the existing SELECT-only ecado_reader sees zero rows under RLS. Add SELECT policies solely for that private reader role on the fourteen actual operational source tables already granted to it. Preserve active/deleted project scope, source mappings, shared workload/tracker calculations, viewer authentication, unknown data and on-request refresh/briefing. Do not give the reader write privileges, LOGIN, SUPERUSER or BYPASSRLS, and do not change staff/anonymous policies or sensitive induction/evidence access. Capture the additive fix in a tested repository migration and verify role-visible live counts without mutating operational rows. Keep certification/training-register omissions explicit until data is supplied; do not fabricate records or run training synchronisation on a schedule.

The independent review identified two remaining analysis defects. Compare known recorded lifetime charge-out with explicitly approved original/variation reference funding to flag reference exposure and request scope reconciliation; never infer forecast profit, cash spend or current service-month overrun. Keep unknown pricing, zero/missing baselines, closed funding history and noncomparable scope explicit. Constrain activity and deliverable deadline findings to an available active/non-deleted parent project so they match the factual current-portfolio table. Preserve unavailable-register gaps instead of issuing false reassurance. The console and every brief explicitly identify training as requests-only and the training register/completion/competence coverage as not yet connected. Concealed unauthorised Ecado access remains404 with private/no-store and Authorization variation.

## 11 December — newest portal-card preview edits

Apply both supplied15:57previeweditbundles in chronologicalorder, keeping unique requests and using the newer bundle for overlapping colours. Remove both onboarding descriptions from the repeated portal choices. Use adminbackground#cde5da/buttoncolour#410101/label#625a04/icon#3b4e46 and staffbackground#efe4f7/buttoncolour#e8ccff/label#000329/icon#210533. These are Aaron's explicit new local choices; retain the surrounding corporatehero, Quicksand,44pxiconcontainers/22pxwhiteSVGs, spacing, portal state/authentication and the earlier exact operational-tracking paragraph. No other dashboards, source records or report styles change.
