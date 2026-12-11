# Ecology Consulting — project QA dashboard specification

**Status:** Draft for internal approval and implementation. **Date:** 10 December 2026. **Location:** Project Operations → Projects → selected project → Internal QA.

Every project needs its own internal QA record, with a portfolio view in Project Operations. Task completion, technical review and delegated approval must remain separate events. Stage 00 must be approved before technical delivery starts. Fieldwork release and final report issue require their own approval gates.

The confirmed source is EcologyConsultingPM/OnBoarding on GitHub, linked to the on-boarding project in the Ecology Consulting Vercel team. Supabase manages the existing data. The upgrade is prepared in a separate development workspace; production data and deployment remain unchanged during development. Existing training, quizzes, resources, WHS, forms, reports, project trackers and timesheet access must be preserved.

## Placement and navigation

Project Operations should contain a **Project QA overview** covering all authorised projects. Each project should contain an **Internal QA** tab alongside its activities, budget, documents, team and communications. Staff should also have a **My QA tasks** panel in their existing portal. This panel must show their assigned work, reviews, approvals and fieldwork acknowledgements without exposing unrelated projects or restricted commercial details.

The project tab should offer seven views: Dashboard, Stage explorer, Review and approval queue, Fieldwork readiness, Evidence and references, Issues and changes, and Audit history. A project calendar should be available from the dashboard and the existing project planner.

## Corporate visual design

Use the original Ecology Consulting logo and Quicksand typography from the supplied corporate templates. The core palette is Ecology Green `#3B7438`, Ecology Blue `#4197D0`, Earth `#A87C4F` and Slate `#44546A`. Use pale green section bands, restrained white cards and dark teal headings, consistent with the SOP and SWMS references.

Use green for approved, blue for active, amber for pending or amendments, and red for blocking issues. Always pair colour with a written status and icon. Do not use the lighter corporate blue for small text on white unless contrast has been checked. Keep dense task content in expandable sections rather than putting every task on the dashboard. Support desktop tables and mobile task cards.

## Project dashboard

The header shows project number, project name, client, primary external contact, Project Manager, Overseeing Senior Ecologist, project type and current approved QA-template version. Links to the project folder, DASH record, Teams channel and timesheet appear only where the user has permission. Display **Not linked** rather than inventing integration status.

A summary strip shows accepted task completion, mandatory tasks outstanding, overdue tasks, pending reviews, pending approvals, outstanding staff acknowledgements and blocking issues. A separate gate strip shows G0, G1, G2, G3, G4 and GF. Each gate displays its prerequisites, reviewer, approver, due date and decision timestamp. **Ready for approval** is different from **Approved**.

The main area contains the expandable stage explorer. The right-hand panel contains the user's next actions, key dates and recent audit activity. A portfolio manager can filter by project, client, Project Manager, Senior Ecologist, gate, due date and QA risk. Counts are computed from project records, never copied from illustrative Mogo examples.

The calendar includes kick-off meetings, client meetings, survey windows, review and approval deadlines, project milestones, invoicing milestones and staff availability conflicts. Company-wide tender dates, policy reviews, staff meetings, financial audits and BAS dates remain in their owning calendars and appear as authorised overlays. Do not hard-code tax or statutory due dates; use approved source records. Staff leave is shown as availability, not private leave reasons.

## Stage hierarchy

Use the later detailed hierarchy in the supplied requirements, not the earlier ten-stage illustration. There are eleven stage records:

| Stage | Title | Gate relationship |
| --- | --- | --- |
| 00 | Project establishment and mobilisation | G0 authorises commencement of Stage 01 |
| 01 | Project initiation and requirements review | Confirms scope and requirements before plan release |
| 02 | Fieldwork planning and methodology development | G1 authorises fieldwork after plan approval and readiness |
| 03 | Fieldwork implementation and supervision | Requires G1 for each applicable survey event |
| 04 | Field data submission and completeness | Supplies the complete data package for validation |
| 05 | Specialist and subcontractor QA | Starts during planning; accepted outputs feed G2 |
| 06 | Technical data review and validation | G2 accepts survey data for assessment |
| 07 | GIS and spatial data QA | Required spatial component of G3 |
| 08 | BAM-C and biodiversity assessment QA | G3 accepts assessment inputs and calculations |
| 09 | BDAR preparation and independent technical review | G4 accepts the reviewed draft |
| 10 | Final verification, certification and document control | GF authorises final issue; submission and archive follow |

