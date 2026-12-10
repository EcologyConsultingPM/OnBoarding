// Separate review-copy intake. Files remain browser File objects and are never
// read from paths supplied in the manifest.
export const REVIEW_LIMITS = Object.freeze({
  manifestBytes: 1024 * 1024,
  entries: 50,
  fileBytes: 25 * 1024 * 1024,
  batchBytes: 250 * 1024 * 1024,
  titleChars: 200,
  categoryChars: 200,
  bodyChars: 100000,
  filenameChars: 255,
});

const allowedFields = new Set(["title", "category", "body", "filename"]);
const supportedFilename = (name) => /\.(pdf|docx)$/i.test(name);

export function parseReviewManifest(source) {
  if (typeof source !== "string") return { entries: [], errors: ["The manifest must be JSON text."] };
  if (new TextEncoder().encode(source).byteLength > REVIEW_LIMITS.manifestBytes) {
    return { entries: [], errors: ["The manifest must be no larger than 1 MiB."] };
  }
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch {
    return { entries: [], errors: ["The manifest is not valid JSON."] };
  }
  if (!Array.isArray(parsed) || !parsed.length || parsed.length > REVIEW_LIMITS.entries) {
    return { entries: [], errors: [`The manifest must be an array of 1–${REVIEW_LIMITS.entries} entries.`] };
  }

  const errors = [];
  const entries = [];
  const titles = new Set();
  const filenames = new Set();
  parsed.forEach((item, index) => {
    const label = `Entry ${index + 1}`;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      errors.push(`${label}: expected an object with title, category, body and filename.`);
      return;
    }
    const unexpected = Object.keys(item).filter((key) => !allowedFields.has(key));
    if (unexpected.length) errors.push(`${label}: unexpected field(s) ${unexpected.join(", ")}; use only title, category, body and filename.`);
    const values = {};
    for (const [key, max] of [["title", REVIEW_LIMITS.titleChars], ["category", REVIEW_LIMITS.categoryChars], ["body", REVIEW_LIMITS.bodyChars], ["filename", REVIEW_LIMITS.filenameChars]]) {
      const raw = item[key];
      if (typeof raw !== "string" || !raw.trim()) {
        errors.push(`${label}: ${key} must be a non-empty string.`);
        continue;
      }
      // The API trims metadata before saving. Filenames, however, must be exact.
      const value = key === "filename" ? raw : raw.trim();
      values[key] = value;
      if (value.length > max) errors.push(`${label}: ${key} exceeds ${max} characters.`);
    }
    if (values.title && values.title.length < 3) errors.push(`${label}: title must contain at least 3 characters.`);
    if (values.filename && (/[\\/\x00-\x1f\x7f]/.test(values.filename) || !supportedFilename(values.filename))) {
      errors.push(`${label}: filename must be a PDF or DOCX base filename, not a path.`);
    }
    if (values.title) {
      if (titles.has(values.title)) errors.push(`${label}: duplicate title “${values.title}”.`);
      titles.add(values.title);
    }
    if (values.filename) {
      if (filenames.has(values.filename)) errors.push(`${label}: duplicate filename “${values.filename}”.`);
      filenames.add(values.filename);
    }
    entries.push(values);
  });
  return { entries, errors };
}

