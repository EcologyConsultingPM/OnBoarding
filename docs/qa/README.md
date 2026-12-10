# Internal project QA — release handover

This upgrade extends the existing Ecology Consulting `EcologyConsultingPM/OnBoarding` Next.js application. GitHub remains the source repository, Vercel remains the application host and the existing Supabase project remains the database. The work does not replace the portal or its existing training, quizzes, resources, WHS, request forms, reports, trackers or timesheet workflows.

## What is added

Project Operations retains an Internal QA portfolio view. Initiate & plan configures QA at step 6 after Schedule, followed by step 7 Review & activate. Each selected Project Tracker embeds Internal QA immediately after Work activities. The Staff Portal has My QA tasks and project-specific links. The workspace uses the supplied Stage 00 and technical Stages 01–10, retaining all 251 catalogue task IDs, including the explicitly labelled additional controls from the prose-only sections.

Named task owners submit evidence and a personal declaration. The allocated reviewer records findings against the submitted version. Critical deliverables and gates then require a different delegated approver. Current, personally accepted, in-scope delegation is checked on the server. Administrator access is not technical signing authority. Controlled plans require separate technical approval, individual activity/version acknowledgements and evidenced readiness before fieldwork release.

The server stores version-checked state, append-only audit snapshots and private portal notification receipts atomically. A failed notification rolls back the mutation. Material changes reopen affected acceptance while retaining earlier evidence and decisions. The final technical release, certification disposition, submission receipt and archive record remain separate.

The existing staff capacity calendar receives QA deadlines without adding a second allocation of hours. Deadlines point to the exact project and task. The existing daily system-health job sends one private overdue reminder per project/person/Sydney day and records configuration or delivery failures with error codes. No extra cron or detached sandbox scheduler is created.

## Files and entry points

The state engine is `lib/qa/engine.mjs`; the authenticated server boundary is `lib/qa/server.js` and `app/api/project-qa/route.js`. The catalogue is `lib/qa/catalogue.json`. The UI is `components/ProjectQADashboard.js`; authenticated staff access is `/staff/qa`. The read-only design route is `/qa-preview`, with deliberately synthetic identities and records. Its controls do not create approvals or authenticated staff sessions. Setting `EC_QA_DESIGN_PREVIEW=1` redirects only the local development home to that design route; normal deployments keep the existing home/login behaviour.

The editable corporate procedure is `EC_Ecological_Project_QA_Procedure_Draft.docx`, proposed document ID EC-PRO-QA-001, version 0.1. It remains a draft with unfilled approval and effective-date fields. `/api/project-qa/procedure` serves it only after real authentication and portal access checks. The dashboard specification describes the broader workflow and integration intent; it is not proof that an external connector is active.

## Database migration order

These reviewed additive files were approved by the owner and applied to existing Supabase project qjsdglkipgncttztksxl on 10 December 2026. Do not reapply them:

1. `sql/2026-12-10-project-qa-visibility.sql` extends the visibility key constraint while preserving its existing expression and keys.
2. `sql/2026-12-10-project-qa.sql` adds QA workspaces, audit, notification receipts and the service-only atomic commit RPC.
3. `sql/2026-12-10-project-qa-operations.sql` adds source-transition gate protection, current submission/archive receipt requirements and the service-only daily reminder RPC/ledger.
4. `sql/2026-12-10-project-qa-schedule.sql` saves QA-enabled Gantt rows, linked activity status/dates and activity history in one guarded transaction.

These files do not seed real projects, delegations, task completions, reviews, approvals or external submission records. A GET uses an unsaved blank workspace and never writes an initial state. The first authorised configuration/allocation save activates the project's QA control. Legacy projects with no QA workspace retain their existing operational behaviour. The QA API returns `QA_SCHEMA_REQUIRED` if its schema is missing; optional calendar and legacy-route checks preserve preactivation behaviour.

For a QA-enabled project, generic activation and existing activity approval—including the administrator override—require current G0. Fieldwork commencement also requires G1 for that activity and its current participants, with personal acknowledgements and non-expired readiness. Generic completion and close-out finalisation require GF. Project archive also requires the current external submission receipt and QA archive record for the exact GF version. Database triggers take the same parent project lock as the QA commit, so reopening cannot race a source transition. An existing active project needs its establishment evidence reconciled before its next protected transition; opening the dashboard alone does not activate enforcement.