Stage 00 has seven sections: system registration; client contacts; governance and personnel; commercial establishment; scheduling and resources; communications; commencement authorisation. The system must record SharePoint and DASH setup, a unique consistent project number, an external contact's name and email, an assigned Overseeing Senior Ecologist, accepted proposal, budgets and work activities, invoice status, key dates, team roles, Teams setup and the client introduction email.

Stage 02 has eight sections: desktop research; regulatory and technical references; survey methodology; plan preparation; technical review; personnel briefing and acknowledgement; readiness and mobilisation; fieldwork release. Staff acknowledgements are individual records for each person, assigned activity and controlled plan/methodology version.

The accompanying QA task catalogue is a proposed seed dataset. Preserve its source task IDs. Controls added to prose-only sections are labelled as added controls. The implementation maps it to a project-scoped versioned QA workspace through the authenticated server engine. Its original JSON remains a catalogue, not a direct database import of completed work.

## Task detail and standard fields

Selecting a task opens a detail drawer with its requirement, acceptance criteria, ownership, evidence, review comments and audit trail. The default view should answer: what must be done, who is doing it, when it is due, who will review it, who will approve it, and what is still missing.

| Field group | Required fields |
| --- | --- |
| Identity | Project ID, project number, template/version ID, stage, section, task ID, task title, description, mandatory/conditional setting |
| Applicability | Applicable, proposed N/A or approved N/A; reason; authoriser; timestamp; affected legal/contractual requirement |
| Allocation | Responsible user, supporting users, reviewer user, approver user, assigned timestamp, delegation reference |
| Dates | Planned start, due date, work-completed timestamp, review-completed timestamp, approval timestamp, closure timestamp |
| Requirements | Acceptance criteria, prerequisite tasks/gates, technical reference links, required evidence types |
| Evidence | File/link ID, document version, author, upload timestamp, checksum where supported, storage location, access classification |
| Review | Review cycle number, checklist outcome, comment references, changes required, reviewer decision, decision timestamp |
| Approval | Decision, approving user, authority scope, declaration, approved evidence snapshot/version, timestamp |
| Exceptions | Issue IDs, severity, resolution, verification, permitted limitations, authorised N/A records |
| Audit | Actor, action, previous/new value, timestamp, project/task/version links, correlation ID |

Capture dates automatically from authenticated server actions. Do not allow typed names or manually entered historical dates to replace a current approval. Imported historical records must be labelled as migrated evidence, with provenance and separate verification.

Stage 00 uses a requirement response of **Yes**, **No**, **Pending** or **N/A**. This is separate from workflow state. A Yes response means the work has evidence; it does not automatically mean it has been reviewed or approved. N/A remains outstanding until authorised.

## Role separation and delegated authority

Administrators configure templates, project access and allowed role types. A Project Manager allocates named people to tasks, reviews and approvals within their authority. The Overseeing Senior Ecologist confirms technical suitability and competence. A reviewer completes the technical review. A delegated approver makes the acceptance decision. The accredited assessor performs applicable BAM certification. Commercial verification is performed by the authorised commercial manager.

For a mandatory gate or critical technical deliverable, the responsible person, reviewer and approver must be different named users. One person may hold different project roles, but cannot perform conflicting actions on the same gate. The accredited assessor can be the final delegated approver where authorised, provided the preparer and independent reviewer remain separate people. If staffing is insufficient, allocate another competent reviewer or approver; do not allow an administrator to bypass independence.

