import { requireSession } from "../../../../lib/serverAuth";
import { isPrimaryAdministrator, requirePortalResource } from "../../../../lib/portalVisibility";
import { STAFF_INDUCTION_TEMPLATE } from "../../../../lib/staffInductionTemplate.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Bump only together with an intentional migration strategy for existing records.
const TEMPLATE_VERSION = "staff-induction-2026-12-v1";
const MAX_BODY_BYTES = 128 * 1024;
const MAX_ANSWERS_BYTES = 100 * 1024;
const COLUMNS = "id, employee_name, position, commencement_date, staff_user_id, template_version, answers, version, created_at, created_by, updated_at, updated_by";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const plainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const length = (value) => [...value].length;

function templateIds() {
  const phases = STAFF_INDUCTION_TEMPLATE?.phases;
  if (!Array.isArray(phases) || phases.length !== 5) throw new Error("Invalid template configuration");
  const items = phases.flatMap((phase) => {
    if (!Array.isArray(phase.sections)) throw new Error("Invalid template configuration");
    return phase.sections.flatMap((section) => {
      if (!Array.isArray(section.items)) throw new Error("Invalid template configuration");
      return section.items;
    });
  });
  const ids = items.map((item) => item?.id);
  if (ids.length !== 54 || ids.some((id) => typeof id !== "string" || !/^[a-z0-9-]{1,150}$/.test(id)) || new Set(ids).size !== ids.length) {
    throw new Error("Invalid template configuration");
  }
  return ids;
}

function privateResponse(response) {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  const vary = headers.get("Vary");
  if (!vary?.split(",").some((value) => value.trim().toLowerCase() === "authorization")) {
    headers.set("Vary", vary ? `${vary}, Authorization` : "Authorization");
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
function json(value, status = 200) { return privateResponse(Response.json(value, { status })); }
function fail(message, status = 400, code) { return json({ error: message, ...(code ? { code } : {}) }, status); }
class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
async function authorised(request) {
  const access = await requireSession(request);
  if (access.error) return { error: privateResponse(access.error) };
  if (!access.isAdmin) return { error: fail("Administrator access is required.", 403) };
  const denied = await requirePortalResource(access, "admin.whs");
  if (denied) return { error: privateResponse(denied) };
  return { access };
}
function dbError(error) {
  const code = error?.code || "";
  if (code === "40001") return fail("This checklist changed since it was loaded. Reload and review before saving.", 409, "VERSION_CONFLICT");
  if (code === "P0002") return fail("Checklist not found.", 404);
  if (code === "42501") return fail("You do not have permission to manage this checklist.", 403);
  if (code === "P0001" && error?.message === "INDUCTION_TEMPLATE_MISMATCH") return fail("This checklist uses a different template version. Contact an administrator before editing.", 409, "TEMPLATE_VERSION_MISMATCH");
  if (["22023", "23514", "22P02", "22007", "22008", "22003"].includes(code)) return fail("The checklist contains invalid data or omits previously saved answers.");
  if (["42P01", "42703", "42883", "PGRST202", "PGRST204", "PGRST205"].includes(code)) {
    return fail("The checklist database migration is not available.", 503, "MIGRATION_PENDING");
  }
  return fail("The server could not complete the checklist request.", 500);
}
async function storageFailure(error, access, operation) {
  const response = dbError(error);
  if (response.status < 500) return response;
  const errorCode = response.status === 503 ? "INDUCTION_MIGRATION_PENDING" : "INDUCTION_STORAGE_ERROR";
  // Record only an error code and operation, never names, answers, URLs or raw errors.
  try {
    if (!access?.admin) throw new Error("No health logger");
    const { error: logError } = await access.admin.from("system_health_runs").insert({
      service_key: "staff_induction", status: "degraded",
      summary: "A staff induction checklist request could not be completed.",
      details: { error_code: errorCode, operation }, checked_at: new Date().toISOString(),
    });
    if (logError) throw new Error("Health log failed");
  } catch { console.error(errorCode, operation); }
  return response;
}
function onlyFields(value, required, optional = []) {
  return plainObject(value) && required.every((key) => own(value, key)) &&
    Object.keys(value).every((key) => required.includes(key) || optional.includes(key));
}
function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (month < 1 || month > 12) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= days[month - 1];
}
function validText(value, max) {
  return typeof value === "string" && length(value) <= max && !/[\u0000-\u001f\u007f]/.test(value);
}
function employeeFields(body) {
  if (!validText(body.employee_name, 160) || !body.employee_name.trim()) throw new InputError("Employee name is required (maximum 160 characters).");
  let position = body.position ?? null;
  if (position !== null && !validText(position, 160)) throw new InputError("Position must be text of at most 160 characters or null.");
  if (position !== null) position = position.trim() || null;
  const date = body.commencement_date ?? null;
  if (date !== null && !validDate(date)) throw new InputError("Commencement date must be a valid YYYY-MM-DD date or null.");
  return { employee_name: body.employee_name.trim(), position, commencement_date: date };
}
function validLink(link) {
  if (link === "") return true;
  if (typeof link !== "string" || length(link) > 2048 || /[\s\u0000-\u001f\u007f]/u.test(link) || !/^https:\/\//i.test(link)) return false;
  try {
    const url = new URL(link);
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password;
  } catch { return false; }
}
function validateAnswers(answers, ids) {
  if (!plainObject(answers) || Object.keys(answers).length > ids.length || new TextEncoder().encode(JSON.stringify(answers)).length > MAX_ANSWERS_BYTES) {
    throw new InputError("Answers must be a checklist object no larger than 100 KB.");
  }
  const allowed = new Set(ids);
  for (const [id, item] of Object.entries(answers)) {
    if (!allowed.has(id) || !onlyFields(item, ["done", "date", "notes", "link"]) || typeof item.done !== "boolean" ||
        !(item.date === null || validDate(item.date)) || typeof item.notes !== "string" || length(item.notes) > 2000 ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(item.notes) || !validLink(item.link)) {
      throw new InputError("Every answer must use a template item ID and contain done, date, notes and a valid HTTPS link or empty link.");
    }
  }
}
async function readBody(request) {
  if ((request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase() !== "application/json") throw new InputError("Send an application/json request body.", 415);
  const declared = request.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > MAX_BODY_BYTES)) throw new InputError("The request body must not exceed 128 KB.", 413);
  if (!request.body) throw new InputError("A JSON request body is required.");
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) { await reader.cancel(); throw new InputError("The request body must not exceed 128 KB.", 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new InputError("A valid JSON request body is required."); }
}
function pageNumber(value, fallback, min, max) {
  if (value === null) return fallback;
  if (!/^(0|[1-9]\d*)$/.test(value)) throw new InputError("Invalid pagination parameters.");
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) throw new InputError("Invalid pagination parameters.");
  return number;
}

