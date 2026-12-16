import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { FIRST_AID_INVENTORY, firstAidKitClassLabel } from "../lib/firstAidKitChecks.mjs";

const root = process.cwd();
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");
const component = read("components/FirstAidKitChecks.js");
const route = read("app/api/first-aid-kit-checks/route.js");
const sql = read("sql/2026-09-16-first-aid-kit-checks.sql");
const forwardSql = read("sql/2026-12-16-first-aid-kit-check-register.sql");
const checks = [
  ["component fixes bearer interpolation", component, 'Authorization: `Bearer ${session?.access_token || ""}`'],
  ["component sends idempotency key", component, '"Idempotency-Key": idempotencyKey'],
  ["component conditionally selects all three kits", component, "const [selected, setSelected]"],
  ["component captures kit numbers", component, "Kit number (Kit {code})"],
  ["component captures check type and next due date", component, "Next check due — 180 days from check"],
  ["component captures checker name and position", component, "Checked by — full name"],
  ["component generates controlled inventory refs", component, "INVENTORIES[code].map((item, index)"],
  ["component provides batch N/A and physical condition checkbox", component, "batch_not_applicable"],
  ["component displays the physical-condition question", component, "Is the item still in good condition?"],
  ["component makes the next date read-only", component, 'type="date" readOnly value={nextDue}'],
  ["component includes the first-kit-unused option", component, "First kit has not been used since last check"],
  ["component includes all four specified outcomes", component, "Failed — kit removed from service"],
  ["component generates actions only for defects", component, "const rows = defects.map((defect)"],
  ["component records automatic replacement summary", component, "items_need_replacing: firstAidKitNeedsReplacing"],
  ["component integrates SignaturePad", component, 'import SignaturePad from "./SignaturePad"'],
  ["component has print/save PDF control", component, "Print / Save PDF"],
  ["component provides accessible error role", component, 'role="alert"'],
  ["component provides touch-sized check targets", component, "min-height:52px"],
  ["route enforces staff.forms authorization", route, '"staff.forms"'],
  ["route permits admins through WHS authorization", route, '"admin.whs"'],
  ["route limits staff GET to own checks", route, '.eq("checked_by", access.user.id)'],
  ["route limits payload bytes", route, "MAX_REQUEST_BYTES"],
  ["route validates controlled inventories", route, "canonical"],
  ["route validates actions for defective items", route, "needs a restock or removal action"],
  ["route uses idempotency key", route, "idempotency_key"],
  ["route handles idempotency conflict", route, '"23505"'],
  ["route makes notifications non-fatal", route, "First aid kit notification failed"],
  ["route uses valid root portal notification href", route, 'href: "/?portal=admin&area=whsmonitor"'],
  ["migration persists Rev 1 fields", sql, "selected_kits jsonb"],
  ["forward migration adds controlled inventory revision", forwardSql, "inventory_revision integer not null default 1"],
  ["forward migration enforces exact 180-day next date", forwardSql, "next_check_due = check_date + 180"],
  ["forward migration creates automatic register", forwardSql, "public.first_aid_kit_check_register"],
  ["register is service-only", forwardSql, "grant select on public.first_aid_kit_check_register to service_role"],
  ["migration creates idempotency unique index", sql, "first_aid_kit_checks_submitter_idempotency_key"],
  ["migration enables RLS", sql, "enable row level security"],
  ["migration protects staff records", sql, "checked_by = auth.uid() or is_admin()"],
];

let failures = 0;
for (const [label, source, expected] of checks) {
  const passed = source.includes(expected);
  console.log(`${passed ? "PASS" : "FAIL"}  ${label}`);
  if (!passed) failures += 1;
}
for (const [label, code, length, ref, name] of [["Kit A", "A", 54, "A54", "AEROWOUND™ BPC Wound Dressing"], ["Kit B", "B", 23, "B23", "Emergency First Aid Information Booklet"], ["Kit C", "C", 5, "C5", "Snake and Spider Bite Guide"]]) {
  assert.equal(FIRST_AID_INVENTORY[code].length, length);
  assert.equal(FIRST_AID_INVENTORY[code].at(-1).ref, ref);
  assert.equal(FIRST_AID_INVENTORY[code].at(-1).name, name);
  assert(firstAidKitClassLabel(code).includes(code));
  assert(route.includes("items.length !== canonical[kit.kit].length"), "The API must validate the complete shared inventory.");
  console.log(`PASS  shared controlled ${label} inventory`);
}
if (component.includes("Bearer \\${session")) {
  console.log("FAIL  component does not retain escaped bearer interpolation");
  failures += 1;
} else {
  console.log("PASS  component does not retain escaped bearer interpolation");
}
if (failures) process.exitCode = 1;
