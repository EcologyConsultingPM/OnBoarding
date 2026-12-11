#!/usr/bin/env python3
"""Build the next-phase QA library from the byte-pinned supplied master.

No network, LLM, runtime engine or database is involved. Only the catalogue is
written. Source wording, order and one-based line references are preserved.
"""
from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "docs/qa/EC_QA_Deliverable_Model_Next_Phase_Source.txt"
OUTPUT = ROOT / "lib/qa/deliverable-catalogue.json"
VERSION = "EC-DQA-2026-12-10.1"
SOURCE_SHA256 = "bd05d01c0dd3cc3cad02449d6819d9f9b60e3d664ee450a60c8fde512b96d9fa"
AUTHORITY = "Overseeing Senior Ecologist or authorised delegated approver"
EVIDENCE = "Controlled document or dataset version and evidence of this check."
PM = "Project Manager"
ECOLOGIST = "Project Ecologist or lead author"
SENIOR = "Overseeing Senior Ecologist"
REVIEWER = "Appropriately experienced technical reviewer"
FIELD = "Field Lead"
GIS = "GIS personnel"
GIS_REVIEWER = "GIS reviewer"
ASSESSOR = "Accredited BAM Assessor"

# Each tuple is: component prefix, canonical service ID (None for A/D), exact
# heading text without its enumeration, inclusive source range, criterion
# count, suggested responsible role, suggested reviewer role. Bounds include
# a service's introductory metadata and mandatory evidence paragraph, if any.
SECTIONS = (
    ("A1", None, "Project establishment and scope", 47, 127, 27, PM, SENIOR),
    ("A2", None, "Legislative, regulatory and approval requirements", 129, 182, 18, PM, SENIOR),
    ("A3", None, "Personnel and competency", 184, 213, 10, PM, SENIOR),
    ("A4", None, "Fieldwork planning and authorisation", 215, 271, 19, FIELD, REVIEWER),
    ("A5", None, "Data management and technical records", 273, 317, 15, ECOLOGIST, REVIEWER),
    ("A6", None, "Technical review and approval", 319, 357, 13, ECOLOGIST, REVIEWER),
    ("A7", None, "Project close-out", 359, 385, 9, PM, SENIOR),
    ("B01", "BDAR", "Biodiversity Development Assessment Report (BDAR)", 388, 779, 125, ASSESSOR, "Overseeing Senior Ecologist and appropriately experienced technical reviewer"),
    ("B02", "FFA", "Flora and Fauna Assessment (FFA)", 781, 996, 68, ECOLOGIST, REVIEWER),
    ("B03", "REF", "Review of Environmental Factors (REF)", 998, 1217, 70, ECOLOGIST, REVIEWER),
    ("B04", "BOSTA", "Stage 1 BOSTA Assessment and Memorandum of Advice", 1219, 1348, 40, ECOLOGIST, REVIEWER),
    ("B05", "ECOLOGICAL_CONSTRAINTS", "Ecological Constraints Assessment / Preliminary Ecological Assessment", 1350, 1448, 31, ECOLOGIST, REVIEWER),
    ("B06", "PRE_CLEARING", "Pre-clearing Survey and Report", 1450, 1614, 52, FIELD, REVIEWER),
    ("B07", "CLEARING_SUPERVISION", "Clearing Supervision and Ecological Monitoring During Clearing", 1616, 1747, 42, FIELD, REVIEWER),
    ("B08", "POST_CLEARING", "Post-clearing Inspection and Compliance Report", 1749, 1825, 24, ECOLOGIST, REVIEWER),
    ("B09", "GENERAL_TARGETED_SURVEYS", "Stage 1 Flora and Fauna / Targeted Survey Reports", 1827, 1909, 26, FIELD, REVIEWER),
    ("B10", "BIODIVERSITY_MANAGEMENT", "Biodiversity Management Plan / Vegetation Management Plan", 1911, 2002, 29, ECOLOGIST, REVIEWER),
    ("B11", "BBAMP", "Bird and Bat Adaptive Management Program (BBAMP)", 2004, 2095, 29, ECOLOGIST, REVIEWER),
    ("B12", "MEMO", "Memorandum of Advice / Technical Advisory Letter", 2097, 2170, 23, ECOLOGIST, REVIEWER),
    ("B13", "DUE_DILIGENCE", "Ecological Due Diligence / Property Assessment", 2175, 2207, 11, ECOLOGIST, REVIEWER),
    ("B14", "VEGETATION_HABITAT_MAPPING", "Vegetation and Habitat Mapping", 2209, 2244, 12, GIS, GIS_REVIEWER),
    ("B15", "TARGETED_FLORA", "Targeted Threatened Flora Surveys", 2246, 2281, 12, FIELD, REVIEWER),
    ("B16", "TARGETED_FAUNA", "Targeted Threatened Fauna Surveys", 2283, 2321, 13, FIELD, REVIEWER),
    ("B17", "AQUATIC_RIPARIAN", "Aquatic Ecology / Riparian Assessment", 2323, 2358, 12, ECOLOGIST, REVIEWER),
    ("B18", "ECOLOGICAL_MONITORING", "Ecological Monitoring Programs and Reports", 2360, 2398, 13, ECOLOGIST, REVIEWER),
    ("B19", "FAUNA_HANDLING", "Fauna Handling, Relocation and Unexpected Fauna Services", 2400, 2435, 12, "Authorised fauna handler", REVIEWER),
    ("B20", "HABITAT_RESTORATION", "Habitat Restoration / Revegetation Advice", 2437, 2469, 11, ECOLOGIST, REVIEWER),
    ("B21", "BUSHFIRE_CLEARING_ADVICE", "Bushfire, Vegetation Clearing and Asset Protection Advice", 2471, 2503, 11, ECOLOGIST, REVIEWER),
    ("B22", "SPECIALIST_PEER_REVIEW", "Specialist Technical Reviews and Peer Reviews", 2505, 2540, 12, "Specialist technical reviewer", SENIOR),
    ("D1", None, "GIS and spatial deliverables", 2545, 2583, 13, GIS, GIS_REVIEWER),
    ("D2", None, "Technical data and calculations", 2585, 2611, 9, ECOLOGIST, REVIEWER),
    ("D3", None, "Specialist and subcontractor deliverables", 2613, 2642, 10, "Specialist or subcontractor", REVIEWER),
    ("D4", None, "Client amendments and revised deliverables", 2644, 2673, 10, ECOLOGIST, REVIEWER),
)
SERVICE_IDS = tuple(s[1] for s in SECTIONS if s[1] is not None)
# Known equivalent codes from lib/ecologicalWbs.js. BOS, SBDAR, BAR_BSUD and
# PMP are not asserted to be equivalent to a supplied service heading.
ALIASES = {"REF": ["FFA_REF"], "PRE_CLEARING": ["PCA"], "BIODIVERSITY_MANAGEMENT": ["VMP"]}
TRIGGERS = (
    ("bam", "BAM applies"),
    ("saii", "SAII identified"),
    ("scientific_licence", "Scientific licence applies"),
    ("animal_ethics", "Animal handling or animal ethics requirements"),
    ("accredited_assessor", "Accredited assessor required"),
    ("gis", "GIS deliverable required"),
    ("subcontractors", "Specialist or subcontractor output required"),
    ("clearing", "Clearing involved"),
    ("aquatic", "Waterway or aquatic work"),
    ("targeted_surveys", "Targeted threatened species survey"),
    ("fieldwork", "Fieldwork required"),
    ("technical_data", "Technical data or calculations required"),
    ("revised_outputs", "Client amendments or revised deliverables"),
    ("test_of_significance", "Test of Significance required"),
)
TRIGGER_IDS = tuple(t[0] for t in TRIGGERS)

