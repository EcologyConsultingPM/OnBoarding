"use client";

export default function StaffTrackerCustomField({ column, value, setValue, error = "", idPrefix = "st-custom" }) {
  const id = `${idPrefix}-${column.key}`;
  const props = {
    id,
    value: value ?? "",
    onChange: (event) => setValue(event.target.value),
    required: column.required === true,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${id}-error` : undefined,
  };
  return (
    <label className="st-custom-field" htmlFor={id}>
      {column.label}{column.required ? " *" : ""}
      {column.type === "textarea" ? <textarea rows={2} {...props} />
        : column.type === "select" ? <select {...props}><option value="">Choose…</option>{(column.options || []).map((option) => <option key={option} value={option}>{option}</option>)}</select>
          : <input type={column.type === "number" ? "number" : column.type === "date" ? "date" : "text"} {...props} />}
      {error ? <small id={`${id}-error`} className="st-error-inline">{error}</small> : null}
    </label>
  );
}
