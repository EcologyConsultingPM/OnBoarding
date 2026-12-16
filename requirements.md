# Ecology Consulting platform requirements

## Existing platform and access

Keep Ecology Consulting’s existing GitHub repository, Vercel production project and Supabase project. Preserve the corporate domains, login portal-card preview edits, Quicksand and forest/blue/earth styling. Do not create replacement hosting. Existing staff/admin permissions, resource visibility and data privacy apply to every view and action.

Retain WHS and compliance, service requests and EC forms, learning modules/quizzes/resources, internal registers, regulatory information, reporting/templates including BOSTA Stage 1, staff capacity/planning, project allocation/tracking and the external timesheet at https://staff.ecologyconsulting.au/. Retain imported timesheet provenance, category/rate rules, duplicate protections, source-specific budgets, unavailable values, negative balances and historical pricing. This QA interface amendment does not change financial rules, payroll, forms, background jobs or operational data.

Keep Admin home in the approved three-column row-major order: Portal guide / Quote Pipeline / Projects & Operations; WHS & Compliance / Internal Registers / Staff Capacity Planner; Service Requests / Portal Management / Regulatory Watch; Species Profiles / Learning & Development / Ecado. Retain legacy Task Brief records and recipient access without restoring the removed home entry. Keep noticeboard receipt lookup read-only with its one-second hover and accessible alternate controls. Preserve corporate assets and the removed Manus branding.

## Project setup and project QA

Project setup has seven steps: Initiation, PMP team, Deliverables, Work activities, Schedule, QA process setup, Review & activate. QA setup is step 6 after Schedule. Review & activate is step 7. Within a selected project, QA uses the independent Stage 00–10 catalogue and all 251 saved control definitions. Do not confuse setup step numbers with technical QA stage numbers.

Each selected Project Tracker embeds its project-specific Internal QA immediately after Work activities. Staff can browse the approved broader read-only project information but cannot amend unassigned project components. Personally delegated QA actions remain separate from browsing rights. Setup, tracker and standalone QA use the same saved workspace and permission-checked server assessment.

Retain each control’s criteria, applicability, owners, dates, evidence, independent review, approval, snapshots and history. Mandatory gates require distinct named responsible/reviewer/approver roles, personally accepted current delegation and current evidence/version checks. Admin access alone cannot sign. Navigation never saves, signs, acknowledges or changes applicability. Preserve exact-version saves and drafts during same-actor token refresh; true actor/access changes remove private content.

Retain deliverable-driven shared components and independent approval for each output, source scope, BOSTA terminology and Stage 1 confirmation, trigger decisions, material-revision reopening, landscape PDF snapshots, governance, regulatory references, fieldwork plans/readiness, evidence, issues, dates and audit records. Do not rewrite the catalogue, approved exclusions or existing approval engine.

## Clear QA navigation and outcomes

The live QA interface has four primary views: Overview, Stages & checks, Deliverable QA, Reviews & approvals. Fieldwork readiness, Evidence & references, Issues & changes, Audit history and QA dates remain accessible under More. Preserve direct task/component/output navigation, keyboard access, visible focus, responsive layouts and retained draft component instances.

Overview shows its summary cards, gate panels and deliverable summary once. Other views show their own content rather than repeating the overview panels. Overview leads with a Next required action that identifies the relevant stage/entity, current phase and allocated person, or explains missing allocation. Its action opens the existing controlled record, not a new mutation. Show the ordered Stage 00–10 pathway with stage outcomes and a route to its checks.

Use Pass for accepted applicable control checks, Blocked for explicit blocking facts with a reason, and N/A only for authorised exclusions. Retain Not started, Assigned, In progress, Pending review, Pending approval and Not assessed where needed. All N/A does not mean 100% completion. Missing controls, N/A proposals, unsigned reviews and ready-but-unapproved gates must not become Pass. Later unfinished stages are not automatically Blocked merely because their exit gates are unfinished.

Stage-control acceptance and gate approval are separate. Show current server-assessed gate readiness alongside retained recorded decisions. Ready for approval is not approval or release authority. Historical approval with current blockers remains historical; missing assessment is Not assessed. Retain the specific blocker/review/approval reason and the existing independent decision workflow.

## Release and operational limits

Aaron authorises changing and releasing this interface to the existing live site. Preserve intervening GitHub changes and externally merged PRs; do not force-push or automatically merge GitHub main. Save a separate managed checkpoint with auto-publish disabled, then release the exact tested GitHub source through the existing Vercel project and verify its READY state, custom aliases and safe HTTP responses.

No database migration, backup reset, live test data, password reset or operational sign-off is part of this UI amendment. Existing daily backup/system logs and error-code surfaces remain unchanged. Failed backup repair remains explicitly deferred. Ecado remains on-request with its private read-only stored-data policies and truthful financial scope; training stays requests-only until the separate register is supplied. Live authenticated acceptance remains distinct from isolated tests and safe public checks.

Historical implementation and test evidence remains in TODO.md and plan.md. This coherent record supersedes historical no-release handover wording only where Aaron has authorised release.

## Internal training register import

The supplied EC_Training_and_Competency_Register.xlsx is the source for the administrator-managed staff and training register. Import staff once by the canonical active staff name; preserve source sheet, row and workbook revision/hash lineage in a restricted import audit, and use stable canonical values for idempotent retries. A repeated import must not create duplicate staff or duplicate training rows. Do not infer or modify portal account linking during import.

The workbook's actual training rows are preserved, including missing completion dates and training organisations. These fields remain optional for an explicitly incomplete record. Blank fields display the words To be confirmed in italics. The register flags Needs correction and never counts it as completed training. Non-empty dates and text still require strict validation; expiry cannot precede a recorded completion date. Category and qualification remain required. Correcting the missing fields clears the correction flag. Existing valid training and expiry boundaries remain unchanged, and no task-authorisation claims are inferred.

This register import is a separately authorised live data operation, not a replacement for database schema migrations or authenticated acceptance. Use the existing service-only register mutation and audit trail; do not commit staff names, qualifications, private import exports or generated personal-data SQL into the repository.

The initial workbook Rev 0.2 import was applied to the connected live register on 16 December 2026 and verified against the source plan: 13 staff, 105 training records, 3 correction flags (3 missing completion dates, 1 missing provider) and 80 records without expiry. Source lineage resolves all 13 staff and 105 training records to real register IDs. The workbook remains a draft for review; importing it does not create training claims, link accounts or mark incomplete certificates as completed.

## WHS monitoring submission alignment

The WHS monitoring dashboard reads saved whs_forms submissions as well as separate First Aid checks and retained legacy WHS record sources. Saved-form statuses are not inferred from legacy approval flags: submitted and ready_for_review are in review; reviewed, actioned, archived and legacy approved are reviewed / closed. This label does not mean a compliance pass; the separate saved audit outcome remains authoritative.

The status breakdown and per-person counts use the same status mapping as the summary and review queue. Submitted forms and First Aid checks have distinct totals. A clear First Aid check is recorded without an action, not falsely marked approved; a check with restock/corrective actions remains in the review queue until the saved record is corrected. Admin-only print controls open the exact saved submission or First Aid record.

Recording, closing or reconciling a saved audit broadcasts a refresh event for the monitoring dashboard. The dashboard also refreshes when an already-open page regains focus/visibility, and the manual Refresh control remains available. Failed refreshes never display stale totals as current. Existing authentication, resource permissions, staff notifications and audit decisions are preserved.