# Non-criterion context is explicitly excluded, never paraphrased into tasks.
CONTEXT_LINES = frozenset({
    389, 391, 393, 779, 782, 912, 996, 999, 1217,
    1220, 1222, 1348, 1351, 1451, 1614, 1617, 1750,
    1828, 1912, 2005, 2098,
})
SUBHEADING = re.compile(r"^(\d{1,2})\.\d+ .+$")

# Section-level defaults are explicit. All A controls remain shared once per
# project, even when their classification is conditional. D controls apply
# across all 22 service IDs rather than inventing independent service types.
SECTION_CONDITIONS = {
    "A4": ("fieldwork",),
    "D1": ("gis",),
    "D2": ("technical_data",),  # Explicit scope decision, separate from fieldwork.
    "D3": ("subcontractors",),
    "D4": ("revised_outputs",),  # Explicit amendment/revision scope decision.
}

# These whole-service topics describe intrinsic scope. They do not change a
# service's required baseline into a conditional or trigger-only checklist.
SERVICE_TRIGGER_TOPICS = {
    "B06": ("clearing",),
    "B07": ("clearing",),
    "B08": ("clearing",),
    "B14": ("gis",),
    "B15": ("targeted_surveys",),
    "B16": ("targeted_surveys",),
    "B17": ("aquatic",),
    "B19": ("animal_ethics",),
}

