# Project outcomes

## Admin weekly timesheet upload and import
- [x] Implement an administrator bulk-upload workflow for weekly raw timesheet data containing date, staff name, client, project name and number, hours, kilometres, activity category, and comments.
- [x] Allow the administrator to map/sort the uploaded data, detect unmatched projects/staff and duplicates, preview the proposed changes, resolve ambiguous rows, and update only the corresponding active project trackers after explicit review.
- [x] Preserve imported comments, kilometre values, source-row/batch provenance, and the administrator who imported the entries; recalculate affected allocation actuals and notify affected staff after a successful import.

## Project Tracker balance synchronization
- [x] When an administrator deletes a timesheet entry in the Project Tracker, recalculate the affected project's consumed and available hours and money from the remaining tracker entries.
- [x] When an administrator updates an ordinary project budget in Project Operations, synchronize the approved original tracker budget so the corresponding Project Tracker available hours and money update; keep approved variations, actuals, and monthly source-specific rules separate.
- [x] Preserve the existing monthly baseline transaction and project-register fallback for projects without budget-source rows, and refresh an open Project Tracker view after a Project Operations budget change.

## Admin operations assurance
- [x] Keep the existing admin view of daily database-backup synchronization/coverage status, recent health/system logs, and issue error codes available and unchanged.

## Supplied XLS format and charging refinement
- [x] Automatically map Date, Employee, Client, Job#, Client job, Hours, Expenses, Kms, Vehicle, Task and Notes; preserve source Task/Notes and the reference expenses/vehicle values.
- [x] For new entries with confirmed job cards, charge Gerard Dwyer, Emily Zouch and Simon Vinson at that job's Senior Ecologist rate; Grace Stephenson, Aaron Dooley and Tony Webster at its Project Manager rate; all other staff at its Ecologist rate. Trusted snapshots drive later tracker recalculation, while old unsnapshotted history retains its existing pricing.
- [x] Add a project-specific Charge-out Rates section in Project Operations; company rates are suggested values only, missing confirmed project cards block bulk import without interrupting existing staff time entry, and new card changes do not silently reprice history.
- [x] Preserve exact duplicate blocking and show possible overlaps with previously entered staff/import rows even when notes, km or hours differ; default those overlaps to skip and require an explicit separate-work decision/reason before adding them.
- [x] Show existing-versus-uploaded details and staff/project/week hour reconciliation, and atomically reject stale duplicate-review decisions or new concurrent conflicts without partially saving a batch.

## Evidence

The merged full `npm test` suite and production build passed. Added tests exercise the real supplied-format XLS workbook, exact Job#/Client job mapping, actual preview/import API guards, browser-free reconciliation rendering, 107 rate-card API scenarios, role-ID SQL/JS parity, per-job isolation, historical snapshot/legacy integrity, staff metadata privacy, 10,001-entry pagination, isolated PostgreSQL stale overlap/rate rejection and notification rollback, and the original-RPC fail-closed wrapper. Import entry-table lock ordering now precedes parent/source/allocation locks to avoid a staff/import cycle. The newer remote ERP/image work (PR49, abf1bef) was preserved, including its test command. Both 20 November schema/function migrations were successfully applied to the existing Supabase project without seeding job rates, importing live timesheets or backfilling financial history. Existing backup/system-health/daily-job files were not changed. Git/Vercel release verification is the remaining delivery step.