Delegations must record project or organisation scope, permitted stage/gate, competence requirements, effective dates, delegating authority and delegate acceptance. An expired or revoked delegation prevents a new decision. Reassignment records a reason and retains earlier actions. Existing approvals are retained with their historical authority; material scope or evidence changes require fresh review and approval.

Admin access alone must not grant technical signing rights. Staff cannot approve on another person's behalf. External specialists can submit assigned evidence but cannot view the whole project unless expressly granted access. Internal QA comments and financial records must not appear in client views by default.

## Workflow and gate rules

The task workflow is **Not started → Assigned → In progress → Submitted for review → Review in progress → Awaiting approval → Approved → Closed**. A reviewer can set **Amendments required**, after which the responsible person submits a new review cycle as **Resubmitted**. Tasks without a separate approval requirement can close only after their configured verification requirements are satisfied. Approved N/A is a separate disposition, not a completion shortcut.

Submission requires the responsible user's completed work declaration, required evidence, task acceptance criteria and linked controlled versions. Review requires the allocated reviewer, recorded findings and a decision. Approval requires the allocated approver, valid delegation, completed review, closed blocking comments and all gate prerequisites. Closing requires retention of the accepted record. A project's QA progress is calculated from accepted/closed applicable tasks, not drafts or unreviewed ticks.

G0 blocks commencement of Stage 01. G1 has two linked decisions: technical acceptance of the plan, followed by authorisation to mobilise once all personnel acknowledgements and readiness checks are satisfied. This avoids asking staff to acknowledge an unapproved plan. G2 requires the Stage 04 data handover and applicable Stage 05 specialist acceptance. G3 requires both the spatial checks in Stage 07 and the applicable Stage 08 checks. G4 requires independent report review and verified comment close-out. GF requires all prior applicable gates, final evidence reconciliation and the required assessor certification.

Report submission is an action after GF, not a prerequisite for GF. Track **Approved for issue**, **Certified**, **Submitted** and **Archived** separately. Certification does not imply acceptance by the external decision maker. For non-BAM deliverables, BAM-C and accredited-assessor certification can be authorised N/A; final technical release remains mandatory.

Allow planning, specialist engagement and provisional report drafting in parallel where dependencies permit. Do not allow unvalidated provisional material to be represented as approved. Scope changes, additional fieldwork or material evidence changes reopen the affected gates and invalidate downstream acceptance where impacted.

A gate should use this server-side predicate:

```text
can_approve = authorised_named_approver
  AND delegation_current_and_in_scope
  AND preparer_reviewer_approver_independence_satisfied
  AND mandatory_prerequisites_accepted
  AND required_evidence_present_and_version_locked
  AND allocated_review_completed_for_current_version
  AND blocking_comments_and_issues_verified_closed
  AND required_acknowledgements_and_competencies_current
  AND all_NA_dispositions_authorised
```

Persist the approval, evidence snapshot and audit event in one transaction. Re-check the predicate at the moment of approval, not only when rendering a button. Reject stale-version actions with a clear reason and never overwrite a newer decision.

## Evidence, technical references and fieldwork readiness

The evidence register retains original field records, photographs, GPS tracks, survey sheets, specialist reports, GIS outputs, BAM-C records and report versions. Corrections must link to the original and explain who changed what and why. Review records must identify the exact evidence version checked.

The technical reference register captures title, authority, version, publication/effective date, relevant clause, survey type, file/URL, date accessed and reviewer. Each methodology links to the applicable reference, not just an unstructured general reading list. Reference changes trigger an impact review rather than automatically changing historical approved plans.

Fieldwork readiness displays the approved plan version, assigned people and activities, competency checks, WHS/SWMS acknowledgements, access and permits, equipment, devices, emergency/journey arrangements and outstanding clarification questions. Acknowledgement records include identity, issue timestamp, acknowledgement timestamp, activity, methodology version, declaration and supervisor confirmation where required.