# Per-line conditional activities. An empty tuple means a documented scope
# decision is needed but the contract has no matching named trigger. These
# are not automatic N/A decisions. Screening in A1/A2/A3 is always required.
CONDITIONAL_LINES = {
    275: ("fieldwork",), 278: ("fieldwork",), 281: ("fieldwork",),
    284: ("fieldwork",), 287: ("fieldwork", "gis"),
    299: ("subcontractors",), 308: (),
    314: ("scientific_licence", "bam"), 317: ("animal_ethics",),
    327: (), 348: ("accredited_assessor",),
    364: (), 367: ("subcontractors",), 382: (),
    476: (), 507: ("animal_ethics",), 537: ("subcontractors",),
    637: ("saii",), 640: ("saii",), 643: ("saii",), 646: ("saii",),
    649: ("saii",), 652: ("saii",), 655: ("saii",), 658: ("saii",),
    661: ("saii",), 664: ("saii",), 667: ("saii",), 670: ("saii",),
    673: ("saii",), 747: ("saii",),
    866: (), 872: ("gis",), 909: (),
    915: (), 918: (), 921: (), 924: (), 927: (), 930: (),
    933: (), 936: (), 939: (), 942: (), 945: (), 979: (),
    1037: ("fieldwork",), 1086: (), 1111: ("aquatic",),
    1117: (), 1129: (), 1132: (),
    1260: (), 1272: (), 1275: (),
    1405: ("fieldwork",), 1408: ("fieldwork",), 1411: ("fieldwork",),
    1414: ("fieldwork",), 1417: ("fieldwork",),
    1504: (), 1507: (), 1513: (),
    1535: ("animal_ethics", "scientific_licence"),
    1541: ("animal_ethics", "scientific_licence"), 1556: (),
    1664: (), 1673: ("animal_ethics",), 1676: (), 1679: (),
    1685: (), 1688: ("aquatic",),
    1704: (), 1707: (), 1710: (), 1713: (), 1716: (),
    1719: (), 1722: (), 1725: (),
    1760: ("subcontractors",), 1788: (),
    1888: (), 1947: (), 1953: (), 2058: (), 2064: (),
    2117: ("fieldwork",), 2198: ("fieldwork",),
    2220: ("fieldwork",), 2340: (), 2420: (),
    2460: (), 2497: (), 2525: (),
}