## Import mappings and optional budget assignment — 24 November 2026
- [x] External consultation falls into General Project Management; Travel into Fieldwork & Travel; GIS/Mapping into GIS/Mapping; Review into QA Review; Desktop / Field plan into Desktop Assessment; Internal consultation into Internal Meeting; Quotes and tenders into Other. Preserve original Task/Notes and handle case, spacing and punctuation variants.
- [x] Allow import without a budget assignment through an explicit No budget assignment preview choice; allocated imports keep approved source/allocation/work-date guards. Missing/stale allocation choices must not silently become unassigned.
- [x] Unassigned imports retain active-project/staff permission checks, confirmed job cards, trusted pricing snapshots, exact/possible duplicate protections and atomic notifications/audit.
- [x] Include unassigned hours/costs exactly once in project actual/remaining hours and money, show them clearly as unassigned, and preserve those totals through correction and deletion without changing individual allocation balances.
- [x] Keep staff financial metadata private, the eleven upload columns unchanged, existing historical pricing untouched, and daily backups/system logs/external payroll unaffected; update the upload-format guidance after verification.
- [x] Use Job# as the primary match to the correct active project. Unique number matches take priority; unknown/duplicate supplied numbers require review, without silent name fallback; retain safe legacy no-number matching and original source identifiers.
- [x] Remove Comments / source references, Import decision, and Review / compare entries from the main import table; retain source data and accessible flagged-row review/skip/overlap safeguards outside that table.
- [x] Flow: 1. Import file / 2. Review & adjust / 3. Approve & upload. A single "Approve & upload timesheets" action, after review, updating project actuals and hours/money remaining only on commit, with double-ups highlighted before upload.
- [x] Add an administrator Role Cost Overview heading/tab with actual hours/spend for Senior Ecologist, Ecologist, Project Manager and Mileage, project-specific charge-out rates, internal spend, per-role profit and weighted project margin percentage.
- [x] Use labour internal costing rates AUD81/hour Senior Ecologist, AUD75/hour Ecologist and AUD70/hour Project Manager, and keep project internal-cost/profit summaries consistent without repricing stored charge-out history or exposing staff financial metadata.
- [x] Configure Mileage charge-out/internal cost per kilometre only after the user's values are known; show unknown mileage pricing rather than inventing costs or a misleading total margin. Superseded by the next item: mileage charge-out is a per-project admin setting (blank = missing, 0 = non-billable); no rate invented.
- [x] Use Mileage internal cost AUD0.90/km, a project-specific configured mileage charge-out rate, correct km units, and trusted new-entry snapshots; keep historical reference-only mileage uncharged and expenses/vehicle references unchanged.
- [x] Evidence 26 Nov 2026: `npm test` exit 0 (231 PASS lines incl. test:timesheet-policy), `npm run test:timesheet-reconciliation` exit 0, `npm run build` exit 0. Staff routes expose no rates, internal costs or mileage metadata.
- [x] Applied both live migrations on 26 Nov 2026; commit af916d5 deployed successfully, and v1.1 upload-format guide was delivered. No live timesheets were created during verification.

## 3 December 2026 — Project Tracker and import review

- [x] Restore each project's originally configured category list in the importer; retain the approved source Task mappings and the row's current mapped value without adding every other project's categories.
- [x] Provide a file-wide budget allocation Applicable / N/A selector. N/A hides the allocation column and explicitly classifies every row as unassigned; both changes and switching back are revalidated before approval.
- [x] Keep Timesheets action buttons pinned and visible; show a two-line note preview with keyboard-accessible expansion and preserve the complete text for editing. Tested at 1600, 1024 and 375 pixels.
- [x] Add an administrator-only Mini project overview: active project names, current work (including paused/QA), the next two not-commenced work-plan activities, and current charge-out spend consistent with Project Tracker. Missing data is labelled unavailable.
- [x] Automated checks: full npm test, targeted importer/overview tests, Chromium responsive and keyboard checks, and production build passed.
- [ ] Push these changes and confirm production deployment and safe HTTP checks.

## 3 December 2026 — simplified timesheet review

- [x] Match duplicates within a project on date, employee, mapped task and hours; compare historical task aliases without rewriting history. Notes, kilometres and budget allocation do not defeat a match.
- [x] Exclude matching tracker entries and later repeated file rows; support correction, explicit exclusion, individual completion and selected bulk completion. Unselected rows remain in the review.
- [x] Revalidate selected rows server-side and commit each selected batch atomically; retain pricing snapshots, access checks, notification/audit and allocated/unassigned project accounting.
- [x] Refresh tracker totals without unmounting an unfinished importer after a partial batch. Preserve the file-wide project change and Applicable/N/A budget mode.
- [x] Local evidence: full `npm test`, production build, PGlite migration tests, Chromium importer interactions and tracker responsive/keyboard checks passed. No live test timesheets were created.
- [x] Applied and verified the additive duplicate-guard migration on Ecology Supabase (version 20261202235538); no live timesheets or budgets were written.
- [ ] Deploy the matching application and verify production.