Any material plan revision reissues acknowledgement tasks to affected personnel. Late-added staff must complete the same checks. Each survey event has its own dates, personnel, release record, deviations and data handover. No one is marked cleared for an activity merely because they acknowledged a different activity or a superseded plan.

## Automatic updates and notifications

Implement these as application-native events and scheduled backend jobs in the existing app, not detached sandbox processes or a new Manus reminder workflow. Save the primary change first, commit the audit event and publish an event/outbox entry. Update the project dashboard, portfolio roll-up, My QA tasks, planner and review queue from the same source records.

| Event | Required system response |
| --- | --- |
| Project created | Show an unsaved QA instance; the first authorised configuration save activates persistence and gate protection |
| Task/review/approval allocated | Notify the named person; update their queue and authorised calendar |
| Work submitted or resubmitted | Notify the reviewer with the current evidence version |
| Review accepted | Notify the approver; display remaining approval blockers |
| Amendments requested | Notify the responsible person with comment IDs and due date |
| Gate decision recorded | Refresh affected views and notify the authorised team |
| Plan or methodology materially revised | Flag impacted gates; issue fresh acknowledgements; notify affected personnel |
| Staff allocated to field event | Create competency and acknowledgement requirements |
| Due date crossed | Notify the owner and escalate to the Project Manager/Senior Ecologist using approved rules |
| Issue raised/reopened | Update risk and gate blockers; notify accountable personnel |
| Integration or backup failure | Display failure/staleness and an error code in Portal Management |

Notifications need an inbox, delivery state, read state, retries and deduplication. Email/Teams messages should contain minimal project data and a permission-checked link. Notification failure must not erase a saved task or fabricate approval. Define overdue-job timezone as Australia/Sydney and handle daylight saving; preserve timestamps in UTC.

## External systems and retained portal functions

SharePoint is the project evidence location where configured; DASH is a project setup/reference check; Teams is the authorised project communication channel; the accounting system supplies invoice raised/issued/paid status if a supported connector exists. If a connector is unavailable, use a manual evidence record with verifier and verification date. Distinguish **Connected**, **Manual evidence**, **Not configured**, **Sync pending**, **Failed** and **Stale**.

Invoice raised, issued and paid are separate fields. Payment blocks commencement only when the contract requires it. A client introduction email is recorded by sent-message evidence or a verified connector result; preparing a draft is not evidence of sending.

Keep the existing timesheet link at https://staff.ecologyconsulting.au/. Treat this as a link until an authorised data integration is confirmed. Do not claim automatic timesheet synchronisation from a hyperlink. Preserve training modules, quizzes and resources, and link competencies to validated training completion. Keep staff leave and training/equipment request forms, WHS access and the existing BOSTA Stage 1 memo generator in their current domains. The WHS Gap Analysis Assessment remains a Tier 2 report option in the reports dashboard; adding QA must not remove or reclassify it.

## Backup status and system logs

Portal Management must show the status of the daily backup covering all portal databases and stored evidence objects. Proposed defaults are a nightly application-owned backup, a warning when the latest successful backup is older than 24 hours, and a monthly recorded restore test. Management must approve retention, recovery-point and recovery-time targets before production activation.

Record backup ID, start/end time, source scope, database/object-store consistency point, destination, encryption state, checksum/manifest result, retention expiry, last successful backup, latest restore-test result and any error code. Backups must include approvals, audit records, document versions and notification/integration states. Store copies independently of the live environment. A file-link register is not a backup of the linked files.

System logs must show severity, timestamp, project/entity reference, component, error code, correlation ID, sanitised message, owner and resolution status. Do not log passwords, tokens, sensitive species coordinates or unnecessary personal information. Use distinct example code namespaces such as `QA_EVIDENCE_MISSING`, `QA_ROLE_CONFLICT`, `QA_DELEGATION_EXPIRED`, `QA_STALE_VERSION`, `INT_SYNC_FAILED` and `BKP_JOB_FAILED`; map them to the application's actual logging scheme during implementation.