# Trigger topics on mandatory checks are descriptive metadata, NOT an
# instruction to suppress them. In particular, mandatory requirement
# establishment and BDAR BAM-C checks remain required.
REQUIRED_TRIGGER_LINES = {
    85: ("fieldwork",), 88: ("gis",), 91: ("subcontractors",),
    94: ("accredited_assessor",), 97: ("scientific_licence",),
    100: ("animal_ethics",),
    146: ("aquatic",), 155: ("scientific_licence",),
    161: ("animal_ethics",), 164: ("accredited_assessor",),
    170: ("bam",), 176: ("saii",),
    189: ("targeted_surveys",), 195: ("scientific_licence",),
    198: ("animal_ethics",), 201: ("accredited_assessor",),
    204: ("subcontractors",),
    406: ("bam",), 427: ("accredited_assessor",),
    430: ("accredited_assessor",), 433: ("accredited_assessor",),
    489: ("bam",), 504: ("scientific_licence",),
    510: ("targeted_surveys",), 634: ("saii",),
    677: ("bam",), 680: ("bam",), 683: ("bam",),
    686: ("bam",), 689: ("bam",), 692: ("bam",),
    695: ("bam",), 698: ("bam",), 701: ("bam",),
    704: ("bam",), 707: ("bam",), 710: ("bam",),
    713: ("bam", "scientific_licence"), 716: ("bam",),
    771: ("accredited_assessor",), 774: ("accredited_assessor",),
    897: ("aquatic",), 1055: ("aquatic",), 1080: ("aquatic",),
    1151: ("clearing",),
    1532: ("animal_ethics",), 1538: ("scientific_licence", "animal_ethics"),
    1853: ("scientific_licence", "animal_ethics"),
    2036: ("scientific_licence", "animal_ethics"),
    2266: ("scientific_licence",), 2300: ("animal_ethics",),
    2303: ("scientific_licence",),
    2405: ("scientific_licence",), 2408: ("animal_ethics",),
}

# Generic SAII, BAM-C verification and Test of Significance criteria have
# cross-service pathways. BAM-C remains required for BDAR; other outputs
# require the explicitly reasoned BAM trigger, reviewed in the QA plan.
CROSS_SERVICE_LINES = frozenset({
    637, 640, 643, 646, 649, 652, 655, 658, 661, 664, 667, 673,
    677, 680, 683, 686, 689, 692, 695, 698, 701, 704, 707, 710, 713, 716,
    915, 918, 921, 924, 927, 930, 933, 936, 939, 942, 945,
})

# Proposed library hold points, not live engine gates. Review/release criteria
# are specified by source line, not inferred from words such as "approved".
HOLD_POINT_LINES = frozenset({
    127, 253, 259, 268, 271, 342, 345, 348, 354, 385,
    673, 771, 774, 777, 945, 991, 994,
    1212, 1215, 1281, 1343, 1346, 1448,
    1535, 1538, 1572, 1578, 1581, 1609,
    1648, 1704, 1725, 1747, 1822, 1825, 1906, 1909,
    1996, 1999, 2002, 2092, 2167, 2207, 2241, 2281,
    2321, 2358, 2398, 2405, 2408, 2411, 2414, 2435,
    2469, 2503, 2540, 2583, 2611, 2642, 2664, 2673,
})

# Explicit role adjustments where the activity is itself technical review.
REVIEW_ACTIVITY_LINES = frozenset({
    253, 327, 342, 673, 945, 991, 1212, 1281, 1343, 1448,
    1609, 1747, 1822, 1906, 1999, 2064, 2092, 2207,
    2281, 2321, 2358, 2398, 2435, 2469, 2503,
    2636, 2664,
})
ROLE_OVERRIDES = {
    127: (PM, SENIOR), 271: (PM, SENIOR),
    348: (ASSESSOR, SENIOR), 354: (PM, SENIOR),
    771: (ASSESSOR, SENIOR), 774: (ASSESSOR, SENIOR),
    1581: ("Authorised clearing commencement decision-maker", SENIOR),
    1704: (FIELD, SENIOR),
    2241: (GIS_REVIEWER, SENIOR), 2583: (GIS_REVIEWER, SENIOR),
}
COMPONENT_KEYS = frozenset({
    "id", "title", "name", "category", "deliverableTypes", "triggerConditions",
    "classification", "acceptanceCriteria", "evidenceRequirements",
    "responsibleRole", "reviewerRole", "approvalAuthority", "holdPoint",
    "dependencies", "revision", "sourceLines",
})
SERVICE_KEYS = frozenset({"id", "title", "aliases", "sourceLines", "requiresScopeConfirmation"})