## Internal project QA — 10 December 2026

- [x] Add per-project Internal QA in Project Operations, an authorised portfolio overview and staff completion/review/approval/acknowledgement queues, preserving existing navigation and domains.
- [x] Include Stage 00 plus ten technical stages and all 251 task definitions, sub-items, owners, due/completion dates, evidence, reviewer/review dates, approver/approval dates and audit history. Calculate progress from accepted applicable work.
- [x] Stage 00 checks SharePoint/DASH/project numbering, contact name/email, Senior Ecologist, proposal/acceptance, budgets/activities/hours, separate invoice-raised/issued/paid conditions, team roles, dates, Teams and client introduction evidence before commencement.
- [x] Enforce separate named preparer/reviewer/approver at mandatory gates, scoped current delegation and server-side permissions. Admin access alone cannot sign. Persist using expected-version atomic changes and append-only audit.
- [x] Approve the plan before individual activity/methodology acknowledgements and mobilisation approval. Material revisions/new personnel require fresh acknowledgements; competence and safety remain distinct.
- [x] Evidence/comments/issues/authorised N/A control acceptance. Preserve originals, snapshots and review cycles; material changes reopen affected gates. G3 requires GIS plus applicable BAM-C; final issue/certification, submission and archive remain separate.
- [x] Use existing notifications/source-refresh and relevant QA dates, preserve calendar/backup/log/error-code surfaces, and distinguish manual evidence from live integration.
- [x] Deliver a branded formal draft QA procedure in Australian English with supplied corporate logo, Quicksand and green/blue/earth colours, plus allocation/review/approval/acknowledgement records.
- [x] Provide a clearly labelled read-only synthetic design preview, local automated checks and one read-only implementation review. Keep production data unchanged; deliver a development branch/PR and migration handover without auto-merging/releasing.

