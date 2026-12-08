# WHS & EC blank form master catalogue — implementation notes

## What this change provides

In Admin > WHS & Compliance > EC WHS & Forms, the catalogue sits above the unchanged Staff Induction Checklist. It lists all eleven WHS forms in `FORM_SCHEMAS` and opens a fresh blank print/Save as PDF copy using the same existing renderer as the staff hub. Its source mapping helps locate the actual online implementation. Form card code and revision are presented only as existing labels, not verified approval evidence. Related PDFs and the office HTML are separate reference documents, not online form masters. No new files are uploaded and no existing form source, staff submission, or draft is written.

The catalogue endpoint is read-only. Each request validates the Supabase session via the existing `requireSession`, requires the server's admin decision and `admin.whs` visibility, rejects users marked inactive/deleted or banned in the returned user object, and sends `private, no-store`. No POST, PATCH or DELETE handler exists. Catalogue data is limited to application definitions and source metadata; it does not read `whs_forms` or individual assessments. Current blank print output exists in the staff application already and is not a protected administrative document. A new, unmapped WHS form appears with printing disabled until it is deliberately inventoried and checked.

Existing portal authorization conventions apply: `requireSession` includes protected-primary-administrator fallback, and `requirePortalResource` has its existing defaults if the visibility table is absent. The `staff_directory_active` flag lives in user metadata; it is an additional deny check, not a trusted or sufficient account-revocation control. Disable/revoke authentication and remove appropriate admin grants using the established administrative process; do not rely on this flag alone. No production account, RLS, schema or data state was inspected or changed.

## Actual blank implementation inventory

| Staff form | Online / blank source | Notes |
|---|---|---|
| Daily Risk Assessment | `components/DailyRiskAssessmentForm.js` | Toolbox Talk PDF is a separate related reference. |
| Psychosocial Self Risk Assessment | `components/PsychosocialSelfRiskAssessment.js` | Blank contains no individual assessment. |
| Journey management plan | `lib/formSchemas.js`, `components/StaffForms.js` | Schema-driven. |
| Pre-Mobilisation Checklist | `components/PreMobilisationChecklistForm.js`, `lib/preMobilisationChecklist.js` | Older vehicle checklist PDF is a legacy reference. |
| Site-specific ERP | `lib/formSchemas.js`, `components/StaffForms.js` | ERP PDF is a separate related reference. |
| Incident Report | `lib/formSchemas.js`, `components/StaffForms.js` | Schema-driven. |
| Office Risk Assessment | `components/OfficeRiskAssessmentForm.js`, `lib/officeRiskChecklist.js` | Related HTML is a separate reference. |
| Job Safety Analysis | `lib/formSchemas.js`, `components/StaffForms.js` | General Field Surveys JSA PDF is not the individual blank online JSA. |
| First Aid Kit Checks | `components/FirstAidKitChecks.js` | Blank includes the three kit inventories; kit PDFs are separate references. |
| Generic SWMS — Ecological Field Surveys | `components/GeneralEcologicalSwmsForm.js`, `lib/generalEcologicalSwmsTemplate.js` | Base blank export; no selected activity addendum. |
| Biological Hazard and Hotspot Register | `components/BiologicalHazardForm.js`, `lib/biologicalHazardRegister.js` | The existing staff card says `REV 1 DRAFT`. This is a pre-existing staff-visible implementation, not proof of approval; verify status and resolve before claiming all staff forms are approved. |

Common blank renderer: `components/BlankWhsFormPrint.js`. These paths identify main sources, not an exhaustive dependency or validation inventory. Staff submissions and storage use separate per-form APIs and validation; do not change them through a file upload or catalogue metadata.

## Not implemented / release requirements

There is no editable master, uploaded replacement, saved revision history, approval workflow, publication, or automatic synchronization of changes to staff. No interface claims otherwise. This read-only partial catalogue does not remediate or establish approval of pre-existing staff forms. In particular, the biological DRAFT label must be investigated; a separate decision is required before changing or disabling an existing operational staff form. Existing source labels and printed text are not evidence of approval.

To implement safe authoring, first inventory and safety-review each form's source and all submission/validation/print dependencies. Agree on supported editable content and the approver role. Design additive, server-authorized draft and immutable snapshot/version storage with concurrency checks, audit history, atomic publication, restricted direct DB/storage writes, and retained previous published versions; use staging migrations only after approval. Staff list, view, print, submit and APIs must read an explicitly approved snapshot and enforce approval server-side. Bespoke forms need per-form integration or a validated structured engine; arbitrary PDF/DOCX revisions cannot automatically change React UI or server validation. Preserve old submission payloads and render them against their historic form version, define compatibility for in-progress drafts, and test authorized rollback and conflicting saves. Safety reviewers must verify blank output and approved content, including dependencies and activity-specific SWMS addenda. Test actual auth, deactivated accounts, resource visibility and direct storage in staging, including the existing portal's primary-admin and missing-visibility-schema behavior, before release.

## Verification in isolated worktree

- `node scripts/check_whs_master_catalogue.mjs` — catalogue inventory, unmapped-future-form fail-closed behavior, mocked route authorization, inactivity/resource denial, no-store and read-only methods.
- `python3 scripts/check_whs_master_catalogue_browser.py` — isolated Next fixture, synthetic auth, actual tab/API, eleven entries, representative blank popups, induction retained and mobile width.
- `npm run test:whs-print` — existing blank-induction, SWMS, and completed-print regression checks.
- `python3 scripts/check_whs_blank_print_20261208_browser.py` — eleven real blank forms exported as PDFs and checked for private draft isolation in a separate offline fixture.
- `npm run build` — passed with placeholder Supabase configuration. No live credentials or production DB were used.

These are fixture tests, not production authorization or approval verification. Integrate the modified `AdminWhsGovernance.js` carefully with any simultaneous work in that file; rerun the checks and obtain human safety/approval review. No migration, deployment, commit or push was performed.