def read_source() -> list[str]:
    raw = SOURCE.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    if digest != SOURCE_SHA256:
        raise ValueError(f"Source bytes differ from the controlled master: {digest}; expected {SOURCE_SHA256}. Review mappings and issue a new library version.")
    lines = raw.decode("utf-8").splitlines()
    if len(lines) != 3247:
        raise ValueError(f"Expected 3247 source lines; received {len(lines)}")
    return lines


def criterion_lines(section: tuple, lines: list[str]) -> list[int]:
    prefix, service_id, title, start, end, expected, *_ = section
    enumeration = str(int(prefix[1:])) if service_id else prefix
    if lines[start - 1] != f"{enumeration}. {title}":
        raise ValueError(f"Heading mismatch at line {start}: {prefix}")
    result = []
    for number in range(start + 1, end + 1):
        text = lines[number - 1]
        if not text or number in CONTEXT_LINES:
            continue
        if SUBHEADING.fullmatch(text):
            if not service_id or text.split(".", 1)[0] != enumeration:
                raise ValueError(f"Unexpected subsection at line {number}")
            continue
        result.append(number)
    if len(result) != expected:
        raise ValueError(f"{prefix}: expected {expected} criteria; received {len(result)}")
    return result


def build_catalogue(lines: list[str]) -> dict:
    services = []
    components = []
    for section in SECTIONS:
        prefix, service_id, title, start, end, _, owner, reviewer = section
        if service_id:
            services.append({
                "id": service_id,
                "title": title,
                "aliases": ALIASES.get(service_id, []),
                "sourceLines": [start, end],
                "requiresScopeConfirmation": service_id == "BOSTA",
            })
        for ordinal, number in enumerate(criterion_lines(section, lines), 1):
            text = lines[number - 1]
            conditions = REQUIRED_TRIGGER_LINES.get(number, SERVICE_TRIGGER_TOPICS.get(prefix, ()))
            conditional = prefix in SECTION_CONDITIONS or number in CONDITIONAL_LINES
            if prefix in SECTION_CONDITIONS:
                conditions = SECTION_CONDITIONS[prefix]
            if number in CONDITIONAL_LINES:
                conditions = CONDITIONAL_LINES[number]
            category = "shared" if prefix.startswith("A") else "deliverable"
            if prefix.startswith("D") or (service_id and conditional):
                category = "conditional"
            types = ["*"] if prefix.startswith("A") else ([service_id] if service_id else list(SERVICE_IDS))
            if number in CROSS_SERVICE_LINES:
                types = list(SERVICE_IDS)
            if number in {915, 918, 921, 924, 927, 930, 933, 936, 939, 942, 945}:
                conditions = ("test_of_significance",)
                conditional = True
            responsible, technical_reviewer = owner, reviewer
            if number in REVIEW_ACTIVITY_LINES:
                responsible, technical_reviewer = REVIEWER, SENIOR
            if number in ROLE_OVERRIDES:
                responsible, technical_reviewer = ROLE_OVERRIDES[number]
            components.append({
                "id": f"{prefix}.{ordinal:03d}",
                "title": text,
                "name": text,
                "category": category,
                "deliverableTypes": types,
                "triggerConditions": list(conditions),
                "classification": "conditional" if conditional else "required",
                "acceptanceCriteria": text,
                "evidenceRequirements": [EVIDENCE],
                "responsibleRole": responsible,
                "reviewerRole": technical_reviewer,
                "approvalAuthority": AUTHORITY,
                "holdPoint": number in HOLD_POINT_LINES,
                "dependencies": [],
                "revision": "1",
                "sourceLines": [number, number],
            })
    result = {"version": VERSION, "services": services,
              "triggers": [{"id": identifier, "title": title} for identifier, title in TRIGGERS],
              "components": components}
    validate_catalogue(result, lines)
    return result