Delivery evidence: full `npm test` and `npm run build` passed on 10 December 2026. Draft [PR #50](https://github.com/EcologyConsultingPM/OnBoarding/pull/50) contains the implementation and four QA migrations, subsequently approved and applied without creating project records. The design Preview is read-only and synthetic. Authenticated staging acceptance and matching application release remain outstanding; the owner explicitly deferred failed backup repair.

## Staff project overview — 10 December 2026

- [x] Staff can browse a short overview of all active, non-deleted projects, not just their assignments, with clear selected-project and search/page controls.
- [x] Each project shows current assigned team members and their roles, work activities with assignees/status, schedule dates and milestones, and its project-specific QA status.
- [x] Show authoritative whole-project tracker budget, recorded spend, remaining budget, budgeted/used/remaining hours; preserve unavailable/null values and overspent negative balances without exposing personal rates, costs, margin or raw colleague timesheets.
- [x] The broader overview is read-only. Staff cannot amend project settings, teams, budgets, schedules or work assigned to someone else. Existing assigned-only activity and personally delegated QA actions remain in their controlled workspaces.
- [x] Require active internal staff and existing Portal Management visibility; apply child activity/tracker/QA visibility server-side, even for administrators using the staff endpoint. Keep protected QA evidence, private competence records, closed/deleted projects and commercial details out of the response.
- [x] Reuse source-change/focus/visible refresh, retain learning/WHS/forms/timesheets/assigned-work navigation, provide a clearly synthetic read-only design preview, and validate with local tests/build plus one read-only implementation review. Leave the open Word document and production data unchanged.

Delivery evidence: full `npm test` passed before the two independent-review corrections. After correction, all 18 isolated staff backend groups, browser-free staff frontend checks, existing QA engine/API/SQL/calendar/operations/frontend tests and affected tracker/persistence/assignment/visibility tests passed. The final production build passed. Explicit unavailable tracker links no longer open a different project; QA approval currency uses current active team membership, including field-plan participants, and fails closed when team data is unavailable. The Word procedure checksum is unchanged. Authenticated staging acceptance and application release remain outstanding. Four live QA migrations were subsequently approved and applied without project record changes; failed backup repair is explicitly deferred.

Final development HTTP: home/QA preview, staff project preview and 21-route JSON manifest returned 200. Anonymous staff overview returned 401 with private/no-store caching. Next.js owns the final framework Vary header. The design Preview remains synthetic; live authenticated staging acceptance has not been performed.

## QA setup, tracker, regulatory considerations and portfolio readability — 10 December 2026

- [x] Use Ecology Consulting, not SolumPM, in visible QA branding; distinguish core delivered workflow from suggested stage inheritance, analytics, expanded dropdowns and upload gaps.
- [x] Initiate & plan has seven stages: Initiation, PMP team, Deliverables, Work activities, Schedule, QA process setup, Review & activate. Step 6 configures persistent saved selected-project QA and individual delegates; navigation is GET-only, forms save their own audited changes, and step 7 retains server activation gates.
- [x] Each selected administrator Project Tracker embeds Internal QA immediately after Work activities, keyed to that project and guarded by actual QA resource visibility. Hidden/loading/error access cannot mount QA; staff broad visibility remains read-only and independent signing safeguards remain authoritative.
- [x] Portfolio overview owns readable notice, heading, summary, filter, table, action and loading/error/empty colours with usable desktop/narrow layouts. Preserve formulas, unavailable/zero/negative financial values and export/manage/open-tracker actions.
- [x] Mandatory establishment explicitly considers accreditation/code of practice, methodology, scientific licence/BAM-C data conditions, animal ethics/ACEC/ARA, survey approvals, current guidance and specialists. Retain methods/locations/personnel/subcontractor/competency/notification/conditions/change/report evidence requirements and linked G0/G1 checks without inventing approval conditions or adding task IDs.
- [x] Validate with focused and full local regressions, production build and one completed read-only integration review. Save draft PR50 and a managed checkpoint without merging/promoting production. Leave timesheets, backup schedule, applied migrations, sign-offs and the Word procedure unchanged.

Delivery evidence: recovered full `npm test` and build passed at 16:30 AEDT before two confirmed review fixes. Both fixes passed targeted real-component/effect and CSS-cascade regressions; the final corrected build passed at 16:37. Portfolio: 574 assertions, seven viewport/container cases, minimum checked resting-state contrast 5.70:1. Regulatory: 35 expected workflow denials with unchanged 251 IDs, applicability, engine/template. Development HTTP: three design/home pages and 21-route JSON manifest 200; anonymous QA/staff APIs 401 with private/no-store overview caching. Source checkpoint `39956b4c0b85df82b9fda573239a898ca1bd7a11` saved; GitHub follow-up `7db1fbb3201bc1657675c8a30bb92116e38f1459` pushed to draft PR50. No production merge/promotion or further database/backup/Word changes; authenticated staging acceptance remains outstanding.

Final combined-source evidence: newer main `fa61e1e` was integrated into the feature branch, preserving WHS/SSERP and governance controls. Only package test registrations conflicted, and both sets are retained. The merged full `npm test` and production build passed at 16:46 AEDT after all QA fixes. The imported governance SQL file was retained but not applied.

## Deferred deliverable-driven QA specification

- [x] Retain the complete newly supplied master checklist unchanged and save a next-phase specification for deliverable-selected QA, shared core controls, scope-specific triggers and separate output approval. Aaron explicitly chose to finish the current update and defer this larger model on 10 December 2026. This is a saved specification, not implemented functionality.

## Authorised deliverable-driven QA — 10 December 2026

- [x] Generate shared core, each saved deliverable instance and explicit conditional QA from the complete supplied master. Preserve all 22 stated service pathways, source lines, stable component IDs, criteria, evidence requirements, roles, approval authority, hold points, dependencies and library/component versions. Retain the existing 251 project controls without silently rewriting evidence or approving N/A.
- [x] QA setup remains step 6 after Schedule; use the same selected-project QA workspace in Project Tracker. Project Manager submission and independently named Senior Ecologist authorisation precede component submission. Record pending/applicable/reasoned not-triggered decisions; BOSTA retains its term and requires explicit Stage 1 scope confirmation.
- [x] Share genuinely common components without duplicated completion; retain separate exact-version technical review and final delegated approval for every output, including multiple outputs of the same type. Preserve named active roles, expected versions, evidence, comments, assignment/due dates, transition timestamps, histories and audit.
- [x] Material deliverable, trigger, governance or output revisions preserve superseded records, reopen relevant checks and gates, and invalidate affected fieldwork readiness. Template updates cannot silently replace an authorised plan. Retain private staff projection, controlled evidence and atomic notification/audit persistence.
- [x] Prepare and test an additive protected SQL migration without applying unapproved schema or writing live test records. Preserve existing external hosting, training/WHS/forms/planning/timesheets, daily jobs and deferred backup repair. Save the work on draft PR50 and a managed checkpoint without production merge/promotion.

## Full portal audit and improvements

- [x] Audit every actual portal domain for consistent navigation and labels, natural direct Australian English, user-friendly workflows, corporate colours/typography, authorisation and functionality, and trigger/event behaviour. Use independent bounded domain reviews and current authoritative sources.
- [x] Fix confirmed low-impact defects and retain targeted regression evidence. Deliver a sourced Markdown report identifying fixed versus remaining findings, severity, actual coverage and live authenticated/cron verification gaps; do not claim unperformed live end-to-end testing.

## QA dashboard PDF and navigation

- [x] Generate a landscape A4 PDF of the selected project's current QA dashboard at any time, including draft and blocked states, with Ecology Consulting corporate styling, traceable current versions, summary/gates/checklists/deliverable approvals and safe staff redaction. Export is a snapshot, not an approval action.
- [x] Provide clear Home and Back controls for actual portal domains and subdomains with safe fallback destinations and preserved navigation/access rules.

Final next-stage evidence: full `npm test` including all seven new `test:portal-audit` suites passed at 18:26 AEDT on 10 December 2026. The Next.js production build passed at 18:19 AEDT. HTTP returned 200 for home, both synthetic design pages and the 21-route JSON manifest; anonymous QA, staff overview and PDF endpoints returned 401 with private/no-store. Real generated BDAR PDFs passed for draft (111 pages), authorised (117) and retained revision (230), including 251 legacy tasks and 289 components; full staff export passed at 127 pages with private readiness markers absent. The complete source master checksum remains unchanged.

The completed independent portal audit records 54 corrected entries and three partial corrections, including latent/recommendation entries and seven separate integration entries. Remaining authentication, transactional draft, durable notification-recovery, governance/file controls and live acceptance findings are retained in the report. Additional DQA SQL is prepared, tested and unapplied. No live records, production merge/promotion, backup secrets, retention or schedules were changed; failed backup repair remains deferred.

## Connected-platform amendments and dark QA workspace — 11 December 2026

- [x] Keep actual Internal QA and deliverable QA dashboards dark, with corporate typography, readable foreground/background contrast and labelled status colours. Retain visible focus, responsive layouts, controlled evidence and personal approval safeguards.
- [x] Make the default QA view concise: project status and next actions first, one route to stage controls, and focused deliverable/component views. Keep retained requirements and approval rules accessible and unchanged.
- [x] Amend confirmed integration and synchronisation defects while preserving training/quizzes/resources, WHS/forms, requests, planner, project allocation/trackers, reporting and the external timesheet link. Verify affected real routes and components using isolated data.
- [x] Retest the combined platform and build. Record source, database, live deployment, backup and authenticated/browser acceptance separately. Save amendments to the existing draft feature handover without automatically merging, migrating or promoting production. The later authorised-release instruction below supersedes the no-migration/no-promotion limit; PR50 remains unmerged.
- [x] Show Admin home cards left-to-right in rows of three: Portal guide, Quote Pipeline, Projects & Operations; WHS & Compliance, Internal Registers, Staff Capacity Planner; Service Requests, Portal Management, Regulatory Watch; Species Profiles, Learning & Development, Ecado. Preserve responsive smaller-screen order and existing visibility rules.
- [x] Remove the Task Briefs home entry altogether where safe; do not add a replacement Task Briefs tab in Service Requests. Retain saved briefs, legacy deep links, recipient scope and independent permissions without deleting data. Present Ecado as on-request Project Manager briefing for portfolio, deadlines, budgets/spend, staff leave and capacity/workload; do not imply unavailable feeds or unperformed actions.

## Authorised release and noticeboard readers — 11 December 2026

Aaron's latest instruction authorises pushing deployments and the updates, amendments and improvements, testing while proceeding. This supersedes the earlier no-migration/no-promotion handover limit for this release; historical evidence above remains unchanged. Backup repair remains expressly deferred.

- [x] Hovering the noticeboard seen count for one second shows the people with a saved receipt for that exact published notice. Leaving early cancels the delay. Click/touch and keyboard controls provide the same access, with Escape to close and safe loading, empty, unavailable and retry states. Preserve existing administrator-only reader-count access, explicit Mark as seen, historical receipt caveat and private current-actor scope; hovering must never create a receipt.
- [x] Remove Made with Manus imagery/badge while retaining Ecology Consulting logos and corporate assets.
- [x] Save the tested amendments as a managed checkpoint and push to the existing Ecology Consulting GitHub feature branch, preserving current remote changes and PR50. Use the existing Vercel project, not a duplicate website.
- [x] Activate reviewed additive schema dependencies in the existing Supabase project before the matching production release, without seeding projects, changing approvals, importing timesheets, resetting passwords or changing backup secrets. Aaron confirmed Auth database audit logging enabled; record live evidence and outstanding authenticated acceptance separately.
- [x] Confirm the matching Vercel release, actual deployed Git SHA/build state and safe anonymous HTTP access. Keep remaining draft financial-duplication and cross-write transaction limits explicit; do not claim unperformed live acceptance cases passed.

Source outcome evidence: completed independent cross-domain repairs and targeted real-handler/component regressions; actual Chromium Admin/QA/staff checks passed at 375/768/1024/1440 pixels on 11 December. Notice readers passed 16 isolated actual-component/GET groups. Seven reviewed release migrations activated and verified, including explicit denial of anon/authenticated on all 16 protected RPCs and private Auth evidence/receipt tables. Learning deletion now tests real Supabase default-grant exposure and retains unused drafts for denied roles. Auth triggers are enabled and the Auth owner retains INSERT, but live audit/password acceptance remains outstanding (zero observed events at 15:15).

Final full npm test exit0 at15:16:13 and production build exit0 at15:16:41. Real Chromium notice interaction passed10checks. Managed checkpoint cea00fe044f532c254cccee7812347c1231aef43 and GitHub feature6052d76fa2efa2e0f99b31ae970c461cb732cd19 pushed at15:20, preserving both histories. Vercel production dpl_5c89nasc5FVY7VobGmYZ575V2e2g is READY for that exactSHA with all existing custom aliases and no alias error. Production login/21-route manifest200; anonymous QA/PDF/staff overview/readers401 private/no-store verified15:34. Credential-free Sandbox readers safely return503; synthetic checks are not authenticated acceptance.

## Login preview copy edit — 11 December 2026

- [x] Replace the /login photographic hero paragraph with exactly “All your operational tracking and project management in one place”. Preserve the “The field starts here.” heading, koala image, species credit, corporate styling and existing authentication behaviour. Verify the rendered page and responsive layout, then save the source update.

Rendered Chromium evidence at15:37:18: exact text present, old paragraph absent;375/959/1440px with no horizontal overflow; Quicksand, koala, species credit, heading and two portal choices retained. No login submission or database writes. Saving the copy follow-up is combined with the newly requested Ecado repair below.

## Ecado stored-data reader — 11 December 2026

- [x] Ecado reads and analyses stored platform projects, work activities, deliverables, allocations, budgets, tracker spend, service requests, leave, capacity, quotes and regulatory/WHS sources when requested. Fix the false empty-source results caused by its SELECT-only role lacking row-level read policies. Preserve the viewer guard, on-request operation, independent human actions and read-only operational data access; never grant ordinary staff or anonymous users wider access.
- [x] Keep the training register separate until Aaron adds it on Monday. Do not invent training records or treat missing certification/corrective-action sources as a clean register. Preserve disclosed unknown values and source scope.

Live reader evidence15:43–15:45: migration20261211044235 applied;14 SELECT policies solely for ecado_reader, all14tables RLStrue and mutationprivilegesfalse. Raw stored counts now visible match27projects/743activities/835trackerentries/25requests/59quotes. Actual current scope has16active/non-deletedprojects,268activities,10deliverables,22leave/trainingrequests and22newregulatoryupdates. Private induction tables retain no reader/anonymous/staffSELECT. PostgreSQL policy regression passed158checks; existing Ecado actual-handler/helper/UI integration passed69checks before the final analysis amendment. Recorded financial-exposure and excluded-parent deadline corrections are being completed; training remains requests-only until the register is supplied.

Final source outcome15:49: recorded known lifetime charge-out above the explicitly approved original/variation reference baseline now raises a financial-exposure finding and scope-reconciliation decision, never a forecast/current-month/invoice/cash-profit claim. Deadline findings require an available active/non-deleted parent project. Daily/program/weekly/project briefs disclose unassessed/noncomparable/unknown financial inputs; every brief and the initial console state disclose requests-only training and unavailable register/completion/competence coverage. Actual synthetic stored-analysis32checks, ruleevaluations66/66, policy158checks, refreshcontract and actual-handler/helper/UI71checks passed. No operational records or live test data were written; matching final build/save/release is recorded next.

Combined production build exit0 at15:52:04, including final Ecado analysis, private concealed404 denials and the supplied login copy. Final registered npmrun test:ecado passed66/66ruleevaluations,158PostgreSQLpolicychecks and32stored-analysischecks. Newpersistenttests are included in future full npmtest pretest; prior entire-platform npmtest passed15:16. No new dependency or route was introduced. Matching source is now being saved to the existing managed main and GitHub feature; no merge into GitHub main is authorised or performed.

## Latest login portal-card preview edits — 11 December 2026

- [x] Apply both new /login edit bundles in order, with the15:57:35bundle overriding overlapping15:57:34values. Remove the two onboarding-description texts. Admin card: background#cde5da, buttoncolour#410101, label#625a04, iconbackground#3b4e46. Staff card: background#efe4f7, buttoncolour#e8ccff, label#000329, iconbackground#210533. Preserve44pxiconcontainers,22pxwhiteSVGs, portal labels, existingchoice/sign-in/back behaviour, Quicksand, corporatehero/image/speciescredit and the exact previously requested operational-tracking paragraph. Verify the rendered colours, removed text, responsive layout and portal-choice navigation, then save the update.

Real Chromium16:03:45 verified every final card/button/label/iconcolour, absent descriptions,44px/22pxwhiteicons, Quicksand and earlierhero at375/959/1440px with nooverflow. Native Enter/Space selects the correct sign-in view, Back restores both choices, and selected forms fit every width. Initial harness attempts omitted native character text and did not activate HTMLbuttons; corrected complete native key events passed without an authentication-code change. No credentials, form submissions or operational writes. Visible labelcontrast5.30:1Admin/16.37:1Staff; whiteiconcontrast8.88:1Admin/18.52:1Staff. Earlier Ecado production5f35257 is READY and safeHTTPpassed; newcard follow-up build/save/release follows separately.