export async function GET(request) {
  let access;
  try {
    const auth = await authorised(request);
    if (auth.error) return auth.error;
    access = auth.access;
    const params = new URL(request.url).searchParams;
    if ([...params.keys()].some((key) => !["id", "limit", "offset"].includes(key)) ||
        ["id", "limit", "offset"].some((key) => params.getAll(key).length > 1)) return fail("Invalid query parameters.");
    if (params.has("id")) {
      const id = params.get("id");
      if (!UUID.test(id) || params.has("limit") || params.has("offset")) return fail("Provide one valid checklist ID without pagination.");
      const { data, error } = await auth.access.admin.from("staff_induction_checklists").select(COLUMNS).eq("id", id).limit(1).maybeSingle();
      if (error) return storageFailure(error, access, "read");
      return data ? json({ record: data }) : fail("Checklist not found.", 404);
    }
    const limit = pageNumber(params.get("limit"), 25, 1, 100);
    const offset = pageNumber(params.get("offset"), 0, 0, 1000000);
    const { data, error } = await auth.access.admin.from("staff_induction_checklists").select(COLUMNS)
      .order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + limit);
    if (error || !Array.isArray(data)) return storageFailure(error, access, "read");
    return json({ records: data.slice(0, limit), hasMore: data.length > limit });
  } catch (error) {
    if (error instanceof InputError) return fail(error.message, error.status);
    return storageFailure(null, access, "read");
  }
}

export async function POST(request) {
  let access;
  try {
    const auth = await authorised(request);
    if (auth.error) return auth.error;
    access = auth.access;
    const body = await readBody(request);
    if (!plainObject(body) || !["create", "save"].includes(body.action)) return fail("Choose a valid checklist action.");
    const create = body.action === "create";
    if (create ? !onlyFields(body, ["action", "employee_name"], ["position", "commencement_date", "staff_user_id"]) :
      !onlyFields(body, ["action", "id", "version", "employee_name", "position", "commencement_date", "answers"])) {
      return fail("Provide only the fields required for this action.");
    }
    const fields = employeeFields(body);
    const ids = templateIds();
    let staffId = null;
    if (create) {
      staffId = body.staff_user_id ?? null;
      if (staffId !== null && (typeof staffId !== "string" || !UUID.test(staffId))) return fail("Staff user ID must be a valid UUID or null.");
    } else {
      if (typeof body.id !== "string" || !UUID.test(body.id)) return fail("A valid checklist ID is required.");
      if (!Number.isInteger(body.version) || body.version < 1 || body.version > 2147483646) return fail("A valid checklist version is required.");
      validateAnswers(body.answers, ids);
    }
    const { data, error } = await auth.access.admin.rpc("ec_mutate_staff_induction_checklist", {
      p_action: body.action,
      p_actor_id: auth.access.user.id,
      p_id: create ? null : body.id,
      p_expected_version: create ? null : body.version,
      p_employee_name: fields.employee_name,
      p_position: fields.position,
      p_commencement_date: fields.commencement_date,
      p_staff_user_id: staffId,
      p_template_version: TEMPLATE_VERSION,
      p_template_item_ids: create ? ids : null,
      p_answers: create ? {} : body.answers,
      p_actor_is_primary: isPrimaryAdministrator(auth.access),
    });
    if (error) return storageFailure(error, access, "save");
    if (!plainObject(data) || typeof data.id !== "string" || !UUID.test(data.id) || !Number.isInteger(data.version)) return storageFailure(null, access, "save");
    return json({ record: data }, create ? 201 : 200);
  } catch (error) {
    if (error instanceof InputError) return fail(error.message, error.status);
    return storageFailure(null, access, "save");
  }
}
