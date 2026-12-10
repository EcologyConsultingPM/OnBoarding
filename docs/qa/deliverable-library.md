# Deliverable QA component library

`lib/qa/deliverable-catalogue.json` is the source-linked library for version `EC-DQA-2026-12-10.1`. It contains 22 services, 14 trigger topics and 831 criteria. This file is catalogue data, not an authorised project plan or a replacement for the current Stage 00–10 catalogue.

## Rebuild and verify

Run from the repository root:

```sh
python3 scripts/build_deliverable_catalogue.py
python3 scripts/build_deliverable_catalogue.py --check
```

The builder reads the complete [supplied master](EC_QA_Deliverable_Model_Next_Phase_Source.txt) and uses explicit section, role, applicability and hold-point maps. It uses only the Python standard library. It writes only the JSON catalogue; `--check` writes nothing. Output is UTF-8, two-space-indented JSON with a final newline and no generation timestamp.

The controlled master has 3,247 lines. Its SHA-256 is `bd05d01c0dd3cc3cad02449d6819d9f9b60e3d664ee450a60c8fde512b96d9fa`. The builder checks the original bytes before parsing and fails if they change. It preserves the master's CRLF bytes and final-line form by never writing that file. A source change requires reviewed mappings and a new catalogue version.

`--check` verifies the schema, unique IDs, service coverage, source order, criterion counts, trigger references and exact wording. It also requires byte-identical regeneration. The build prints category, classification, section and hold-point counts.

## JSON contract

The top-level object contains only `version`, `services`, `triggers` and `components`.

Each service contains `id`, `title`, `aliases`, `sourceLines` and `requiresScopeConfirmation`. IDs are uppercase snake codes. Titles retain the exact source heading text after its numerical enumeration. Source ranges are inclusive, one-based ranges from the service heading to its final nonblank criterion or mandatory-evidence paragraph. BOSTA alone has `requiresScopeConfirmation: true`.

Each trigger contains `id` and `title`. The IDs are `bam`, `saii`, `scientific_licence`, `animal_ethics`, `accredited_assessor`, `gis`, `subcontractors`, `clearing`, `aquatic`, `targeted_surveys`, `fieldwork`, `technical_data`, `revised_outputs` and `test_of_significance`.

Every component contains these fields:

| Field | Contract |
| --- | --- |
| `id` | Section prefix and three-digit source-order ordinal, such as `A1.001`, `B01.001` or `D1.001` |
| `title`, `name`, `acceptanceCriteria` | The same exact source criterion, including punctuation |
| `category` | `shared`, `deliverable` or `conditional` |
| `deliverableTypes` | Canonical service IDs; only shared A controls use `["*"]` |
| `triggerConditions` | Relevant trigger IDs; an empty array can still require a scope decision |
| `classification` | `required` or `conditional` |
| `evidenceRequirements` | `["Controlled document or dataset version and evidence of this check."]` |
| `responsibleRole`, `reviewerRole` | Suggested roles from explicit metadata maps, not actual assigned identities |
| `approvalAuthority` | `Overseeing Senior Ecologist or authorised delegated approver` |
| `holdPoint` | Proposed library hold-point boolean, not a live engine gate |
| `dependencies`, `revision` | `[]` and `"1"` |
| `sourceLines` | `[n, n]`, identifying the exact criterion line |

Headings, QA classifications, technical-authority notes, the BOSTA terminology note and mandatory-evidence paragraphs are context, not additional criteria. Parts E–G and the later implementation discussion inform the design but are not duplicated as checklist tasks. The master retains their full text.

## Source coverage

The catalogue stores the following service headings exactly. B01–B22 retain the original service numbers, including the ten services under Part C.

| Prefix | Canonical service ID | Source lines | Criteria |
| --- | --- | --- | ---: |
| B01 | BDAR | 388–779 | 125 |
| B02 | FFA | 781–996 | 68 |
| B03 | REF | 998–1217 | 70 |
| B04 | BOSTA | 1219–1348 | 40 |
| B05 | ECOLOGICAL_CONSTRAINTS | 1350–1448 | 31 |
| B06 | PRE_CLEARING | 1450–1614 | 52 |
| B07 | CLEARING_SUPERVISION | 1616–1747 | 42 |
| B08 | POST_CLEARING | 1749–1825 | 24 |
| B09 | GENERAL_TARGETED_SURVEYS | 1827–1909 | 26 |
| B10 | BIODIVERSITY_MANAGEMENT | 1911–2002 | 29 |
| B11 | BBAMP | 2004–2095 | 29 |
| B12 | MEMO | 2097–2170 | 23 |
| B13 | DUE_DILIGENCE | 2175–2207 | 11 |
| B14 | VEGETATION_HABITAT_MAPPING | 2209–2244 | 12 |
| B15 | TARGETED_FLORA | 2246–2281 | 12 |
| B16 | TARGETED_FAUNA | 2283–2321 | 13 |
| B17 | AQUATIC_RIPARIAN | 2323–2358 | 12 |
| B18 | ECOLOGICAL_MONITORING | 2360–2398 | 13 |
| B19 | FAUNA_HANDLING | 2400–2435 | 12 |
| B20 | HABITAT_RESTORATION | 2437–2469 | 11 |
| B21 | BUSHFIRE_CLEARING_ADVICE | 2471–2503 | 11 |
| B22 | SPECIALIST_PEER_REVIEW | 2505–2540 | 12 |

