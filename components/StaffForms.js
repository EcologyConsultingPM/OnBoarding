"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import {
  CalendarDays,
  GraduationCap,
  Package,
  Send,
  CheckCircle2,
  AlertCircle,
  ShieldAlert,
  AlertTriangle,
  Route,
  ClipboardCheck,
  MapPin,
  FileWarning,
  Building2,
  History,
  ChevronLeft,
  HeartPulse,
  ListChecks,
  Plus,
  Trash2,
} from "lucide-react";
import { useAuth } from "../lib/AuthProvider";
import { FORM_SCHEMAS, FORM_GROUPS, whsFormDisplayTitle } from "../lib/formSchemas";
import { CARD_META } from "../lib/formCardMeta";
import { createFormImageUploadManager } from "../lib/formImageUploads";
import SignaturePad from "./SignaturePad";
import DailyRiskAssessmentForm from "./DailyRiskAssessmentForm";
import PreMobilisationChecklistForm from "./PreMobilisationChecklistForm";
import PsychosocialSelfRiskAssessment from "./PsychosocialSelfRiskAssessment";
import FirstAidKitChecks from "./FirstAidKitChecks";
import OfficeRiskAssessmentForm from "./OfficeRiskAssessmentForm";
import EcologicalFieldSwmsForm from "./GeneralEcologicalSwmsForm";
import PreMobilisationBiologicalRecord from "./PreMobilisationBiologicalRecord";
import WorkspaceNav from "./WorkspaceNav";
import BiologicalHazardForm from "./BiologicalHazardForm";
import BiologicalHazardRegister from "./BiologicalHazardRegister";
import GeneralEcologicalSwmsRecord from "./GeneralEcologicalSwmsRecord";
import BlankWhsFormPrint from "./BlankWhsFormPrint";
import { WhsCorporateHeader, WhsCorporateFooter } from "./WhsCorporateBrand";
import whsEditorStyles from "./GenericWhsEditorBrand.module.css";
import siteErpStyles from "./SiteErpBrand.module.css";
const ICONS = {
  leave: CalendarDays,
  training: GraduationCap,
  equipment: Package,
  daily_risk_assessment: ClipboardCheck,
  ecological_field_swms: ClipboardCheck,
  journey_plan: Route,
  pre_mobilisation: ClipboardCheck,
  site_erp: MapPin,
  injury_incident: AlertTriangle,
  near_miss: ShieldAlert,
  office_risk_assessment: Building2,
  job_safety_analysis: ListChecks,
  first_aid_kit: HeartPulse,
  hazard_report: FileWarning,
};
const BLURBS = {
  leave: "Annual, personal, or other leave.",
  training: "Courses, conferences, accreditation.",
  equipment: "Field gear, PPE, IT or other equipment.",
  daily_risk_assessment: "Conditions, hazards, check-in & crew sign-on.",
  ecological_field_swms: "General ecological survey work — complete the blank cells and ticks, then export a landscape PDF.",
  journey_plan: "Crew, route, monitoring & overdue escalation.",
  pre_mobilisation: "Vehicle, comms & biological hazard pre-checks before fieldwork.",
  site_erp: "Access, medical, muster & evacuation.",
  injury_incident: "Record an injury, illness or dangerous incident.",
  office_risk_assessment: "Office hazards, controls & actions.",
  job_safety_analysis: "Step-by-step task hazard analysis.",
  first_aid_kit: "Vehicle, field & office kit checks.",
};

const FORM_REFERENCE_DOCS = {
  daily_risk_assessment: [{ label: "Daily Toolbox Talk template", href: "/resources/whs/EC-Daily-Toolbox-Talk-Template.pdf" }],
  pre_mobilisation: [{ label: "Legacy vehicle checklist reference (use the current online form)", href: "/resources/whs/EC-Pre-Mobilisation-Checklist.pdf" }],
  site_erp: [{ label: "Site-specific emergency response plan (SSERP) template", href: "/resources/whs/EC-Site-Specific-Emergency-Response-Plan-Template.pdf" }],
  job_safety_analysis: [{ label: "General Field Surveys JSA", href: "/resources/whs/EC-JSA-General-Field-Surveys.pdf" }],
  office_risk_assessment: [{ label: "Office Risk Assessment source", href: "/resources/whs/EC-Office-Risk-Assessment.html" }],
  first_aid_kit: [
    { label: "Family Soft Pack first-aid checklist", href: "/resources/whs/EC-First-Aid-Kit-Family-Soft-Pack.pdf" },
    { label: "Snake Bite Kit checklist", href: "/resources/whs/EC-First-Aid-Kit-Snake-Bite.pdf" },
    { label: "Modulator Kit checklist", href: "/resources/whs/EC-First-Aid-Kit-Modulator.pdf" },
  ],
};