## Release checks and limits

Use the existing Vercel secrets; none are copied into the design preview or client code. Preserve `CRON_SECRET` and the current daily job schedule. Configure `admin.projects.qa` and `staff.qa` access through Portal Management and allocate current active project members. Test a three-person completion/review/approval cycle in staging, including amendments, stale-version rejection, revoked delegation, a new field participant, competence expiry and an attempted generic admin bypass.

Evidence is a controlled HTTPS link with document version and classification. This slice does not implement binary QA uploads, SharePoint/DASH/accounting/Teams connectors, automatic training-source verification or email sending. Readiness is a named verifier's evidenced declaration. A submission action records an actual external receipt; it does not send a client or regulator message. The existing timesheet destination remains a link, not a new synchronisation claim.

The existing daily full-schema/full-data backup workflow covers the QA database tables once installed. External SharePoint file contents need their own retained backup; storing their links is not file backup. Portal Management keeps the existing backup-run, health-log and error-code display, with added QA scope metadata. Verify a retained archive and restore on the established backup process before treating the release as protected.

The four QA migrations are applied: 20261210041931, 20261210041947, 20261210042002 and 20261210042016. Live metadata verified tables, RLS, service-only functions, visibility keys and triggers, with zero QA records created. Backup run 48470699390 failed URI validation and produced no archive; the owner explicitly deferred repair and authorised proceeding. No application merge or production promotion is performed by this handover. The matching application release remains separate. Local checks use fresh PGlite databases and synthetic records, not the live Supabase database.

## Automated checks

The full `npm test` suite and `npm run build` passed on 10 December 2026. The QA test command runs the engine, actual API routes with isolated fixtures, SQL/RLS/transaction tests, calendar, guarded operations/schedule tests and browser-free frontend rendering tests. These include the exact Stage 03 released-plan payload and the server's privacy-safe readiness projection. Existing VM-based regression fixtures now provide the optional QA helper stubs; application guards remain enabled.

One independent read-only implementation review found workflow and integration defects. The corrections cover commencement and field-release gates, initial non-BAM configuration, controlled-plan invalidation after material changes, current final-release archive receipts, atomic schedule/activity/history updates, comment close-out, governance project-manager authority and applicable-task progress. Targeted checks and the full suite passed after these corrections.

HTTP checks returned 200 for the development design Preview and the 20-route manifest, and 401 for anonymous QA access. Production column metadata was checked read-only: schedule start/end fields are text and linked activity start/due fields are dates. The isolated schedule tests use those exact types. No browser automation, live authenticated workflow, real project sign-off or production data mutation was used for validation. Authenticated staging acceptance remains untested; backup repair is deferred by the owner, not completed.

## Review branch