Service criteria total 678. Shared A controls total 111: A1 27, A2 18, A3 10, A4 19, A5 15, A6 13 and A7 9. Independent D controls total 42: D1 13, D2 9, D3 10 and D4 10. The categories are 111 shared, 597 deliverable and 123 conditional components. Classification totals are 675 required and 156 conditional. There are 61 proposed hold points.

Known code aliases from `lib/ecologicalWbs.js` are `FFA_REF` → `REF`, `PCA` → `PRE_CLEARING` and `VMP` → `BIODIVERSITY_MANAGEMENT`. `BOS` is not asserted to mean BOSTA. `SBDAR`, `BAR_BSUD` and `PMP` are not silently mapped to different supplied services.

## Applicability and independent technical paths

A1–A3 remain required, including scope-driven role, legal, licence, ethics and accreditation screening. Trigger annotations on these controls identify topics to assess; an absent or negative trigger does not remove the required assessment. Detailed work may be conditional after that assessment. A conditional classification is not an N/A finding.

A4 is shared and conditional on `fieldwork`. A5 is classified item by item. General traceability, storage, file/version control, missing-information follow-up, completeness and traceable corrections remain required. Field records are fieldwork-scoped. Specialist records, scientific licence/BAM-C records and animal ethics records have their corresponding scope topics. Technical validation requires assessment of the actual dataset, including desktop data.

D1–D4 are independent conditional components linked to every canonical service, not four extra services. D1 uses `gis`; D2 uses `technical_data`; D3 uses `subcontractors`; D4 uses `revised_outputs`. Independent controls remain available regardless of the selected report type.

BAM-C verification has an explicit `bam` pathway through `B01.092`–`B01.105` (source 677–716), linked across all services. These criteria remain required in the BDAR baseline. Other outputs retain the family when BAM is applicable or pending; a reasoned negative decision omits it only outside BDAR. Source wording referring to a BDAR remains unchanged and requires the Senior Ecologist's scope review when no BDAR is produced. No 23rd service is invented.

Test of Significance has the explicit `test_of_significance` pathway through `B02.042`–`B02.052` (source 915–945). These conditional criteria link to all 22 services. Their governing source context is line 912. The generated plan retains the reasoned applicability decision for Senior Ecologist review.

SAII screening remains required at A2 source line 176 and within BDAR at source line 634. Detailed SAII checks are conditional on `saii`. Generic detailed criteria link across services; BDAR-specific reporting retains its BDAR linkage.

## Decisions before live use

The [implementation handover](deliverable-qa-next-phase.md) describes pending, applicable and reasoned not-triggered decisions with named decision-makers and dates. Conditional multi-topic checks are omitted only when all their topics are explicitly not triggered. Required screening is never suppressed.

BOSTA's expansion is not invented. Each Stage 1 output requires its actual scope confirmation, consistent with source line 1222. The builder supplies data only; runtime generation, trigger decisions and authorisation are implemented by the separate QA engine and workspace.

Shared A6 review/issue controls govern the project process. Each deliverable instance still needs its own technical review and final issue approval. In particular, the BBAMP source checklist has periodic technical review but no separate final-approval criterion; the specification's per-output approval requirement still applies. No invented criterion is added to fill that source gap.

Roles and hold points are library metadata. Named personnel, delegation, independent review, controlled evidence versions and approved plan revisions belong to project records. Actual statutory and technical applicability remains a project-specific professional decision. The additional SQL extension is prepared and tested locally, not applied; production activation remains separate.

## Runtime scope decisions

The implementation extends the initial metadata inventory with explicit `technical_data`, `revised_outputs` and `test_of_significance` decisions, bringing the total to 14 triggers. D2 and D4 use these scope decisions. Test of Significance criteria B02.042–B02.052 have their own cross-service trigger pathway. Required screening and required BDAR BAM-C criteria are never suppressed by trigger filtering. A conditional check is omitted only when every linked trigger is explicitly not triggered; the Senior Ecologist reviews the retained decisions before authorisation. B-section checks remain specific to each output instance. Shared A/D records link the applicable outputs without duplicated completion.

Source wording is unchanged. These are internal QA scope decisions, not automatic determinations of statutory applicability. The existing 251 project controls remain retained and conservatively enforced alongside the generated plan.