def validate_catalogue(catalogue: dict, lines: list[str]) -> None:
    def require(condition: bool, message: str) -> None:
        if not condition:
            raise ValueError(message)

    require(set(catalogue) == {"version", "services", "triggers", "components"}, "Invalid top-level schema")
    require(catalogue["version"] == VERSION, "Incorrect catalogue version")
    services = catalogue["services"]
    require(len(services) == 22, "Expected 22 services")
    require([s["id"] for s in services] == list(SERVICE_IDS), "Canonical service inventory/order differs")
    require(len(set(SERVICE_IDS)) == 22, "Duplicate canonical service IDs")
    aliases = []
    for service, section in zip(services, (s for s in SECTIONS if s[1])):
        require(set(service) == SERVICE_KEYS, f"Invalid service schema: {service.get('id')}")
        require(re.fullmatch(r"[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*", service["id"]) is not None, "Invalid service ID")
        require(service["title"] == section[2], "Service title differs from source heading")
        require(service["sourceLines"] == list(section[3:5]), "Invalid service source range")
        require(type(service["requiresScopeConfirmation"]) is bool, "Scope-confirmation flag must be boolean")
        require(service["requiresScopeConfirmation"] == (service["id"] == "BOSTA"), "BOSTA scope confirmation must be required")
        require(service["aliases"] == ALIASES.get(service["id"], []), "Uncontrolled alias mapping")
        aliases.extend(service["aliases"])
    require(len(aliases) == len(set(aliases)) and not set(aliases).intersection(SERVICE_IDS), "Alias collision")
    require(catalogue["triggers"] == [{"id": i, "title": t} for i, t in TRIGGERS], "Trigger inventory differs")
    components = catalogue["components"]
    expected_lines = [n for section in SECTIONS for n in criterion_lines(section, lines)]
    require(len(components) == 831, "Expected 831 exact-source criteria")
    require(len({c["id"] for c in components}) == len(components), "Duplicate component ID")
    require([c["sourceLines"][0] for c in components] == expected_lines, "Criterion coverage/order differs from source")
    require(len(set(expected_lines)) == len(expected_lines), "Duplicate source criterion")
    mapped_lines = set(CONDITIONAL_LINES) | set(REQUIRED_TRIGGER_LINES) | set(CROSS_SERVICE_LINES) | set(HOLD_POINT_LINES) | set(REVIEW_ACTIVITY_LINES) | set(ROLE_OVERRIDES)
    require(mapped_lines <= set(expected_lines), f"Metadata targets a non-criterion line: {sorted(mapped_lines - set(expected_lines))}")
    require(not set(CONDITIONAL_LINES).intersection(REQUIRED_TRIGGER_LINES), "Conflicting conditional/required metadata")
    used_triggers = set()
    for section in SECTIONS:
        expected = [f"{section[0]}.{i:03d}" for i in range(1, section[5] + 1)]
        require([c["id"] for c in components if c["id"].split(".")[0] == section[0]] == expected, f"Unstable component sequence: {section[0]}")
    for component in components:
        identifier = component["id"]
        require(set(component) == COMPONENT_KEYS, f"Invalid component schema: {identifier}")
        start, end = component["sourceLines"]
        require(start == end and 1 <= start <= len(lines), f"Invalid criterion source range: {identifier}")
        criterion = lines[start - 1]
        require(component["title"] == component["name"] == component["acceptanceCriteria"] == criterion, f"Non-exact source criterion: {identifier}")
        require(component["category"] in {"shared", "deliverable", "conditional"}, f"Invalid category: {identifier}")
        require(component["classification"] in {"required", "conditional"}, f"Invalid classification: {identifier}")
        require(bool(component["deliverableTypes"]), f"Missing deliverable linkage: {identifier}")
        require(len(component["deliverableTypes"]) == len(set(component["deliverableTypes"])), f"Duplicate deliverable linkage: {identifier}")
        require(set(component["deliverableTypes"]) <= set(SERVICE_IDS) | {"*"}, f"Unknown deliverable type: {identifier}")
        require((component["deliverableTypes"] == ["*"]) == identifier.startswith("A"), f"Wildcard reserved for shared A controls: {identifier}")
        require((component["category"] == "shared") == identifier.startswith("A"), f"Incorrect shared category: {identifier}")
        require(set(component["triggerConditions"]) <= set(TRIGGER_IDS), f"Unknown trigger: {identifier}")
        require(len(component["triggerConditions"]) == len(set(component["triggerConditions"])), f"Duplicate trigger: {identifier}")
        used_triggers.update(component["triggerConditions"])
        require(component["evidenceRequirements"] == [EVIDENCE], f"Invalid evidence contract: {identifier}")
        require(component["approvalAuthority"] == AUTHORITY, f"Invalid approval authority: {identifier}")
        require(type(component["holdPoint"]) is bool, f"Invalid hold-point flag: {identifier}")
        require(component["dependencies"] == [] and component["revision"] == "1", f"Invalid dependencies/revision: {identifier}")
        require(all(isinstance(component[k], str) and component[k] for k in ("responsibleRole", "reviewerRole")), f"Missing suggested roles: {identifier}")
        if identifier.startswith(("A1.", "A2.", "A3.")):
            require(component["classification"] == "required", f"Mandatory establishment screening was exempted: {identifier}")
        if identifier.startswith("A4."):
            require(component["classification"] == "conditional" and component["triggerConditions"] == ["fieldwork"], "A4 must be fieldwork-scoped")
        if identifier.startswith("D"):
            require(component["category"] == "conditional" and component["deliverableTypes"] == list(SERVICE_IDS), f"Independent D control is report-restricted: {identifier}")
    require(used_triggers == set(TRIGGER_IDS), "A defined trigger has no mapped components")
    require(all(c["classification"] == "required" for c in components if 677 <= c["sourceLines"][0] <= 716), "BDAR BAM-C baseline must remain required")
    require(all(c["classification"] == "required" for c in components if c["sourceLines"][0] in {290, 293, 296, 302, 305, 311}), "A5 general data controls must remain required")