No backup or external synchronisation is represented as active until configured and tested. A failed backup must not show a green successful status merely because the scheduler fired.

## Proposed records and service boundaries

Extend the existing data model rather than creating an isolated second project database. Likely records are QA template/version, project QA instance, stage/section/task, project role assignment, delegation, evidence/document version, technical reference, review cycle/comment, approval decision, gate prerequisite, staff activity acknowledgement, field event, issue/corrective action, audit event, notification/outbox and integration/backup run.

All project-scoped records require a project identifier and permission checks. Each mutation must authorise the user on the server. Templates are versioned and published by authorised administrators. Existing projects remain on their approved template until an assessed migration is accepted. Adding a mandatory task to a published template must not silently overwrite historical project approvals.

Suggested services are task allocation/submission, review decision, approval decision, acknowledgement, evidence upload/versioning, gate evaluation, audit export, portfolio aggregation and operational-status retrieval. Exact API names and database migrations depend on the existing repository.

## Acceptance criteria for the app upgrade

1. Every authorised project has an Internal QA tab and appears in the portfolio view; unrelated users cannot access its records through either UI or API.
2. Stage 00 prevents technical commencement when the project number, named Senior Ecologist, required setup, work activities, dates or communications are missing.
3. An owner can submit work but cannot complete their own mandatory review or approval. Admin privilege alone cannot bypass this rule.
4. An allocated reviewer can request amendments; each resubmission retains previous comments and versions. Only the valid delegated approver can approve.
5. Missing evidence, unresolved blocking comments, expired delegation and stale document versions reject approval server-side with an actionable error.
6. Fieldwork release fails if any assigned person lacks the current activity-specific acknowledgement, competency confirmation or required safety readiness.
7. A material plan revision creates a new version, reopens affected controls and requires new acknowledgement from affected personnel.
8. G3 cannot approve until both GIS and applicable BAM-C verification are accepted. Final release cannot approve before required gates and certification.
9. Final issue, certification, submission receipt and archive are distinct states and dates; an external acceptance status is never inferred from internal approval.
10. Authorised N/A requires a reason and an appropriate approver. Statutory or contractual requirements cannot be removed by an ordinary checkbox.
11. Progress, queues, calendar entries and notifications update from the same committed change; duplicate delivery does not create duplicate tasks or decisions.
12. SharePoint, DASH, Teams, accounting and timesheet status is labelled accurately; manual evidence is not shown as a verified live connector.
13. Daily backup status includes a successful run and evidence scope; a restore test demonstrates recoverability. Failures show error codes and an owner.
14. Existing portal training, quizzes, resources, WHS, forms, reports, project trackers and timesheet access remain functional.
15. The dashboard is usable on mobile, keyboard navigable and readable without relying on colour. Exports include evidence references, named decisions and audit history.

## Implementation handover

The source and existing project model have been identified. Prepare an isolated GitHub development branch and additive Supabase migration, then map this design and the task catalogue onto the current Next.js codebase. Implement and test the role/gate service before enabling approval controls in production. Import existing records as unverified historical evidence where appropriate; do not manufacture retrospective sign-offs.

Approve the corporate procedure, named delegations, template applicability rules and backup policy before production release. Pilot one current BDAR project and one simpler non-BAM project. Record actual results against the acceptance criteria before making the new module available across projects.

## Implemented release scope

The accompanying release handover identifies the implemented controls and the four reviewed additive migrations. QA evidence uses controlled HTTPS links; binary uploads and live SharePoint, DASH, accounting, Teams and training integrations are not part of this source change. Existing calendars retain their owning records, with QA due-date reminders added without duplicated capacity hours. The existing daily health job adds deduplicated private overdue reminders in Australia/Sydney. Current G0/G1 and final receipt/archive controls protect generic source transitions; QA-enabled schedule and linked activity changes share one atomic transaction. Production installation, retained backup verification and real project allocation remain controlled release actions.
