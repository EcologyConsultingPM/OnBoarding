# Deliverable-driven ecological QA — next-phase specification

Aaron chose to finish the current seven-step setup, embedded Project Tracker QA and portfolio readability update on 10 December 2026. This specification records the next phase. The deliverable-driven model described below is not implemented by the current release.

The complete supplied checklist is retained unchanged in `EC_QA_Deliverable_Model_Next_Phase_Source.txt`. It contains the detailed activity wording, proposed fields, dropdowns and supporting forms. Quoted statutory and technical claims in that source need checking against current official requirements before a live library is approved.

## Project deliverables generate the QA plan

Use the existing project deliverables to build the baseline QA plan during setup. A project may have several deliverables, including multiple instances of the same type. QA setup remains after Schedule. The Project Manager and Overseeing Senior Ecologist confirm the project scope and additional triggers, then review and authorise the generated plan before it becomes the live checklist.

The model has three layers: shared core project controls, deliverable-specific checks, and conditional technical or regulatory checks. A report selection must not automatically decide that an unselected regulatory requirement is irrelevant.

## Deliverables and service coverage

The library should cover BDAR, FFA, REF, Stage 1 BOSTA assessment and memorandum of advice, ecological constraints/preliminary assessment, pre-clearing survey and report, clearing supervision, post-clearing inspection/compliance report, general and targeted surveys, biodiversity/vegetation management plans, BBAMP and technical/advisory memoranda.

Additional selectable services include ecological due diligence/property assessment, vegetation/habitat mapping, targeted threatened flora surveys, targeted threatened fauna surveys, aquatic/riparian assessment, ecological monitoring, fauna handling/relocation/unexpected fauna, restoration/revegetation advice, bushfire/vegetation-clearing/asset-protection advice, and specialist/peer review. Test of Significance and BAM-C verification also need explicit supported selection or trigger pathways.

Retain the term BOSTA. Confirm the intended expansion and Stage 1 service scope before approving its template; do not invent an acronym expansion.

## Shared controls and separate output acceptance

Generate establishment, scope, personnel, document control and close-out once per project. Share desktop research, field planning and data validation only where their scope and evidence genuinely support the linked deliverables. A QA component may link to several deliverable instances without duplicating its completion record.

Retain separate technical review and final issue approval for each deliverable. Shared project approval must not imply that an individual BDAR, FFA, REF or clearing report has been checked or approved. Fieldwork plans remain specific to survey scope, controlled version, person and activity.

Independent project controls include GIS/spatial deliverables, technical data/calculations, specialist/subcontractor outputs and client amendments/revised deliverables. Revised outputs retain the superseded version and require assessment of impacted checks, fresh review and required approval.

## Scope-specific triggers

Confirm BAM applicability, SAII, scientific licence, animal handling/ethics, accredited assessor involvement, GIS, subcontractors, clearing, aquatic work and targeted threatened-species surveys. Trigger decisions require an explicit pending, applicable or reasoned not-triggered finding, with the authorised decision-maker and date retained.

The mandatory establishment assessment still considers regulatory, accreditation and licensing requirements. Filtering cannot silently waive legal, licence, animal ethics, accreditation or approval obligations. A generic report-type choice cannot automatically authorise N/A. Current named reviewers, delegated approvers and evidence remain required where applicable.

## Master component and project record fields

Each master component needs a stable ID, name, category, applicable deliverable types, trigger conditions, required/conditional classification, acceptance criteria, evidence requirements, suggested responsible/reviewer roles, approval authority, hold-point status, dependencies and component revision.

Each project instance links the component revision to its project and deliverable instances. Retain applicability and N/A findings, actual responsible/reviewer/approver identities, assignment and due dates, completion/submission/review/amendment/resubmission/approval timestamps, priority, current workflow state, exact evidence versions, comments and audit history.

Suggested dropdowns in the supplied source are requirements to assess, not currently supported workflow actions. New outcomes such as conditional approval, deferral or escalation need defined server transitions, authority, evidence and gate consequences before being exposed. Do not add an unrestricted status selector.

## Controlled implementation in the existing app

Extend the existing GitHub/Vercel/Supabase application rather than introduce disconnected forms or a second portal. The current 251-control Stage 00–10 catalogue, saved versions, independent signing, controlled plans, private notifications and audit records are the starting point. Decide how versioned deliverable instances and their components coexist with that catalogue before changing live state.

Changes to deliverables or triggers must produce a reviewed plan revision. They must retain prior evidence, decisions and links, identify affected acceptance and reopen the relevant hold points. Template updates must not silently rewrite an already reviewed project plan. Authorisation of the generated plan is separate from G0 commencement and later fieldwork/final issue decisions.

The 26 proposed supporting forms should become views or exports over the common records where useful, not 26 disconnected mandatory navigation steps. Evidence remains traceable to the exact document or dataset checked. Approval history must show who checked which version, the findings, amendments and verified close-out.

No next-phase migration, generated checklist, trigger automation, supporting form or deliverable-specific approval is included in the current update. Implementation and technical validation of this model are deferred.