def serialize(catalogue: dict) -> bytes:
    return (json.dumps(catalogue, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def report(catalogue: dict) -> dict:
    components = catalogue["components"]
    return {
        "version": VERSION,
        "sourceSha256": SOURCE_SHA256,
        "sourceLines": 3247,
        "services": len(catalogue["services"]),
        "triggers": len(catalogue["triggers"]),
        "components": len(components),
        "bySection": dict(Counter(c["id"].split(".")[0] for c in components)),
        "byCategory": dict(Counter(c["category"] for c in components)),
        "byClassification": dict(Counter(c["classification"] for c in components)),
        "holdPoints": sum(c["holdPoint"] for c in components),
        "exactSourceCriteria": True,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify catalogue schema, exact source linkage and byte-identical regeneration without writing any files")
    args = parser.parse_args()
    try:
        lines = read_source()
        catalogue = build_catalogue(lines)
        data = serialize(catalogue)
        if args.check:
            if not OUTPUT.is_file():
                raise ValueError(f"Catalogue does not exist: {OUTPUT}")
            existing = OUTPUT.read_bytes()
            validate_catalogue(json.loads(existing), lines)
            if existing != data:
                raise ValueError("Catalogue differs from deterministic source regeneration; rebuild it")
        else:
            OUTPUT.parent.mkdir(parents=True, exist_ok=True)
            OUTPUT.write_bytes(data)
        print(json.dumps(report(catalogue), ensure_ascii=False, indent=2))
        print("Verified existing catalogue." if args.check else f"Wrote {OUTPUT}")
        return 0
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f"Catalogue build failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