export function matchReviewFiles(entries, files) {
  const errors = [];
  const selected = new Map();
  let totalBytes = 0;
  if (!Array.isArray(entries) || !entries.length) errors.push("Choose a valid, non-empty manifest.");
  if (!Array.isArray(files) || !files.length) errors.push("Choose the local PDF/DOCX files.");
  const chosen = Array.isArray(files) ? files : [];
  if (chosen.length > REVIEW_LIMITS.entries) errors.push(`Select no more than ${REVIEW_LIMITS.entries} files.`);
  for (const file of chosen) {
    if (!file || typeof file.name !== "string") {
      errors.push("A selected file has no valid filename.");
      continue;
    }
    if (selected.has(file.name)) errors.push(`Selected filename “${file.name}” appears more than once.`);
    else selected.set(file.name, file);
    if (!supportedFilename(file.name)) errors.push(`“${file.name}” is not a PDF or DOCX file.`);
    if (!Number.isFinite(file.size) || file.size <= 0 || file.size > REVIEW_LIMITS.fileBytes) {
      errors.push(`“${file.name}” must be non-empty and no larger than 25 MiB.`);
    } else totalBytes += file.size;
  }
  if (totalBytes > REVIEW_LIMITS.batchBytes) errors.push("The selected files must total no more than 250 MiB.");
  const manifestNames = new Set((Array.isArray(entries) ? entries : []).map((entry) => entry.filename));
  const rows = (Array.isArray(entries) ? entries : []).map((entry) => {
    const file = selected.get(entry.filename) || null;
    if (!file && entry.filename) errors.push(`No selected file exactly matches “${entry.filename}”.`);
    return { ...entry, file };
  });
  for (const file of chosen) {
    if (file && typeof file.name === "string" && !manifestNames.has(file.name)) {
      errors.push(`Selected file “${file.name}” has no matching manifest entry.`);
    }
  }
  return { rows, errors };
}

// Exact, case-sensitive comparison across every document type and status.
export function findExistingReviewTitle(documents, title) {
  return documents.find((document) => document.title === title) || null;
}

export function reviewFileContentType(filename) {
  return /\.pdf$/i.test(filename)
    ? "application/pdf"
    : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
}

// Dependencies are injected so failure and retry behaviour can be tested without
// network, storage, a browser, or access to actual documents.
export async function stageReviewBatch({ rows, lookupExisting, createDraft, uploadFile, linkFile, onResult = () => {} }) {
  const results = [];
  const report = (row, result) => {
    const value = { title: row.title, filename: row.filename, ...result };
    results.push(value);
    onResult(value);
  };
  for (const row of rows) {
    let existing;
    try {
      existing = findExistingReviewTitle(await lookupExisting(row.title), row.title);
    } catch (error) {
      report(row, { status: "error", message: `Existing-title check failed; nothing was created: ${error.message}` });
      continue;
    }
    if (existing) {
      report(row, { status: "skipped", id: existing.id, message: `Skipped: exact title already exists (ID ${existing.id}, status ${existing.status || "unknown"}).` });
      continue;
    }
    let created;
    try {
      created = await createDraft(row);
      if (!created?.id) throw new Error("The create response did not include a document ID.");
    } catch (error) {
      // The insert may have succeeded even if the API response or version log
      // failed. Check once, but never re-create or upload automatically.
      let afterFailure = null;
      let checkFailed = false;
      try {
        afterFailure = findExistingReviewTitle(await lookupExisting(row.title), row.title);
      } catch {
        checkFailed = true;
      }
      const detail = afterFailure
        ? ` A draft or other record with this title exists (ID ${afterFailure.id}); inspect it before doing anything else.`
        : ` A draft may still have been created${checkFailed ? "; the follow-up check failed" : ""}; inspect the register before retrying.`;
      report(row, { status: "error", id: afterFailure?.id, message: `Create failed: ${error.message}.${detail}` });
      continue;
    }
    let path;
    try {
      path = await uploadFile(row, created);
    } catch (error) {
      report(row, { status: "error", id: created.id, message: `Upload failed for “${row.title}” (ID ${created.id}): ${error.message}. An empty draft (without the uploaded file) may exist; inspect it before retrying.` });
      continue;
    }
    try {
      await linkFile(row, created, path);
    } catch (error) {
      report(row, { status: "error", id: created.id, message: `File link failed for “${row.title}” (ID ${created.id}): ${error.message}. A draft without its linked file may exist; the file may already be in private storage. Inspect it before retrying.` });
      continue;
    }
    report(row, { status: "success", id: created.id, message: `Staged as a draft (ID ${created.id}); not published or sent for consultation.` });
  }
  return results;
}
