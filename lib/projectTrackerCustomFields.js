// Locked template definitions are read-only. Keep the staff alias and legacy
// storage shape compatible without coercing numeric zero to an empty value.
export function trackerCustomColumns(template) {
  if (Array.isArray(template?.customColumns)) return template.customColumns;
  return Array.isArray(template?.column_definitions) ? template.column_definitions : [];
}

export function requiredTrackerCustomFieldErrors(columns, customData = {}) {
  return Object.fromEntries(columns
    .filter((column) => column?.required && !String(customData?.[column.key] ?? "").trim())
    .map((column) => [column.key, `${column.label || "This field"} is required by the locked tracker template.`]));
}
