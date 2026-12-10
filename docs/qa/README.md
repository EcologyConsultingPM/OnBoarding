# Internal project QA — release handover

This upgrade extends the existing Ecology Consulting `EcologyConsultingPM/OnBoarding` Next.js application. GitHub remains the source repository, Vercel remains the application host and the existing Supabase project remains the database. The work does not replace the portal or its existing training, quizzes, resources, WHS, request forms, reports, trackers or timesheet workflows.

## What is added

Project Operations has an Internal QA portfolio view. Project Setup and Project Tracker open the selected project's QA workspace. The Staff Portal has My QA tasks and project-specific links. The workspace uses the supplied Stage 00 and technical Stages 01–10, retaining all 251 catalogue task IDs, including the explicitly labelled additional controls from the prose-only sections.

Named task owners submit evidence and a personal declaration. The allocated reviewer records findings against the submitted version. Critical deliverables and gates then require a different delegated approver. Current, personally accepted, in-scope delegation is checked on the server. Administrator access is not technical signing authority. Controlled plans require separate technical approval, individual activity/version acknowledgements and evidenced readiness before fieldwork release.

The server stores version-checked state, append-only audit snapshots and private portal notification receipts atomically. A failed notification rolls back the mutation. Material changes reopen affected acceptance while retaining earlier evidence and decisions. The final technical release, certification disposition, submission receipt and archive record remain separate.

The existing staff capacity calendar receives QA deadlines without adding a second allocation of hours. Deadlines point to the exact project and task. The existing daily system-health job sends one private overdue reminder per project/person/Sydney day and records configuration or delivery failures with error codes. No extra cron or detached sandbox scheduler is created.

## Files and entry points

The state engine is `lib/qa/engine.mjs`; the authenticated server boundary is `lib/qa/server.js` and `app/api/project-qa/route.js`. The catalogue is `lib/qa/catalogue.json`. The UI is `components/ProjectQADashboard.js`; authenticated staff access is `/staff/qa`. The read-only design route is `/qa-preview`, with deliberately synthetic identities and records. Its controls do not create approvals or authenticated staff sessions. Setting `EC_QA_DESIGN_PREVIEW=1` redirects only the local development home to that design route; normal deployments keep the existing home/login behaviour.

The editable corporate procedure is `EC_Ecological_Project_QA_Procedure_Draft.docx`, proposed document ID EC-PRO-QA-001, version 0.1. It remains a draft with unfilled approval and effective-date fields. `/api/project-qa/procedure` serves it only after real authentication and portal access checks. The dashboard specification describes the broader workflow and integration intent; it is not proof that an external connector is active.

## Database migration order

Apply these reviewed additive files to a staging clone first, then through the existing controlled Supabase release process:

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

No production migration, merge or deployment is performed by this development handover. Deployment requires the reviewed migrations followed by the matching application release; never expose a half-applied schema as a usable QA module. Local checks use fresh PGlite databases and synthetic records, not the live Supabase database.

## Automated checks

The full `npm test` suite and `npm run build` passed on 10 December 2026. The QA test command runs the engine, actual API routes with isolated fixtures, SQL/RLS/transaction tests, calendar, guarded operations/schedule tests and browser-free frontend rendering tests. These include the exact Stage 03 released-plan payload and the server's privacy-safe readiness projection. Existing VM-based regression fixtures now provide the optional QA helper stubs; application guards remain enabled.

One independent read-only implementation review found workflow and integration defects. The corrections cover commencement and field-release gates, initial non-BAM configuration, controlled-plan invalidation after material changes, current final-release archive receipts, atomic schedule/activity/history updates, comment close-out, governance project-manager authority and applicable-task progress. Targeted checks and the full suite passed after these corrections.

HTTP checks returned 200 for the development design Preview and the 20-route manifest, and 401 for anonymous QA access. Production column metadata was checked read-only: schedule start/end fields are text and linked activity start/due fields are dates. The isolated schedule tests use those exact types. No browser automation, live authenticated workflow, real project sign-off or production data mutation was used for validation. Complete the staging three-person workflow and backup-restore verification before production activation.

## Review branch

Draft [PR #50](https://github.com/EcologyConsultingPM/OnBoarding/pull/50) contains this handover on `feat/internal-project-qa`, based on original application main `34f5903`. It is open for review and has not been merged. The separate Manus development workspace provides the read-only design Preview. Its local snapshot commit could not be saved as a platform checkpoint because the platform Git credential helper did not authenticate. The complete source is saved on this GitHub branch; the existing GitHub/Vercel/Supabase architecture remains the production target.
