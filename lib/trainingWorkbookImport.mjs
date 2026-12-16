import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { normaliseRegisterStaff, normaliseTrainingRecord, isRegisterDate, REGISTER_UUID } from "./internalTrainingRegister.js";

const XLSX = createRequire(import.meta.url)("xlsx");
const blank = value => value === undefined || value === null || String(value).trim() === "";
const nameKey = value => String(value).trim().normalize("NFC").toLocaleLowerCase("en-AU");
const hash = value => createHash("sha256").update(value).digest("hex");
const headerKey = value => String(value).replace(/\s+/g, " ").trim().toLocaleLowerCase("en-AU");
function fail(message) { throw new Error(`Training import rejected: ${message}`); }
let normalisedMultilineFields = 0;
function deterministicUuid(value) {
  const bytes = Buffer.from(hash(value).slice(0, 32), "hex");
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function text(value, label, sourceRow, multilineSafe = false) {
  if (blank(value)) return "";
  if (typeof value !== "string") fail(`${label} must be text at source row ${sourceRow}.`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f<>]/.test(value)) fail(`${label} contains unsafe control characters at source row ${sourceRow}.`);
  const result = value.trim();
  if (!multilineSafe) return result;
  if (/\r\n|\r|\n/.test(result)) normalisedMultilineFields += 1;
  return result.replace(/\r\n|\r|\n/g, "; ").trim();
}
function date(value, label, sourceRow) {
  if (blank(value)) return null;
  let result;
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    result = `${String(value.getUTCFullYear()).padStart(4, "0")}-${String(value.getUTCMonth() + 1).padStart(2, "0")}-${String(value.getUTCDate()).padStart(2, "0")}`;
  } else if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed && Number.isInteger(parsed.y) && Number.isInteger(parsed.m) && Number.isInteger(parsed.d)) {
      result = `${String(parsed.y).padStart(4, "0")}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
    }
  } else if (typeof value === "string") {
    result = value.trim();
  }
  if (!isRegisterDate(result)) fail(`${label} is not a valid date at source row ${sourceRow}. Use Excel dates or YYYY-MM-DD.`);
  return result;
}
function rows(sheet, firstRow, headers) {
  const table = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null });
  const actual = table[firstRow - 1] || [];
  for (const [index, header] of headers.entries()) {
    if (headerKey(actual[index]) !== headerKey(header)) fail(`Missing or moved header '${header}' at source row ${firstRow}.`);
  }
  return table.slice(firstRow).map((values, index) => ({ sourceRow: firstRow + index + 1, values }));
}
function requireSheet(workbook, name) {
  const sheet = workbook.Sheets[name];
  if (!sheet) fail(`Missing worksheet '${name}'.`);
  return sheet;
}
function correctionSummary(plan) {
  const fields = { completion_date: 0, training_organisation: 0 };
  for (const row of plan.training) {
    if (!row.values.completion_date) fields.completion_date += 1;
    if (!row.values.training_organisation) fields.training_organisation += 1;
  }
  return {
    staff: plan.staff.length,
    training: plan.training.length,
    needsCorrection: plan.training.filter(row => !row.values.completion_date || !row.values.training_organisation).length,
    correctionFields: fields,
    correctionRows: plan.training.filter(row => !row.values.completion_date || !row.values.training_organisation).map(row => row.sourceRow),
    noExpiry: plan.training.filter(row => !row.values.expiry_date).length,
    multilineFieldsNormalised: normalisedMultilineFields,
  };
}

/** Parse in memory. This function generates a reviewed SQL plan; it never writes live data. */
export function buildTrainingImportPlan(buffer, { sourceName = "EC_Training_and_Competency_Register.xlsx", actorId } = {}) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) fail("Provide a non-empty XLSX file.");
  if (!sourceName || sourceName.includes("\n") || sourceName.length > 150) fail("Provide a valid source filename.");
  if (actorId !== undefined && (typeof actorId !== "string" || !REGISTER_UUID.test(actorId))) fail("Provide a real eligible administrator UUID for audited application.");
  normalisedMultilineFields = 0;
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true, cellFormula: false, cellHTML: false });
  const staffSheet = requireSheet(workbook, "Staff Register");
  const staffSourceRows = rows(staffSheet, 8, ["Staff name", "Position", "Employment type"]);
  const revisionCell = staffSheet.C3?.v;
  const revision = String(revisionCell || "").match(/Rev\s+([0-9]+(?:\.[0-9]+)*)/i)?.[1];
  if (!revision) fail("Staff Register C3 must identify the workbook revision (for example Rev 0.2).");
  const sourceLabel = `${sourceName} Rev ${revision}`;
  const sourceSha256 = hash(buffer);
  const identity = `${sourceSha256}:${sourceLabel}`;
  const staff = [];
  const staffByName = new Map();
  for (const row of staffSourceRows) {
    const [rawName, rawPosition, rawEmployment] = row.values;
    if ([rawName, rawPosition, rawEmployment].every(blank)) continue;
    const employment = { "full-time": "full_time", "part-time": "part_time", casual: "casual" }[headerKey(rawEmployment)];
    if (!employment) fail(`Employment type invalid at Staff Register row ${row.sourceRow}.`);
    const values = { staff_name: text(rawName, "Staff name", row.sourceRow), position: text(rawPosition, "Position", row.sourceRow), employment_type: employment, linked_user_id: null };
    const validated = normaliseRegisterStaff(values);
    if (Object.keys(validated.errors).length) fail(`Staff validation failed at row ${row.sourceRow}: ${Object.keys(validated.errors).join(", ")}.`);
    const key = nameKey(validated.value.staff_name);
    if (staffByName.has(key)) fail(`Duplicate active staff name at Staff Register row ${row.sourceRow}.`);
    const entry = {
      sourceRow: row.sourceRow, sheet: "Staff Register", nameKey: key, values: validated.value,
      mutationKey: deterministicUuid(`${identity}:Staff Register:${row.sourceRow}:staff`),
    };
    staff.push(entry); staffByName.set(key, entry);
  }
  if (!staff.length) fail("The Staff Register has no staff rows.");
  const training = [];
  const signatures = new Set();
  for (const row of rows(requireSheet(workbook, "Training & Competency Register"), 7, ["Staff name", "Category", "Qualification / training", "Training organisation", "Completion date", "Expiry date"])) {
    const [rawStaffName, rawCategory, rawQualification, rawOrganisation, rawCompletion, rawExpiry] = row.values;
    if ([rawStaffName, rawCategory, rawQualification, rawOrganisation, rawCompletion, rawExpiry].every(blank)) continue;
    const staffRecord = staffByName.get(nameKey(rawStaffName));
    if (!staffRecord) fail(`Training row ${row.sourceRow} refers to an unregistered staff name. Add the staff entry first.`);
    // Match the portal category spellings exactly, trimming the workbook's trailing spaces.
    const category = ["Electrical Safety", "Education", "First Aid & CPR", "Rail Corridor", "Traffic Management", "Chemical Application", "General Construction", "Working at Heights", "Confined Spaces", "Snake Handling", "General Wildlife Handling", "Asbestos and Silica", "Other"]
      .find(value => headerKey(value) === headerKey(rawCategory));
    if (!category) fail(`Training category invalid at row ${row.sourceRow}.`);
    const values = {
      staff_id: "00000000-0000-4000-8000-000000000001",
      category,
      qualification: text(rawQualification, "Qualification", row.sourceRow, true),
      training_organisation: text(rawOrganisation, "Training organisation", row.sourceRow, true) || null,
      completion_date: date(rawCompletion, "Completion date", row.sourceRow),
      expiry_date: date(rawExpiry, "Expiry date", row.sourceRow),
    };
    const validated = normaliseTrainingRecord(values);
    if (Object.keys(validated.errors).length) fail(`Training validation failed at row ${row.sourceRow}: ${Object.keys(validated.errors).join(", ")}.`);
    validated.value.staff_id = null; // SQL resolves the newly imported staff ID by canonical name.
    const signature = JSON.stringify([staffRecord.nameKey, validated.value.category, validated.value.qualification, validated.value.training_organisation, validated.value.completion_date, validated.value.expiry_date]);
    if (signatures.has(signature)) fail(`Duplicate training signature at row ${row.sourceRow}; review the source rows before importing.`);
    signatures.add(signature);
    training.push({
      sourceRow: row.sourceRow, sheet: "Training & Competency Register", staffNameKey: staffRecord.nameKey,
      values: validated.value, mutationKey: deterministicUuid(`${identity}:Training & Competency Register:${row.sourceRow}:training`),
    });
  }
  const plan = { formatVersion: 1, sourceName, workbookRevision: `Rev ${revision}`, sourceLabel, sourceSha256, actorId: actorId || null, staff, training };
  plan.summary = correctionSummary(plan);
  return plan;
}

function jsonb(value, tag) {
  const serialised = JSON.stringify(value);
  if (!serialised || serialised.includes(tag)) fail("Unable to safely quote import data.");
  return `${tag}${serialised}${tag}::jsonb`;
}
function literal(value) { return `'${String(value).replace(/'/g, "''")}'`; }
function rowset(records, tag) {
  return jsonb(records.map(row => ({ source_row: row.sourceRow, sheet: row.sheet, name_key: row.staffNameKey || row.nameKey, mutation_key: row.mutationKey, fields: row.values })), tag);
}

