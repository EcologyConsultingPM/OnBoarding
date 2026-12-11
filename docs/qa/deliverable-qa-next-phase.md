# Deliverable-driven ecological QA

The authorised next phase is implemented in the development source. Project deliverables generate a versioned QA plan with shared controls, per-output checks and reasoned scope decisions. The additional SQL migration is prepared and tested locally, but is not applied. Draft PR50 remains separate from production.

The complete supplied checklist remains byte-identical in `EC_QA_Deliverable_Model_Next_Phase_Source.txt`. The component library contains 22 services, 14 trigger topics and 831 exact-source criteria. It extends the saved QA workspace without deleting or filtering the existing 251 Stage 00–10 controls.

## Setup and plan authorisation

QA setup stays at step 6 after Schedule. Review & activate is step 7. The same saved workspace appears under Internal QA after Work activities in the selected Project Tracker.

An administrator or named Project Manager maps each current saved deliverable exactly once. Multiple instances of the same report type remain separate outputs. Generation snapshots their IDs, types, titles and due dates. A changed source blocks further acceptance until a revised plan is generated and authorised.

The named Project Manager submits the plan. The independently named Overseeing Senior Ecologist personally authorises its exact version using an accepted, current `qa-plan` delegation. Pending scope decisions block submission. Component and output acceptance requires the plan's authorisation to remain current.

## Services and independent technical paths

The library retains all 22 service headings from the supplied master, including BDAR, FFA, REF, Stage 1 BOSTA, ecological constraints, clearing services, surveys, management plans, BBAMP, memoranda and specialist advice. Existing project codes are not silently assumed to be equivalent to a different service.

BOSTA retains its name. Each Stage 1 BOSTA output requires its actual scope confirmation; the application does not invent an acronym expansion or wider technical service.

BAM-C verification at source lines 677–716 remains required for BDAR. For other outputs, an applicable or pending `bam` scope decision retains that existing family. A reasoned not-triggered decision omits it only outside BDAR. The Senior Ecologist reviews the recorded scope, including any source wording referring to a BDAR, before authorisation. No 23rd service is invented.

Test of Significance criteria use the explicit `test_of_significance` trigger across services. GIS, technical data, specialist outputs and revisions use `gis`, `technical_data`, `subcontractors` and `revised_outputs` respectively.

## Shared controls and separate acceptance

Shared A controls and independent D controls link the relevant outputs once. B checks remain specific to each output instance. Each output requires its own named preparer, independent reviewer and different delegated approver. Linked components need current exact-version approval before output acceptance.

The model records assignments, due dates, controlled evidence versions, review findings, amendment resolution and independent verification. Approval authority must be accepted, effective, unexpired, unrevoked and in the exact component/output scope. All signatories must remain active project members. Historical decisions stay in the record when current authority changes.

Material evidence, output, scope and governance changes retain prior records, reopen gates and invalidate field-plan readiness. The current implementation conservatively reopens all affected project gates from G0 rather than guessing a narrower impact. Generated-plan authorisation, G0 commencement, field release and final issue remain separate decisions.

## Scope decisions and regulatory consideration

The 14 topics are BAM, SAII, scientific licence, animal ethics, accredited assessor, GIS, subcontractors, clearing, aquatic work, targeted surveys, fieldwork, technical data, revised outputs and Test of Significance. Each topic is pending, applicable or reasoned not triggered. Conditional multi-topic checks are omitted only when all their topics are explicitly not triggered.

Required establishment and regulatory screening stays required. A negative trigger does not waive legal, licence, accreditation or animal-ethics obligations. BDAR and other intrinsically scoped services reject contradictory negative decisions. Actual methods, locations, people, licence conditions and approvals remain project-specific evidence.

## Dashboard, export and activation

The workspace provides generation, submission, personal authorisation, allocation, evidence, independent review/approval and comment close-out. Current records, versions and superseded history remain available. The landscape A4 PDF is a protected current-dashboard snapshot, including draft and blocked states, not an approval action. Staff exports use the staff projection and exclude private personnel readiness declarations and restricted evidence.

`sql/2026-12-10-deliverable-qa.sql` extends the service-only compare-and-swap transaction, locked source and membership checks, append-only audit, atomic notifications, lifecycle gates and overdue reminders. The four earlier QA migrations must not be reapplied. Matching migration installation and application release require separate activation. No live test sign-offs, timesheets or project records were created, and no production merge or promotion was made.

Backup repair remains deferred at Aaron's request. Training, WHS, forms, planning, the external timesheet link and newer governance work are preserved. Proposed supporting forms and extra statuses from the supplied master are not exposed as disconnected forms or unrestricted status editors.