const FORM_DRAFT_PREFIX = "ecology-consulting:whs-form:";
const FORM_DRAFT_TTL = 1000 * 60 * 60 * 24 * 14;

function formDraftKey(formKey, userId) {
  return `${FORM_DRAFT_PREFIX}${userId || "anonymous"}:${formKey}`;
}

function readFormDraft(formKey, userId) {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(formDraftKey(formKey, userId));
    if (!raw) return {};
    const saved = JSON.parse(raw);
    if (!saved || Date.now() - Number(saved.savedAt || 0) > FORM_DRAFT_TTL) {
      window.localStorage.removeItem(formDraftKey(formKey, userId));
      return {};
    }
    return saved.form && typeof saved.form === "object" ? saved.form : {};
  } catch {
    return {};
  }
}

function writeFormDraft(formKey, userId, value) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(formDraftKey(formKey, userId), JSON.stringify({ savedAt: Date.now(), form: value }));
  } catch {
    // Storage can be unavailable in private browsing; the in-memory form still works.
  }
}

function clearFormDraft(formKey, userId) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(formDraftKey(formKey, userId));
  } catch {
    // Ignore unavailable storage.
  }
}

async function prepareFormImage(file) {
  if (!file || !String(file.type || "").startsWith("image/")) throw new Error("Choose a JPG, PNG or WebP image.");
  if (file.size > 12 * 1024 * 1024) throw new Error("Choose an image smaller than 12 MB.");
  const sourceUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("The selected image could not be read."));
      element.src = sourceUrl;
    });
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    const scale = Math.min(1, 1800 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
    if (dataUrl.length > 1_200_000) throw new Error("That image is still too large after compression. Choose a smaller screenshot.");
    return dataUrl;
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

const WHS_DEFINITIONS = {
  injury_incident: {
    title: "What counts as a notifiable incident",
    body: "Under the model WHS Act, a notifiable incident is the death of a person, a serious injury or illness (e.g. requiring immediate in-patient hospital treatment, or immediate treatment for a serious injury), or a dangerous incident that exposes any person to a serious risk - even if no one is hurt. The test is objective. A PCBU must notify the regulator immediately of a notifiable incident.",
  },
};

const STATUS_STYLE = {
  submitted: { bg: "#fbf1dd", fg: "#a5772b", label: "Submitted" },
  approved: { bg: "#e5f1dd", fg: "#2c6a34", label: "Approved" },
  declined: { bg: "#fbecea", fg: "#a5342a", label: "Declined" },
  cancelled: { bg: "#eef0e9", fg: "#6b755f", label: "Cancelled" },
  reviewed: { bg: "#e3edf5", fg: "#2a6591", label: "Reviewed" },
  actioned: { bg: "#fbecea", fg: "#a5342a", label: "Corrective action required" },
  archived: { bg: "#eef0e9", fg: "#6b755f", label: "Archived" },
};

export default function StaffForms() {
  const { session } = useAuth();
  const [view, setView] = useState("hub");
  const [activeKey, setActiveKey] = useState(null);
  const [form, setForm] = useState({});
  const [whsHistory, setWhsHistory] = useState([]);
  const [firstAidHistory, setFirstAidHistory] = useState([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [theme, setTheme] = useState("dark");
  const [erpTheme, setErpTheme] = useState("light");
  const [erpSignatureVersions, setErpSignatureVersions] = useState({});
  const [pendingImageCount, setPendingImageCount] = useState(0);
  const imageUploads = useRef(null);
  if (!imageUploads.current) imageUploads.current = createFormImageUploadManager(setPendingImageCount);
  const [historyState, setHistoryState] = useState({ loading: true, loaded: false, error: "" });
  const [submissionWarning, setSubmissionWarning] = useState("");
  const historyRequest = useRef(0);
  const historyActor = useRef(session?.user?.id);
  historyActor.current = session?.user?.id;
  const submissionFeedback = submissionWarning ? <p className="sf-error" role="status"><AlertTriangle size={16} /> {submissionWarning}</p> : null;

  useEffect(() => () => imageUploads.current.cancelAll(false), []);

  const authFetch = useCallback(
    async (method, url, body) => {
      const response = await fetch(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (method === "POST" && url === "/api/whs-forms" && response.ok) {
        const saved = await response.clone().json().catch(() => ({}));
        setSubmissionWarning(saved.notificationWarning || "");
      }
      return response;
    },
    [session],
  );

  // Let the browser set multipart boundaries for private photo uploads.
  const biologicalAuthFetch = useCallback((method, url, body) => {
    const multipart = typeof FormData !== "undefined" && body instanceof FormData;
    return fetch(url, {
      method,
      headers: {
        ...(multipart ? {} : { "Content-Type": "application/json" }),
        Authorization: `Bearer ${session?.access_token || ""}`,
      },
      body: body ? (multipart ? body : JSON.stringify(body)) : undefined,
    });
  }, [session?.access_token]);

  const loadHistory = useCallback(async () => {
    if (!session?.access_token) return;
    const requestId = ++historyRequest.current;
    const actorId = session?.user?.id;
    setHistoryState((current) => ({ ...current, loading: true, error: "" }));
    // Each source can recover independently; a failed source keeps its last
    // loaded records. Never present a partial or failed read as empty history.
    const results = await Promise.allSettled([
      ["/api/whs-forms?scope=mine", "forms", "Could not load your WHS submission history."],
      ["/api/first-aid-kit-checks?scope=mine", "checks", "Could not load your first-aid check history."],
    ].map(async ([url, key, fallback]) => {
      const response = await authFetch("GET", url);
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(data[key])) throw new Error(data.error || fallback);
      return data[key];
    }));
    if (requestId !== historyRequest.current || actorId !== historyActor.current) return;
    if (results[0].status === "fulfilled") setWhsHistory(results[0].value);
    if (results[1].status === "fulfilled") setFirstAidHistory(results[1].value);
    const failures = results.filter((result) => result.status === "rejected").map((result) => result.reason?.message || "Could not load your submission history.");
    setHistoryState({ loading: false, loaded: failures.length === 0, error: failures.join(" ") });
  }, [authFetch, session?.access_token, session?.user?.id]);

  useEffect(() => {
    historyRequest.current += 1;
    setWhsHistory([]);
    setFirstAidHistory([]);
    setHistoryState({ loading: true, loaded: false, error: "" });
    setSubmissionWarning("");
    return () => { historyRequest.current += 1; };
  }, [session?.user?.id]);

  useEffect(() => {
    if (session?.access_token) loadHistory();
  }, [session, loadHistory]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("formView") === "biological-history") setView("biological-history");
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("ec-whs-forms-theme");
      if (saved === "light" || saved === "dark") setTheme(saved);
    } catch {}
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem("ec-whs-forms-theme", theme);
    } catch {}
  }, [theme]);

  useEffect(() => {
    if (view !== "form" || !activeKey) return;
    if (activeKey === "biological_hazard_register") return;
    writeFormDraft(activeKey, session?.user?.id, form);
  }, [activeKey, form, view, session?.user?.id]);

  const notify = (m) => {
    setMessage(m);
    setError("");
    setTimeout(() => setMessage(""), 2600);
  };
  const openForm = (key) => {
    imageUploads.current.cancelAll();
    const savedDraft = key === "biological_hazard_register" ? {} : readFormDraft(key, session?.user?.id);
    setActiveKey(key);
    setForm(savedDraft);
    setError("");
    setView("form");
    if (Object.keys(savedDraft).length) {
      setMessage("Restored your saved draft from this device.");
      setTimeout(() => setMessage(""), 3200);
    }
  };
  const backToHub = () => {
    imageUploads.current.cancelAll();
    setView("hub");
    setActiveKey(null);
    setForm({});
  };
  const set = (k, v) => setForm((c) => ({ ...c, [k]: v }));

  const schema = activeKey ? FORM_SCHEMAS[activeKey] : null;

  const submit = async () => {
    if (submitting || !schema || !imageUploads.current.tryStartSubmission()) return;
    setSubmitting(true);
    setError("");
    // Title: first text field value, else form label.
    const firstText = schema.sections
      .flatMap((s) => s.fields)
      .find((f) => ["text"].includes(f[2]));
    const title = (form[firstText?.[0]] || schema.label).toString().trim();

    try {
      const res = await authFetch("POST", "/api/whs-forms", {
        form_type: activeKey,
        title: `${schema.label}: ${title}`,
        site: form.site || form.location || form.siteName || "",
        form_date: form.date || null,
        notifiable_flag: !!form.notifiable_flag,
        details: form,
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      clearFormDraft(activeKey, session?.user?.id);
      backToHub();
      await loadHistory();
      notify(
        activeKey === "injury_incident"
          ? "Submitted and retained in WHS history for review."
          : activeKey === "daily_risk_assessment"
            ? "Daily Risk Assessment submitted and saved to your history."
            : "Submitted and saved to your history.",
      );
    } catch (e) {
      setError(e.message);
    } finally {
      imageUploads.current.finishSubmission();
      setSubmitting(false);
    }
  };


  const renderField = ([key, label, type]) => {
    if (type === "signature_rows") {
      const rows = Array.isArray(form[key]) && form[key].length
        ? form[key]
        : [{ name: "", acknowledgement: "", signedAt: "", signature: "" }];
      const updateRow = (index, patch) => {
        const next = rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row);
        set(key, next);
      };
      const addRow = () => set(key, [...rows, { name: "", acknowledgement: "", signedAt: "", signature: "" }]);
      const removeRow = (index) => set(key, rows.length > 1 ? rows.filter((_, rowIndex) => rowIndex !== index) : [{ name: "", acknowledgement: "", signedAt: "", signature: "" }]);
      return (
        <section key={key} className="sf-team-signoff" aria-label={label}>
          <div className="sf-team-signoff__head">
            <div>
              <span className="sf-team-signoff__kicker">Individual acknowledgement</span>
              <strong>{label}</strong>
              <p>Each person present must record their own acknowledgement and finger or mouse signature.</p>
            </div>
            <button type="button" className="sf-team-signoff__add" onClick={addRow}>
              <Plus size={15} /> Add staff member
            </button>
          </div>
          <div className="sf-team-signoff__rows">
            {rows.map((row, index) => (
              <article className="sf-team-signoff__row" key={`${key}-${index}`}>
                <div className="sf-team-signoff__row-head">
                  <span>Staff member {index + 1}</span>
                  <button
                    type="button"
                    className="sf-team-signoff__remove"
                    onClick={() => removeRow(index)}
                    aria-label={`Remove staff member ${index + 1} sign-off`}
                  >
                    <Trash2 size={14} /> Remove
                  </button>
                </div>
                <div className="sf-team-signoff__fields">
                  <label className="sf-field">
                    <span>Name</span>
                    <input value={row.name} onChange={(event) => updateRow(index, { name: event.target.value })} placeholder="Full name" />
                  </label>
                  <label className="sf-field">
                    <span>Acknowledgement</span>
                    <select value={row.acknowledgement} onChange={(event) => updateRow(index, { acknowledgement: event.target.value })}>
                      <option value="">Select…</option>
                      <option value="I have read and understood this assessment">I have read and understood this assessment</option>
                      <option value="I have participated in the toolbox talk">I have participated in the toolbox talk</option>
                    </select>
                  </label>
                  <label className="sf-field">
                    <span>Date and time</span>
                    <input type="datetime-local" value={row.signedAt} onChange={(event) => updateRow(index, { signedAt: event.target.value })} />
                  </label>
                </div>
                <SignaturePad
                  label={`Staff member ${index + 1} signature`}
                  value={row.signature || ""}
                  onChange={(signature) => updateRow(index, { signature })}
                />
              </article>
            ))}
          </div>
        </section>
      );
    }
    if (type === "signature" && activeKey === "site_erp")
      return (
        <div key={key} className="sf-erp-signature">
          <div onPointerDownCapture={() => imageUploads.current.cancel(key)}>
            <SignaturePad key={`${key}-${erpSignatureVersions[key] || 0}`} label={label} value={form[key] || ""} onChange={(v) => { imageUploads.current.cancel(key); set(key, v); }} />
          </div>
          <label className="sf-field sf-erp-signature-upload">
            <span>Or upload an image for {label.toLowerCase()}</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" disabled={submitting} onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              imageUploads.current.run(key, () => prepareFormImage(file), (image) => {
                set(key, image);
                setErpSignatureVersions(current => ({ ...current, [key]: (current[key] || 0) + 1 }));
                setError("");
              }, (imageError) => setError(imageError.message || "The signature image could not be added."));
            }} />
          </label>
        </div>
      );
    if (type === "signature")
      return (
        <SignaturePad
          key={key}
          label={label}
          value={form[key] || ""}
          onChange={(v) => set(key, v)}
        />
      );
    if (type === "checkbox")
      return (
        <label key={key} className="sf-field sf-full sf-check">
          <input
            type="checkbox"
            checked={!!form[key]}
            onChange={(e) => set(key, e.target.checked)}
          />
          <span>{label}</span>
        </label>
      );
    if (type === "image")
      return (
        <div key={key} className="sf-field sf-full sf-image-field">
          <span>{label}</span>
          {form[key] ? (
            <figure className="sf-image-preview">
              <img src={form[key]} alt={`${label} preview`} />
              <figcaption>
                <span>Image attached to this draft</span>
                <button type="button" onClick={() => { imageUploads.current.cancel(key); set(key, ""); }}>Remove image</button>
              </figcaption>
            </figure>
          ) : null}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            aria-label={activeKey === "site_erp" ? label : undefined}
            disabled={submitting}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              imageUploads.current.run(key, () => prepareFormImage(file), (image) => {
                set(key, image);
                setError("");
              }, (imageError) => setError(imageError.message || "The image could not be added."));
            }}
          />
          <small className="sf-image-help">Add a clear screenshot or photograph. It is compressed before being saved with this SSERP.</small>
        </div>
      );
    let input;
    if (type === "textarea")
      input = (
        <textarea
          rows={2}
          value={form[key] || ""}
          onChange={(e) => set(key, e.target.value)}
        />
      );
    else if (type === "date")
      input = (
        <input
          type="date"
          value={form[key] || ""}
          onChange={(e) => set(key, e.target.value)}
        />
      );
    else if (type === "time")
      input = (
        <input
          type="time"
          value={form[key] || ""}
          onChange={(e) => set(key, e.target.value)}
        />
      );
    else if (type === "number")
      input = (
        <input
          type="number"
          value={form[key] || ""}
          onChange={(e) => set(key, e.target.value)}
        />
      );
    else if (type && type.startsWith("select:"))
      input = (
        <select
          value={form[key] || ""}
          onChange={(e) => set(key, e.target.value)}
        >
          <option value="">Select...</option>
          {type
            .slice(7)
            .split(",")
            .map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
        </select>
      );
    else
      input = (
        <input
          value={form[key] || ""}
          onChange={(e) => set(key, e.target.value)}
        />
      );
    const wide = type === "textarea";
    return (
      <label key={key} className={"sf-field" + (wide ? " sf-full" : "")}>
        <span>{label}</span>
        {input}
      </label>
    );
  };

  // ---------- HISTORY ----------
  if (view === "history") {
    const all = [
      ...whsHistory.map((w) => ({
        id: w.id,
        when: w.created_at,
        title: whsFormDisplayTitle(w.form_type, w.title),
        kind: w.form_type === "site_erp" ? FORM_SCHEMAS.site_erp.label : w.form_type.replace(/_/g, " "),
        status: w.status,
        note: w.review_note,
        biologicalDetails: w.form_type === "pre_mobilisation" ? w.details : null,
        swmsDetails: w.form_type === "ecological_field_swms" ? w.details : null,
      })),
      ...firstAidHistory.map((check) => ({
        id: `first-aid-${check.id}`,
        when: check.created_at,
        title: `First Aid Kit Check${check.check_type ? `: ${check.check_type}` : ""}`,
        kind: "first aid kit check",
        status: "submitted",
        note: check.check_date ? `Check date: ${new Date(`${check.check_date}T00:00:00`).toLocaleDateString("en-AU")}` : "",
      })),
    ].sort((a, b) => new Date(b.when) - new Date(a.when));
    return (
      <div className={`sf sf-theme-${theme}`}>
        <header className="sf-hero">
          <div className="sf-hero-topline">
            <span>Ecology Consulting - Your records</span>
            <button className="sf-theme-toggle" type="button" onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")} aria-label={`Use ${theme === "dark" ? "light" : "dark"} theme`}>
              {theme === "dark" ? "Light theme" : "Dark theme"}
            </button>
          </div>
          <h1>Submission history</h1>
          <p>
            Every WHS form you have submitted, with its current status. Leave,
            training and equipment requests are managed in Service Requests.
          </p>
        </header>
        <button className="sf-back" onClick={() => setView("hub")}>
          <ChevronLeft size={15} /> Back to forms
        </button>
        {submissionFeedback}
        {historyState.error ? <div className="sf-error" role="alert"><p>{historyState.error}</p><button type="button" disabled={historyState.loading} onClick={loadHistory}>Retry submission history</button></div> : null}
        {historyState.loading ? <p role="status">Loading submission history…</p> : null}
        {all.length && (historyState.error || historyState.loading) ? <p role="status">Partial or previously loaded history is shown. Some records or statuses may be out of date.</p> : null}
        {all.length ? (
          <div className="sf-list">
            {all.map((r) => {
              const st = STATUS_STYLE[r.status] || STATUS_STYLE.submitted;
              return (
                <div key={r.id} className="sf-row">
                  <div className="sf-row-main">
                    <div className="sf-row-title">{r.title}</div>
                    <div className="sf-row-meta">
                      {r.kind} - {new Date(r.when).toLocaleDateString("en-AU")}
                      {r.note ? " - " + r.note : ""}
                    </div>
                    {r.biologicalDetails ? <PreMobilisationBiologicalRecord details={r.biologicalDetails} /> : null}
                    {r.swmsDetails ? <GeneralEcologicalSwmsRecord details={r.swmsDetails} /> : null}
                  </div>
                  <span
                    className="sf-status"
                    style={{ background: st.bg, color: st.fg }}
                  >
                    {st.label}
                  </span>
                </div>
              );
            })}
          </div>
        ) : historyState.loaded && !historyState.loading && !historyState.error ? (
          <p className="sf-empty">Nothing submitted yet.</p>
        ) : null}
      </div>
    );
  }

  if (view === "biological-history") {
    return <div><button type="button" className="sf-back" onClick={backToHub}>← Back to forms</button><BiologicalHazardRegister audience="staff" onToast={notify} /></div>;
  }

  if (view === "form" && activeKey === "biological_hazard_register") {
    return <><BlankWhsFormPrint formKey={activeKey} /><BiologicalHazardForm authFetch={biologicalAuthFetch} userId={session?.user?.id} onBack={backToHub} onToast={notify} onSubmitted={() => { setView("biological-history"); setActiveKey(null); }} /></>;
  }