Draft [PR #50](https://github.com/EcologyConsultingPM/OnBoarding/pull/50) contains this handover on `feat/internal-project-qa`, based on original application main `34f5903`. It is open for review and has not been merged. The separate Manus development workspace provides the read-only design Preview; it is not the production host. The complete source is saved on this GitHub branch. GitHub, Vercel and Supabase remain the production architecture.

## Broader staff project visibility

The Staff Portal's Projects entry now opens a concise directory of all active, non-deleted projects, including projects outside the caller's team. Each brief shows current team members and roles, work activities and their assignees, schedule dates and milestones, project-specific QA status, and whole-project tracker hours and budget balances. A project's absence of tracker setup does not remove it from the directory.

The new `/api/staff/project-overview` endpoint is GET-only. It requires a current active internal account and the existing `staff.projects` permission. Child activity, tracker and QA visibility is applied to the response on the server. Administrators using this staff endpoint receive the same safe field allowlist. Search and project pages are bounded; failures and missing values are explicit. Every response, including an error, is private and non-cacheable.

Project-level accepted budget, recorded spend and remaining money/hours are visible to staff as requested. Approved original/variation funding and all recorded timesheet actuals use the existing tracker rules. Unknown amounts remain unavailable; genuine zero and negative balances are retained. Individual rates, internal costs, profit/margin, raw colleague timesheets, restricted QA evidence and private competence records are not returned. QA is an aggregate gate/stage summary, not a full workspace for unrelated staff.

Browsing does not create team membership, an activity assignment or a QA delegation. Team membership comes from current project roles, active allocations and accepted current work assignments, not historical time contributors. The overview has no amendment controls. Links to personal activity work and member QA open the existing authenticated workspaces; their existing ownership, acceptance, delegation and gate checks remain authoritative. Teams, budgets and schedules remain administrator-maintained.

The interface refreshes on existing source-change signals, return to the page and a visible-page interval. `/staff-projects-preview` is a separate synthetic, read-only design page linked from the QA design preview. It never loads live records or creates approvals. The open Word procedure was not edited. This extension requires no additional database migration; the QA module's four earlier release migrations are applied as documented above.

The single independent read-only staff-extension review found two confirmed defects, now corrected. An explicit link to an unavailable controlled tracker shows an unavailable message instead of opening a saved or unrelated project. A deliberate subsequent project selection remains possible. QA gate currency is checked against the current active directory and current project team, including controlled-plan participants; missing team data cannot produce a current approval. No underlying private blockers or readiness records are disclosed.

The full test suite passed before these two corrections. After correction, the staff command passed all 18 isolated backend groups and browser-free frontend checks. Existing QA engine/API/SQL/calendar/operations/frontend checks and affected tracker persistence, assignment, history and visibility checks passed. The final production build passed. Authenticated QA staging acceptance and matching application release remain outstanding. Backup repair is explicitly deferred; no live authenticated workflow was tested.

Final development HTTP checks returned 200 for the home/QA preview, staff project preview and 21-route JSON manifest, and 401 for anonymous overview access with `Cache-Control: private, no-store, max-age=0`. Next.js supplies its own framework `Vary` header on the HTTP response; the route helper's additional `Authorization` value is not retained by Next.js 14. Privacy depends on authenticated access, explicit allowlists and the non-cacheable response, not a claimed retained `Vary: Authorization` header. The production build has only the existing CSS compatibility warning and absent local Supabase configuration notice.

## QA setup and tracker follow-up

Step 6 embeds the same permission-checked project workspace, with guidance for governance, individual allocations, dates, authorised N/A and G0. Configuration readiness means saved named governance, separately reporting missing allocations/dates and technical approval. Each form saves its own audited action; Continue does not save an open form or approve G0. A project must be saved before QA mounts. Setup navigation/readiness are GET-only. Existing server G0/G1/GF and independent signing remain unchanged.

The selected tracker adds Internal QA immediately after Work activities, bound to the selected ID and remounted on project change. The workbook passes actual admin.projects.qa visibility into setup/tracker; hidden/loading/failed access never mounts QA. The staff directory remains read-only.

The proposal's core process is present: Stage 00–10, individual roles, applicability separate from progress, reasoned authorised N/A, controlled evidence, independent review/approval, amendment/resubmission history, progress, queues, blockers and audit. The 251-control catalogue follows the more detailed supplied procedure, not a literal copy of the shorter illustrative table. Technical acceptance is a retained review decision leading to Awaiting approval, not an extra selectable task state.

Remaining suggested features: stage-level inheritance/bulk allocation, separate draft/review/approval deadlines, average review/approval duration and amendment-cycle analytics, the full priority/review/conditional-approval/evidence/amendment/delegation dropdown set, binary uploads and live external connectors. Forms only offer outcomes supported by the server; no generic status dropdown bypasses it.

### Regulatory establishment and fieldwork

The additional attachment strengthens existing mandatory establishment assessment 00.07.01 and linked accreditation, methodology, scientific-licence, ethics, permits, reference and specialist controls. Setup and Stage 00 show a dedicated regulatory group. All seven domains must be considered; a domain's reasoned non-applicability finding is retained within the assessment, which itself cannot be N/A. No extra task IDs or duplicate checklist persistence are created. Named submission, independent review, exact evidence and G0 govern the record.

Animal-ethics evidence covers actual approved application/ARA, methods, locations, PI/AI/Other Participants, subcontractor coverage, competency/supervision, commencement notification, conditions, approved changes and required reporting. Technical checks remain G1 prerequisites; material evidence/role changes reopen the existing gate/plan workflow. BAM-C/final-data/report controls recheck applicable licence/accreditation requirements at relevant stages. A licence does not make BAM-C universally applicable.

The named ACEC sharing agreement, guidance, notification and reporting forms are not among available shared files. The UI requires project-specific evidence and does not claim independent authority verification. No government submission or automatic accreditation validation is implemented. WHS remains separate; the Word SOP and its approval fields are unchanged.

### Recovered follow-up validation

The sandbox interruption lost uncommitted follow-up edits; the prior checkpoint and GitHub branch survived. All requested follow-up source was restored before the full `npm test` suite and production build passed at 16:30 AEDT on 10 December 2026. Pre-interruption results are not used as evidence for the recovered source.

The bounded read-only review finished the previously interrupted lifecycle, activation and overlay checks. It confirmed two defects: an older parent readiness GET could overwrite a newer dashboard workspace, and article isolation kept the QA overlay below the sticky setup footer. Both are corrected. Parent GET and dashboard callbacks now share a project/session/visibility-checked version floor. Loading/error clears cannot restore older approval data; identity changes invalidate old responses and remount the embedded workspace. Embedded article isolation is disabled, while responsive containment remains on its body, outside the fixed overlay.

After correction, the real-component frontend, integration and monthly-budget checks passed. The integration test executes the actual parent hook/effect with deferred in-memory responses, including old-version, same-version, project/session/access changes and permission/error clears. The frontend test checks the overlay/footer cascade. These are not browser geometry or live authenticated acceptance tests. The existing authoritative G0/G1/GF, independent roles, evidence and delegation guards remain intact, including the deliberate legacy exception before a QA workspace is first saved.

Portfolio checks passed 574 assertions across seven viewport/container cases, with minimum checked resting-state text contrast 5.70:1. They exercise actual report/export/activity rendering, loading/error/empty states, selected export labels, unknown/zero/negative financials and 44px controls. The regulatory suite passed with 35 expected workflow denials, protected catalogue identity/applicability and unchanged engine/template. Existing financial-export and navigation checks passed. No browser, real sign-off, timesheet change, backup repair or additional migration was performed.

The final corrected production build passed at 16:37 AEDT. Its warnings concern existing CSS compatibility and absent local Supabase configuration. The managed development runtime then restarted successfully. HTTP checks returned 200 for home/QA preview, staff project preview and the complete 21-route JSON manifest; anonymous QA and staff overview returned 401, with private/no-store overview caching. No production merge or promotion was performed.

Source checkpoint `39956b4c0b85df82b9fda573239a898ca1bd7a11` is saved, and follow-up commit `7db1fbb3201bc1657675c8a30bb92116e38f1459` is on draft PR50. The managed workspace records the pinned npm/Next.js build command and actual `.next` output, with auto-publish false. This server-rendered app is not a Manus static export; Vercel remains its host. No Manus server/database capability or publication is enabled by the build declaration.

### Alignment with newer main and deferred deliverable model

GitHub main independently advanced to `fa61e1eb501202860c509c2647d51de2206c43d2` during this task, adding WHS/SSERP styling and governance review-copy/draft-deletion controls. Those changes were merged into the QA feature branch, not into production main. The only conflict was the package test registrations; both suites were preserved. All 30 newer main files were retained, including its existing governance SQL file, which was not applied by this task.

The merged full `npm test` suite and production build passed at 16:46 AEDT, after the QA review fixes and main integration. This is the final combined-source validation, superseding the earlier pre-integration build results. The managed runtime restarted successfully after the build.

Aaron explicitly chose to finish the current update and defer the deliverable-driven model. `deliverable-qa-next-phase.md` records that specification, and `EC_QA_Deliverable_Model_Next_Phase_Source.txt` preserves the complete new attachment unchanged. It covers deliverable selection, shared core controls, conditional triggers, multiple linked outputs and separate deliverable acceptance. None of that additional generation or approval model is claimed as implemented here.