/** Generate all-or-nothing SQL using the existing audited service-only RPC. No direct table writes. */
export function trainingImportSql(plan) {
  if (!plan || plan.formatVersion !== 1 || !plan.actorId || !REGISTER_UUID.test(plan.actorId)) fail("Provide a reviewed plan with a real eligible administrator UUID.");
  if (!plan.staff.length || !plan.training.length || !plan.sourceSha256 || !/^[0-9a-f]{64}$/.test(plan.sourceSha256)) fail("Provide a complete import plan.");
  const digest = hash(JSON.stringify({ source: plan.sourceSha256, staff: plan.staff, training: plan.training }));
  const tag = `$ecimport_${digest.slice(0, 20)}$`;
  const dataTag = `$ecdata_${digest.slice(20, 40)}$`;
  if (JSON.stringify(plan).includes(tag) || JSON.stringify(plan).includes(dataTag)) fail("Source data conflicts with SQL quoting.");
  const actor = literal(plan.actorId);
  for (const row of [...plan.staff, ...plan.training]) {
    if (!REGISTER_UUID.test(row.mutationKey)) fail("Invalid mutation key.");
  }
  const staffJson = rowset(plan.staff, dataTag);
  const trainingJson = rowset(plan.training, dataTag);
  return `-- Reviewed training workbook import. Contains private data: never commit this generated SQL.
-- Applies only to completely empty staff/training tables, in one atomic transaction.
begin;
create temporary table training_import_staff (
  name_key text primary key,
  id uuid not null
) on commit drop;
create temporary table training_import_training (
  source_row integer primary key,
  id uuid not null
) on commit drop;
do ${tag}
declare
  source_staff jsonb := ${staffJson};
  source_training jsonb := ${trainingJson};
  imported_count integer;
  row_result jsonb;
  record_id uuid;
begin
  if (select count(*) from public.internal_register_staff) <> 0
    or (select count(*) from public.internal_training_records) <> 0 then
    raise exception 'IMPORT_TARGET_NOT_EMPTY: Review the register before another import.';
  end if;
  for row_result in
    select jsonb_build_object('name_key',r.name_key,'result',public.internal_register_mutate(
      ${actor}::uuid,'staff','create',null,null,r.fields,null,r.mutation_key))
    from jsonb_to_recordset(source_staff) as r(name_key text,mutation_key uuid,fields jsonb)
  loop
    record_id := (row_result->'result'->'row'->>'id')::uuid;
    if record_id is null then raise exception 'IMPORT_STAFF_RESULT_MISSING'; end if;
    insert into training_import_staff(name_key,id) values(row_result->>'name_key',record_id);
  end loop;
  for row_result in
    select jsonb_build_object('source_row',r.source_row,'result',public.internal_register_mutate(
      ${actor}::uuid,'training','create',null,null,
      r.fields || jsonb_build_object('staff_id',s.id::text),null,r.mutation_key))
    from jsonb_to_recordset(source_training) as r(source_row integer,name_key text,mutation_key uuid,fields jsonb)
    join training_import_staff s using(name_key)
  loop
    record_id := (row_result->'result'->'row'->>'id')::uuid;
    if record_id is null then raise exception 'IMPORT_TRAINING_RESULT_MISSING'; end if;
    insert into training_import_training(source_row,id) values((row_result->>'source_row')::integer,record_id);
  end loop;
  select count(*) into imported_count from training_import_staff;
  if imported_count <> ${plan.staff.length} then raise exception 'IMPORT_STAFF_COUNT_MISMATCH'; end if;
  select count(*) into imported_count from training_import_training;
  if imported_count <> ${plan.training.length} then raise exception 'IMPORT_TRAINING_COUNT_MISMATCH'; end if;
  select count(*) into imported_count from public.internal_training_records
    where archived_at is null and (completion_date is null or training_organisation is null);
  if imported_count <> ${plan.summary.needsCorrection} then raise exception 'IMPORT_CORRECTION_COUNT_MISMATCH'; end if;
  insert into public.admin_audit_log(actor_id,action,entity_type,entity_id,resource_key,after_data)
    select ${actor}::uuid,'internal_register_import','training_workbook',
      (select id from training_import_staff order by name_key limit 1),
      'admin.internal_registers.training',
      jsonb_build_object(
        'sourceName',${literal(plan.sourceName)},
        'workbookRevision',${literal(plan.workbookRevision)},
        'sourceSha256',${literal(plan.sourceSha256)},
        'staff',(select jsonb_agg(jsonb_build_object('id',s.id,'sourceSheet',r.sheet,'sourceRow',r.source_row,'mutationKey',r.mutation_key) order by r.source_row)
          from jsonb_to_recordset(source_staff) as r(source_row integer,name_key text,mutation_key uuid,sheet text)
          join training_import_staff s using(name_key)),
        'training',(select jsonb_agg(jsonb_build_object('id',t.id,'sourceSheet',r.sheet,'sourceRow',r.source_row,'mutationKey',r.mutation_key) order by r.source_row)
          from jsonb_to_recordset(source_training) as r(source_row integer,name_key text,mutation_key uuid,sheet text)
          join training_import_training t using(source_row))
      );
end;
${tag};
select jsonb_build_object(
  'staff',(select count(*) from public.internal_register_staff),
  'training',(select count(*) from public.internal_training_records),
  'needsCorrection',(select count(*) from public.internal_training_records where archived_at is null and (completion_date is null or training_organisation is null)),
  'noExpiry',(select count(*) from public.internal_training_records where archived_at is null and expiry_date is null)
) as import_result;
commit;
`;
}