// ---------- Daily Risk Assessment & Toolbox Talk (bespoke form) ----------
 if (view === "form" && activeKey === "daily_risk_assessment") {
	   return (
             <>{submissionFeedback}<BlankWhsFormPrint formKey={activeKey} /><DailyRiskAssessmentForm
               authFetch={authFetch}
               onBack={backToHub}
               onSubmitted={loadHistory}
	       onToast={notify}
	     /></>
	   );
 }

  if (view === "form" && activeKey === "ecological_field_swms") {
    return (
      <>{submissionFeedback}<EcologicalFieldSwmsForm
        authFetch={authFetch}
        defaultName={session?.user?.user_metadata?.full_name || ""}
        userId={session?.user?.id || ""}
        onBack={backToHub}
        onSubmitted={loadHistory}
        onToast={notify}
      /></>
    );
  }

 // ---------- Psychosocial Self Risk Assessment (bespoke form) ----------
  if (view === "form" && activeKey === "pre_mobilisation") {
    return (
      <>{submissionFeedback}<BlankWhsFormPrint formKey={activeKey} /><PreMobilisationChecklistForm
        authFetch={authFetch}
        userId={session?.user?.id}
        onBack={backToHub}
        onSubmitted={loadHistory}
        onToast={notify}
      /></>
    );
  }

  // ---------- Psychosocial Self Risk Assessment (bespoke form) ----------
  if (view === "form" && activeKey === "psychosocial_self_risk_assessment") {
    return (
      <div>
        <BlankWhsFormPrint formKey={activeKey} />
        <button type="button" className="sf-back" onClick={backToHub}>← Back</button>
        <PsychosocialSelfRiskAssessment />
      </div>
    );
  }

  // ---------- First Aid Kit Checks (bespoke form, replaces the generic schema for this key) ----------
  if (view === "form" && activeKey === "first_aid_kit") {
    return (
      <div>
        <BlankWhsFormPrint formKey={activeKey} />
        <button type="button" className="sf-back" onClick={backToHub}>← Back</button>
        <FirstAidKitChecks onSubmitted={loadHistory} />
      </div>
    );
  }

  // ---------- Office Risk Assessment (dedicated plain-language checklist) ----------
  if (view === "form" && activeKey === "office_risk_assessment") {
    return (
      <>{submissionFeedback}<BlankWhsFormPrint formKey={activeKey} /><OfficeRiskAssessmentForm
        authFetch={authFetch}
        userId={session?.user?.id}
        onBack={backToHub}
        onSubmitted={loadHistory}
        onToast={notify}
      /></>
    );
  }

  // ---------- A FORM ----------
  if (view === "form" && schema) {
    const def = WHS_DEFINITIONS[activeKey];
    const sourceDocuments = FORM_REFERENCE_DOCS[activeKey] || [];
    const corporateWhs = schema.kind !== "request";
    const isErp = activeKey === "site_erp";
    const editorTheme = isErp ? erpTheme : theme;
    return (
      <div className={`sf sf-theme-${editorTheme}${activeKey === "site_erp" ? " sf-erp-form" : ""}${corporateWhs ? ` ${whsEditorStyles.root}` : ""}${isErp ? ` ${siteErpStyles.root}` : ""}`}>
        {corporateWhs ? <WhsCorporateHeader /> : null}
        {submissionFeedback}
        <BlankWhsFormPrint formKey={activeKey} />
        <header className="sf-hero">
          <div className="sf-hero-topline">
            <span>{corporateWhs ? "WHS field form" : "Ecology Consulting - WHS field form"}</span>
            <button className="sf-theme-toggle" type="button" onClick={() => (isErp ? setErpTheme : setTheme)((current) => current === "dark" ? "light" : "dark")} aria-label={`Use ${editorTheme === "dark" ? "light" : "dark"} theme`}>
              {editorTheme === "dark" ? "Light theme" : "Dark theme"}
            </button>
          </div>
          <h1>{schema.label}</h1>
          <p>{BLURBS[activeKey] || ""}</p>
        </header>
        <button className="sf-back" onClick={backToHub} disabled={isErp && (submitting || pendingImageCount > 0)}>
          <ChevronLeft size={15} /> Back to forms
        </button>
        {sourceDocuments.length && activeKey !== "job_safety_analysis" ? (
          <div className="sf-legis sf-reference-links">
            <ListChecks size={16} />
            <div>
              <strong>Controlled source document{sourceDocuments.length > 1 ? "s" : ""}</strong>
              <p>Use the current reference template when completing this form.</p>
              <span>
                {sourceDocuments.map((document) => (
                  <a key={document.href} href={document.href} target="_blank" rel="noreferrer">{document.label}</a>
                ))}
              </span>
            </div>
          </div>
        ) : null}
        {def && activeKey !== "job_safety_analysis" ? (
          <div className="sf-legis">
            <ShieldAlert size={16} />
            <div>
              <strong>{def.title}</strong>
              <p>{def.body}</p>
              <span className="sf-legis-note">
                This summarises the model WHS Act. Follow your jurisdiction
                regulator and EC WHS procedures. If in doubt, notify your
                supervisor immediately.
              </span>
            </div>
          </div>
        ) : null}
        {error ? (
          <p className="sf-error" role={isErp ? "alert" : undefined}>
            <AlertCircle size={15} /> {error}
          </p>
        ) : null}

        <div className="sf-form">
          {schema.sections.map((sec) => (
            <div key={sec.title} className="sf-section">
              {isErp ? <h2 className="sf-section-title">{sec.title}</h2> : <div className="sf-section-title">{sec.title}</div>}
              <div className="sf-grid">{sec.fields.map(renderField)}</div>
            </div>
          ))}
          <div className="sf-draft-status" role="status">
            This form saves automatically on this device. You can switch to another app and return without losing your entries.
          </div>
          {pendingImageCount > 0 ? <div className="sf-draft-status" role="status">Processing image uploads. Please wait before submitting or closing. <button type="button" onClick={() => imageUploads.current.cancelAll()}>Cancel image processing</button></div> : null}
          <div className="sf-actions">
            <button className="sf-submit" onClick={submit} disabled={submitting || pendingImageCount > 0} aria-busy={submitting || pendingImageCount > 0}>
              <Send size={14} /> {submitting ? "Submitting…" : "Submit"}
            </button>
            <button className="sf-clear-draft" type="button" disabled={isErp && submitting} onClick={() => { imageUploads.current.cancelAll(); clearFormDraft(activeKey, isErp ? session?.user?.id : undefined); setForm({}); if (isErp) setErpSignatureVersions(current => ({ draftedBySig: (current.draftedBySig || 0) + 1, approvedBySig: (current.approvedBySig || 0) + 1 })); setMessage("Saved draft cleared from this device."); }}>
              Clear saved draft
            </button>
            <button className="sf-cancel" onClick={backToHub} disabled={isErp && (submitting || pendingImageCount > 0)}>
              Save &amp; close
            </button>
          </div>
        </div>
        {corporateWhs ? <div className={whsEditorStyles.footer}><WhsCorporateFooter /></div> : null}
      </div>
    );
  }

  // ---------- HUB ----------
  const byGroup = FORM_GROUPS.map((g) => ({
    label: g,
    forms: Object.entries(FORM_SCHEMAS)
      .filter(([, s]) => s.group === g && s.kind !== "request")
      .map(([key, s]) => ({ key, label: s.label, kind: s.kind })),
  })).filter((group) => group.forms.length > 0);

  return (
    <div className={`sf sf-theme-${theme}`}>
      <header className="sf-hero">
        <WorkspaceNav audience="staff" />
        <div className="sf-hero-topline">
          <span>Ecology Consulting - Staff services</span>
          <button className="sf-theme-toggle" type="button" onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")} aria-label={`Use ${theme === "dark" ? "light" : "dark"} theme`}>
            {theme === "dark" ? "Light theme" : "Dark theme"}
          </button>
        </div>
        <h1>WHS &amp; EC Forms</h1>
        <p>
          Field forms, WHS reports and approved internal governance in one
          place. Submissions are saved to your history and route to the
          appropriate administrator for review.
        </p>
      </header>
      {submissionFeedback}
      {error ? (
        <p className="sf-error">
          <AlertCircle size={15} /> {error}
        </p>
      ) : null}
      {message ? (
        <p className="sf-success">
          <CheckCircle2 size={15} /> {message}
        </p>
      ) : null}
      <div className="sf-hub-actions">
        <a className="sf-service-request-link" href="/staff/service-requests?workspace=staffforms">
          <CalendarDays size={15} /> Leave, training and equipment requests
        </a>
        <button className="sf-history-btn" onClick={() => setView("history")}>
          <History size={15} /> View my WHS submission history
        </button>
        <button className="sf-history-btn" onClick={() => setView("biological-history")}>
          <History size={15} /> My biological reports
        </button>
      </div>
      <BlankWhsFormPrint />

      {byGroup.map((g) => (
        <section key={g.label} className="sf-group">
          <div className="sf-group-label">{g.label}</div>
          <div className="sf-cards">
            {g.forms.map((f) => {
              const m = CARD_META[f.key] || {};
              return (
                <button
                  key={f.key}
                  className="sf-card"
                  onClick={() => openForm(f.key)}
                >
                  <div
                    className="sf-card-photo"
                    style={{
                      backgroundImage: `url('/assets/${m.photo || "wattle"}.png')`,
                    }}
                  >
                    <div className="sf-card-code">
                      {m.code || ""}
                      {m.rev ? ` · ${m.rev}` : ""}
                    </div>
                    <div className="sf-card-title">{f.label}</div>
                  </div>
                  <div className="sf-card-body">
                    <p className="sf-card-desc">
                      {m.desc || BLURBS[f.key] || ""}
                    </p>
                    <div className="sf-card-foot">
                      <span className="sf-card-pill">
                        {m.status || "READY"}
                      </span>
                      <span className="sf-card-open">OPEN FORM →</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      ))}

      <div className="sf-doc-control">
        <div className="sf-doc-control-label">Document control</div>
        <p>
          Complete on screen, sign with your finger, then press{" "}
          <strong>Submit form</strong>. The submitted copy — signatures and all
          — lands in <strong>Admin › WHS Monitoring</strong>, where it's
          recorded for the compliance audit. Never edit a controlled template —
          request a revision through the admin portal.
        </p>
      </div>
    </div>
  );
}
