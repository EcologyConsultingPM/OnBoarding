"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Plus,
  X,
  Link as LinkIcon,
  Download,
  RotateCcw,
  Check,
  Pencil,
  ChevronDown,
  ChevronRight,
  FileText,
  LogOut,
  ShieldCheck,
  Users2,
  Lock,
  Unlock,
  Loader2,
  CheckCircle2,
  AlertCircle,
  BookOpen,
  PlayCircle,
  Settings,
  Home as HomeIcon,
  ClipboardList,
  Building2,
  Leaf,
  TrendingUp,
  BarChart3,
  Send,
  ArrowUpRight,
  Clock3,
  BellRing,
  LifeBuoy,
  Eye,
  ClipboardCheck,
  CalendarDays,
} from "lucide-react";
import { useAuth } from "../lib/AuthProvider";
import { supabase } from "../lib/supabaseClient";
import * as db from "../lib/data";
import { whsFormDisplayTitle } from "../lib/formSchemas";
import ResourceLibrary from "./ResourceLibrary";
import AdminProjectSetup from "./AdminProjectSetup";
import StaffCapacityPlanner from "./StaffCapacityPlanner";
import AdminRemoteOps from "./AdminRemoteOps";
import AdminQuotePipeline from "./AdminQuotePipeline";
import ProjectHealthReport from "./ProjectHealthReport";
import AdminProjectTracker from "./AdminProjectTracker";
import ProjectCloseOut, { ProjectCloseOutSelector } from "./ProjectCloseOut";
import ProjectQADashboard from "./ProjectQADashboard";
import AdminWhsGovernance from "./AdminWhsGovernance";
import AdminInternalRegisters from "./AdminInternalRegisters";
import AdminRegulatoryWatch from "./AdminRegulatoryWatch";
import WhsEcFormsDomain from "./WhsEcFormsDomain";
import AdminServiceRequests from "./AdminServiceRequests";
import AdminLearningLibrary from "./AdminLearningLibrary";
import StaffLearningLibrary from "./StaffLearningLibrary";
import SaasDomainVideos from "./SaasDomainVideos";
import PortalManagement from "./PortalManagement";
import { DraftOnboarding, MyOnboarding } from "./AssignedOnboarding";
import BlankInductionPrintButton from "./BlankInductionPrintButton";
import AdminOnboardingAssignments from "./AdminOnboardingAssignments";
import StaffPortalTaskCalendar from "./StaffPortalTaskCalendar";
import Noticeboard from "./Noticeboard";
import SpeciesProfiles from "./SpeciesProfiles";
import AdminSpeciesProfiles from "./AdminSpeciesProfiles";
import PortalVisibilityManager from "./PortalVisibilityManager";

/* ---------------------------------------------------------------
   Auto-save status tracker (module-level pub/sub)
   Any save wrapped in saveTracked() reports "saving" while in flight
   and "saved"/"error" when it settles, so the header can show a live
   auto-save indicator without threading props through every component.
----------------------------------------------------------------- */
const saveListeners = new Set();
let pendingSaves = 0;
function emitSaveStatus(status) {
  saveListeners.forEach((fn) => fn(status));
}
function onSaveStatus(fn) {
  saveListeners.add(fn);
  return () => saveListeners.delete(fn);
}
async function saveTracked(fn) {
  pendingSaves += 1;
  emitSaveStatus("saving");
  try {
    await fn();
    pendingSaves = Math.max(0, pendingSaves - 1);
    if (pendingSaves === 0) emitSaveStatus("saved");
  } catch (e) {
    pendingSaves = Math.max(0, pendingSaves - 1);
    emitSaveStatus("error");
    throw e;
  }
}

const C = {
  bg: "#f4f4ee",
  ink: "#23301f",
  inkSoft: "#6b755f",
  inkFaint: "#8a927c",
  line: "#e3e6d8",
  lineSoft: "#edf0e3",
  lineFaint: "#f0f2e6",
  green900: "#16371f",
  green800: "#1e4d2b",
  green700: "#24522a",
  green600: "#2c4426",
  green500: "#35692f",
  green400: "#3d7a35",
  green300: "#5b8f45",
  green200: "#6ea24f",
  greenTint: "#e6efd8",
  greenTintSoft: "#eef3e4",
  cream: "#cfe3b8",
  amber: "#b08948",
  amberLight: "#c9a25e",
  amberBg: "#fbf6ea",
  amberText: "#7a6233",
  rust: "#c05a4a",
  cardBg: "#ffffff",
  // ── Editorial redesign tokens (from the design mockup) ──
  paper: "#f5f2ea",
  paperCard: "#fffdf8",
  paperAlt: "#efece2",
  forest: "var(--ec-forest, #244638)",
  forestDeep: "var(--ec-forest, #244638)",
  eucalypt: "var(--ec-green, #3B7438)",
  eucalyptDark: "var(--ec-forest, #244638)",
  inkDeep: "#12211a",
  sage: "var(--ec-sage-text, #4B5F48)",
  sageText: "#3a4740",
  sageSoft: "#5b6a5f",
  gold: "#e7c979",
  goldDeep: "#c9962a",
  teal: "var(--ec-forest, #244638)",
  tealBright: "var(--ec-blue, #4197D0)",
  rustAccent: "#b5352a",
  plum: "#7d3b5c",
  ochre: "#a34a32",
  hair: "rgba(18,33,26,.1)",
  hairSoft: "rgba(18,33,26,.07)",
};
const SERIF = "var(--ec-font, 'Quicksand', sans-serif)";
const MONO = "var(--ec-font, 'Quicksand', sans-serif)";
const FONT = "var(--ec-font, 'Quicksand', sans-serif)";
const uid = () => Math.random().toString(36).slice(2, 10);

function pct(done, total) {
  return total ? Math.round((done / total) * 100) : 0;
}
function sectionCounts(section) {
  const total = section.items.length;
  return { done: section.items.filter((i) => i.done).length, total };
}
function phaseCounts(phase) {
  let done = 0,
    total = 0;
  phase.sections.forEach((s) => {
    const c = sectionCounts(s);
    done += c.done;
    total += c.total;
  });
  return { done, total };
}
function moduleCounts(mod) {
  const total = mod.subheadings.length;
  return { done: mod.subheadings.filter((s) => s.done).length, total };
}
function monthCounts(month) {
  let done = 0,
    total = 0;
  month.modules.forEach((m) => {
    const c = moduleCounts(m);
    done += c.done;
    total += c.total;
  });
  return { done, total };
}
function ldCounts(ldMonths) {
  let done = 0,
    total = 0;
  ldMonths.forEach((m) => {
    const c = monthCounts(m);
    done += c.done;
    total += c.total;
  });
  return { done, total };
}

const inputStyle = (dashed) => ({
  border: `1px ${dashed ? "dashed" : "solid"} #e6e8da`,
  background: "#fafbf4",
  borderRadius: 8,
  padding: "7px 9px",
  fontSize: 13,
  fontWeight: 600,
  color: C.ink,
  width: "100%",
  outline: "none",
  fontFamily: FONT,
  boxSizing: "border-box",
});
const smallBtn = {
  borderRadius: 6,
  padding: "5px 10px",
  fontSize: 12,
  fontWeight: 800,
  cursor: "pointer",
  fontFamily: FONT,
};
const addSmallBtn = {
  display: "flex",
  alignItems: "center",
  gap: 5,
  background: "none",
  border: "none",
  color: C.green500,
  fontSize: 12,
  fontWeight: 800,
  cursor: "pointer",
  padding: 0,
  fontFamily: FONT,
};

function Toast({ text }) {
  if (!text) return null;
  return (
    <div
      data-print="hide"
      style={{
        position: "fixed",
        bottom: 20,
        right: 20,
        background: C.green800,
        color: "#fdfdf8",
        padding: "9px 16px",
        borderRadius: 8,
        fontFamily: FONT,
        fontSize: 13,
        boxShadow: "0 4px 14px rgba(0,0,0,0.2)",
        zIndex: 100,
      }}
    >
      {text}
    </div>
  );
}
/* ---------------------------------------------------------------
   Links — staff read/click only; admin can add & remove
----------------------------------------------------------------- */

function LinksCell({ links, canEdit, onAdd, onRemove }) {
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");

  const submit = () => {
    if (!label.trim() || !url.trim()) return;
    let u = url.trim();
    if (!/^https?:\/\//i.test(u)) u = "https://" + u;
    onAdd(label.trim(), u);
    setLabel("");
    setUrl("");
    setAdding(false);
  };

  return (
    <div
      style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}
    >
      {links.map((l) => (
        <div
          key={l.id}
          style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}
        >
          <LinkIcon size={11} color={C.green500} style={{ flexShrink: 0 }} />
          <a
            href={l.url}
            target="_blank"
            rel="noreferrer"
            style={{
              fontSize: 12.5,
              fontWeight: 700,
              color: C.green500,
              textDecoration: "none",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {l.label}
          </a>
          {canEdit && (
            <button
              data-print="hide"
              onClick={() => onRemove(l.id)}
              style={{
                background: "none",
                border: "none",
                color: C.inkFaint,
                cursor: "pointer",
                padding: 0,
                flexShrink: 0,
              }}
            >
              <X size={11} />
            </button>
          )}
        </div>
      ))}
      {canEdit &&
        (adding ? (
          <div
            style={{ display: "flex", flexDirection: "column", gap: 4 }}
            data-print="hide"
          >
            <input
              autoFocus
              placeholder="Label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              style={inputStyle(true)}
            />
            <div style={{ display: "flex", gap: 4 }}>
              <input
                placeholder="URL"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && submit()}
                style={{ ...inputStyle(true), flex: 1 }}
              />
              <button
                onClick={submit}
                style={{
                  ...smallBtn,
                  background: C.green400,
                  color: "#fff",
                  border: "none",
                }}
              >
                Add
              </button>
              <button
                onClick={() => setAdding(false)}
                style={{
                  ...smallBtn,
                  background: "none",
                  border: "none",
                  color: C.inkFaint,
                }}
              >
                ✕
              </button>
            </div>
          </div>
        ) : (
          <button
            data-print="hide"
            onClick={() => setAdding(true)}
            style={addSmallBtn}
          >
            <Plus size={11} /> Link
          </button>
        ))}
    </div>
  );
}

/* ---------------------------------------------------------------
   Item row: Done / (Item) / Date / Notes / Links
   - done/date/notes: any signed-in user (staff + admin)
   - label + links add/remove: admin only
----------------------------------------------------------------- */

function ItemRow({
  item,
  showDate,
  isAdmin,
  onProgress,
  onLinkAdd,
  onLinkRemove,
  onRename,
  onRemove,
}) {
  const [editingLabel, setEditingLabel] = useState(false);
  const cols = showDate
    ? "34px minmax(0,1.3fr) 100px minmax(0,1fr) minmax(0,0.85fr)"
    : "34px minmax(0,1.3fr) minmax(0,1fr) minmax(0,0.85fr)";
  const hasComment = !!item.comment;
  return (
    <div
      style={{ borderBottom: `1px solid ${C.lineFaint}`, padding: "10px 0" }}
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: cols,
          gap: 12,
          alignItems: "start",
        }}
      >
        <button
          className="check-box"
          onClick={() =>
            onProgress({
              done: !item.done,
              date: !item.done
                ? item.date ||
                  new Date().toLocaleDateString("en-AU", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })
                : item.date,
            })
          }
          style={{
            width: 26,
            height: 26,
            borderRadius: 8,
            border: `2px solid ${item.done ? C.green400 : "#c2cdb6"}`,
            background: item.done ? C.green400 : "#fff",
            color: "#fff",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          {item.done && <Check size={14} />}
        </button>

        {isAdmin && editingLabel ? (
          <input
            autoFocus
            defaultValue={item.title}
            onBlur={(e) => {
              onRename(e.target.value || item.title);
              setEditingLabel(false);
            }}
            onKeyDown={(e) => e.key === "Enter" && e.target.blur()}
            style={{ ...inputStyle(false), fontWeight: 700 }}
          />
        ) : (
          <span
            onClick={() => isAdmin && setEditingLabel(true)}
            style={{
              fontSize: 14.5,
              fontWeight: 700,
              color: C.green600,
              lineHeight: 1.35,
              paddingTop: 4,
              cursor: isAdmin ? "pointer" : "default",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            {item.title}
            {isAdmin && (
              <Pencil size={11} style={{ opacity: 0.35 }} data-print="hide" />
            )}
            {isAdmin && (
              <button
                data-print="hide"
                onClick={onRemove}
                title="Remove row"
                style={{
                  background: "none",
                  border: "none",
                  color: C.inkFaint,
                  cursor: "pointer",
                  padding: 0,
                  marginLeft: "auto",
                }}
              >
                <X size={13} />
              </button>
            )}
          </span>
        )}

        {showDate && (
          <input
            value={item.date}
            onChange={(e) => onProgress({ date: e.target.value })}
            placeholder="Date"
            style={inputStyle(false)}
          />
        )}
        <textarea
          value={item.notes}
          onChange={(e) => onProgress({ notes: e.target.value })}
          placeholder="Notes"
          rows={1}
          style={{ ...inputStyle(false), resize: "vertical", fontWeight: 600 }}
        />
        <LinksCell
          links={item.links}
          canEdit={isAdmin}
          onAdd={onLinkAdd}
          onRemove={onLinkRemove}
        />
      </div>

      {(isAdmin || hasComment) && (
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 8,
            marginTop: 8,
            marginLeft: 46,
            background: C.amberBg,
            border: `1px solid ${C.amberLight}`,
            borderRadius: 8,
            padding: "7px 10px",
          }}
        >
          <span
            style={{
              fontSize: 10.5,
              fontWeight: 900,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
              color: C.amberText,
              paddingTop: 3,
              flexShrink: 0,
            }}
          >
            Admin note
          </span>
          {isAdmin ? (
            <textarea
              defaultValue={item.comment}
              onBlur={(e) => onProgress({ comment: e.target.value })}
              placeholder="Feedback visible to the staff member…"
              rows={1}
              style={{
                ...inputStyle(false),
                flex: 1,
                background: "#fff",
                resize: "vertical",
                fontSize: 12.5,
              }}
            />
          ) : (
            <span
              style={{ fontSize: 12.5, fontWeight: 600, color: C.amberText }}
            >
              {item.comment}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
/* ---------------------------------------------------------------
   Mentor chip — confirmed mentor for a section
----------------------------------------------------------------- */

function MentorChip({ mentor, isAdmin, onSave }) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <input
        autoFocus
        defaultValue={mentor}
        onBlur={(e) => {
          onSave(e.target.value);
          setEditing(false);
        }}
        onKeyDown={(e) => e.key === "Enter" && e.target.blur()}
        placeholder="Mentor name"
        style={{
          fontFamily: FONT,
          fontSize: 12.5,
          fontWeight: 700,
          border: `1px solid ${C.line}`,
          borderRadius: 20,
          padding: "5px 12px",
          width: 140,
        }}
      />
    );
  }
  if (!mentor && !isAdmin) return null;
  return (
    <span
      onClick={() => isAdmin && setEditing(true)}
      title="Confirmed mentor for this section"
      style={{
        fontFamily: FONT,
        fontSize: 12,
        fontWeight: 700,
        color: C.green500,
        background: "#EAF3E0",
        padding: "5px 12px",
        borderRadius: 20,
        flexShrink: 0,
        cursor: isAdmin ? "pointer" : "default",
        display: "flex",
        alignItems: "center",
        gap: 5,
      }}
    >
      <Users2 size={11} /> {mentor || "Add mentor"}
    </span>
  );
}

/* ---------------------------------------------------------------
   Section card
----------------------------------------------------------------- */

function SectionCard({ section, isAdmin, showDate = true, onMutate, onToast }) {
  const { done, total } = sectionCounts(section);
  const complete = total > 0 && done === total;
  const cols = showDate
    ? "34px minmax(0,1.3fr) 100px minmax(0,1fr) minmax(0,0.85fr)"
    : "34px minmax(0,1.3fr) minmax(0,1fr) minmax(0,0.85fr)";

  // Per-item debounce so typing into Date/Notes/Admin note doesn't fire a
  // network write on every keystroke. Checkbox toggles save immediately.
  const saveTimers = React.useRef({});
  const pendingPatch = React.useRef({});
  const flush = (itemId) => {
    const patch = pendingPatch.current[itemId];
    if (!patch) return;
    pendingPatch.current[itemId] = null;
    // Admin comment is a shared per-item field; done/date/notes are the
    // signed-in user's own onboarding progress (staff_progress).
    const { comment, ...prog } = patch;
    if (comment !== undefined) {
      saveTracked(() => db.updateAdminComment(itemId, comment)).catch(() =>
        onToast("Couldn't save comment"),
      );
    }
    if (Object.keys(prog).length) {
      saveTracked(() => db.saveMyProgress(itemId, prog)).catch(() =>
        onToast("Couldn't save — try again"),
      );
    }
  };
  const progress = (itemId, patch) => {
    onMutate((d) => {
      const it = section.items.find((i) => i.id === itemId);
      Object.assign(it, patch);
    });
    pendingPatch.current[itemId] = {
      ...(pendingPatch.current[itemId] || {}),
      ...patch,
    };
    clearTimeout(saveTimers.current[itemId]);
    if ("done" in patch) {
      flush(itemId);
      return;
    }
    saveTimers.current[itemId] = setTimeout(() => flush(itemId), 700);
  };
  const addRow = async () => {
    const label = window.prompt("Item name");
    if (!label) return;
    try {
      const item = await db.addItem(
        { section_id: section.id },
        label,
        section.items.length,
      );
      onMutate((d) => {
        section.items.push({
          id: item.id,
          title: label,
          showDate: true,
          done: false,
          date: "",
          notes: "",
          comment: "",
          links: [],
        });
      });
    } catch {
      onToast("Couldn't add row");
    }
  };
  const saveMentor = async (mentor) => {
    onMutate((d) => {
      section.mentor = mentor;
    });
    saveTracked(() => db.updateSectionMentor(section.id, mentor)).catch(() =>
      onToast("Couldn't save mentor"),
    );
  };

  return (
    <div
      style={{
        background: C.cardBg,
        border: `1px solid ${C.line}`,
        borderRadius: 16,
        overflow: "hidden",
        boxShadow: "0 2px 10px rgba(35,48,31,0.05)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 14,
          padding: "16px 22px",
          background: `linear-gradient(100deg, ${C.greenTintSoft}, #f8f9f1 70%)`,
          borderBottom: `1px solid ${C.line}`,
        }}
      >
        <div
          style={{
            width: 8,
            height: 28,
            borderRadius: 99,
            background: `linear-gradient(180deg, ${C.green400}, ${C.green200})`,
            flexShrink: 0,
          }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <h3
            style={{
              margin: 0,
              fontSize: 17,
              fontWeight: 900,
              color: C.ink,
              fontFamily: FONT,
            }}
          >
            {section.title}
          </h3>
          {section.note && (
            <div
              style={{
                fontSize: 12.5,
                fontWeight: 600,
                color: C.inkSoft,
                marginTop: 2,
              }}
            >
              {section.note}
            </div>
          )}
        </div>
        <MentorChip
          mentor={section.mentor}
          isAdmin={isAdmin}
          onSave={saveMentor}
        />
        <span
          style={{
            fontSize: 12.5,
            fontWeight: 800,
            color: complete ? "#fff" : C.green500,
            background: complete ? C.green400 : C.greenTint,
            borderRadius: 99,
            padding: "4px 12px",
            flexShrink: 0,
          }}
        >
          {done} / {total}
        </span>
      </div>
      <div style={{ padding: "8px 22px 18px" }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: cols,
            gap: 12,
            padding: "10px 0 6px",
            fontSize: 11,
            fontWeight: 900,
            letterSpacing: "0.09em",
            textTransform: "uppercase",
            color: C.inkFaint,
            borderBottom: `1px solid ${C.lineSoft}`,
          }}
        >
          <span>Done</span>
          <span>Item</span>
          {showDate && <span>Date</span>}
          <span>Notes</span>
          <span>Links</span>
        </div>
        {section.items.map((item) => (
          <ItemRow
            key={item.id}
            item={item}
            showDate={showDate}
            isAdmin={isAdmin}
            onProgress={(patch) => progress(item.id, patch)}
            onLinkAdd={async (label, url) => {
              try {
                const link = await db.addLink(
                  item.id,
                  label,
                  url,
                  item.links.length,
                );
                onMutate((d) => {
                  item.links.push({ id: link.id, label, url });
                });
              } catch {
                onToast("Couldn't add link");
              }
            }}
            onLinkRemove={async (linkId) => {
              try {
                await db.removeLink(linkId);
                onMutate((d) => {
                  item.links = item.links.filter((l) => l.id !== linkId);
                });
              } catch {
                onToast("Couldn't remove link");
              }
            }}
            onRename={async (label) => {
              try {
                await db.renameItem(item.id, label);
                onMutate((d) => {
                  item.title = label;
                });
              } catch {
                onToast("Couldn't rename row");
              }
            }}
            onRemove={async () => {
              if (!window.confirm(`Remove "${item.title}"?`)) return;
              try {
                await db.deleteItem(item.id);
                onMutate((d) => {
                  section.items = section.items.filter((i) => i.id !== item.id);
                });
              } catch {
                onToast("Couldn't remove row");
              }
            }}
          />
        ))}
        {isAdmin && (
          <button
            onClick={addRow}
            data-print="hide"
            style={{
              marginTop: 12,
              display: "flex",
              alignItems: "center",
              gap: 8,
              border: `1px dashed #b7c4a8`,
              background: "#f8faf2",
              color: C.green500,
              borderRadius: 10,
              padding: "8px 16px",
              fontSize: 13,
              fontWeight: 800,
              cursor: "pointer",
              fontFamily: FONT,
            }}
          >
            <Plus size={13} /> Add row
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   Phase block
----------------------------------------------------------------- */

function PhaseBlock({ phase, num, isAdmin, onMutate, onToast }) {
  const { done, total } = phaseCounts(phase);
  const p = pct(done, total);

  return (
    <section
      id={`phase-${phase.id}`}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 20,
        scrollMarginTop: 74,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          borderRadius: 16,
          padding: "18px 24px",
          background: `linear-gradient(120deg, ${C.green800} 0%, ${C.green500} 55%, ${C.green300} 100%)`,
          color: "#fdfdf8",
          boxShadow: "0 6px 18px rgba(30,77,43,0.22)",
        }}
      >
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: 12,
            background: "rgba(255,255,255,0.16)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 18,
            fontWeight: 900,
            color: "#e8f0d8",
            flexShrink: 0,
          }}
        >
          {num}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2
            style={{
              margin: 0,
              fontSize: 24,
              fontWeight: 900,
              letterSpacing: "-0.01em",
              fontFamily: FONT,
            }}
          >
            {phase.label}
          </h2>
          <div
            style={{
              fontSize: 13,
              fontWeight: 700,
              color: C.cream,
              marginTop: 2,
            }}
          >
            {phase.subtitle}
          </div>
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexShrink: 0,
          }}
        >
          <div
            style={{
              width: 110,
              height: 8,
              borderRadius: 99,
              background: "rgba(255,255,255,0.2)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                height: "100%",
                borderRadius: 99,
                background: "#d5e4b5",
                width: `${p}%`,
                transition: "width 0.4s ease",
              }}
            />
          </div>
          <span style={{ fontSize: 13, fontWeight: 800, color: "#e8f0d8" }}>
            {p}%
          </span>
        </div>
      </div>
      {phase.sections.map((s) => (
        <SectionCard
          key={s.id}
          section={s}
          isAdmin={isAdmin}
          onMutate={onMutate}
          onToast={onToast}
        />
      ))}
    </section>
  );
}
function BulletListView({ items, editable, onChange, placeholder }) {
  if (!editable) {
    return (
      <ul
        style={{
          margin: 0,
          paddingLeft: 18,
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        {items.length === 0 && (
          <li style={{ color: C.inkFaint, listStyle: "none", marginLeft: -18 }}>
            —
          </li>
        )}
        {items.map((v, i) => (
          <li key={i} style={{ fontSize: 13.5, color: C.ink, fontWeight: 600 }}>
            {v}
          </li>
        ))}
      </ul>
    );
  }
  const update = (i, val) => {
    const next = [...items];
    next[i] = val;
    onChange(next);
  };
  const remove = (i) => onChange(items.filter((_, idx) => idx !== i));
  const add = () => onChange([...items, ""]);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {items.map((v, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ color: C.green400, fontWeight: 900 }}>•</span>
          <input
            value={v}
            onChange={(e) => update(i, e.target.value)}
            placeholder={placeholder}
            style={{ ...inputStyle(false), flex: 1 }}
          />
          <button
            onClick={() => remove(i)}
            style={{
              background: "none",
              border: "none",
              color: C.inkFaint,
              cursor: "pointer",
            }}
          >
            <X size={13} />
          </button>
        </div>
      ))}
      <button onClick={add} style={addSmallBtn}>
        <Plus size={12} /> Add
      </button>
    </div>
  );
}

function MiniChecklistView({ items, editable, onChange }) {
  if (!editable) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {items.length === 0 && (
          <span style={{ color: C.inkFaint, fontSize: 13 }}>—</span>
        )}
        {items.map((it, i) => (
          <div
            key={i}
            style={{ display: "flex", alignItems: "center", gap: 8 }}
          >
            <span
              style={{
                width: 18,
                height: 18,
                borderRadius: 5,
                border: `2px solid ${it.done ? C.green400 : "#c2cdb6"}`,
                background: it.done ? C.green400 : "#fff",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {it.done && <Check size={11} color="#fff" />}
            </span>
            <span
              style={{
                fontSize: 13.5,
                fontWeight: 600,
                color: it.done ? C.inkSoft : C.ink,
                textDecoration: it.done ? "line-through" : "none",
              }}
            >
              {it.label || "—"}
            </span>
          </div>
        ))}
      </div>
    );
  }
  const toggle = (i) =>
    onChange(
      items.map((it, idx) => (idx === i ? { ...it, done: !it.done } : it)),
    );
  const setLabel = (i, label) =>
    onChange(items.map((it, idx) => (idx === i ? { ...it, label } : it)));
  const remove = (i) => onChange(items.filter((_, idx) => idx !== i));
  const add = () => onChange([...items, { label: "", done: false }]);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {items.map((it, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button
            onClick={() => toggle(i)}
            className="check-box"
            style={{
              width: 20,
              height: 20,
              borderRadius: 6,
              border: `2px solid ${it.done ? C.green400 : "#c2cdb6"}`,
              background: it.done ? C.green400 : "#fff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            {it.done && <Check size={12} color="#fff" />}
          </button>
          <input
            value={it.label}
            onChange={(e) => setLabel(i, e.target.value)}
            placeholder="Describe this item"
            style={{ ...inputStyle(false), flex: 1 }}
          />
          <button
            onClick={() => remove(i)}
            style={{
              background: "none",
              border: "none",
              color: C.inkFaint,
              cursor: "pointer",
            }}
          >
            <X size={13} />
          </button>
        </div>
      ))}
      <button onClick={add} style={addSmallBtn}>
        <Plus size={12} /> Add
      </button>
    </div>
  );
}

function MaterialsListView({ materials, editable, onChange }) {
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [type, setType] = useState("doc");
  const submit = () => {
    if (!label.trim()) return;
    let u = url.trim();
    if (u && !/^https?:\/\//i.test(u)) u = "https://" + u;
    onChange([...materials, { type, label: label.trim(), url: u }]);
    setLabel("");
    setUrl("");
  };
  const remove = (i) => onChange(materials.filter((_, idx) => idx !== i));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {materials.length === 0 && !editable && (
        <span style={{ color: C.inkFaint, fontSize: 13 }}>—</span>
      )}
      {materials.map((m, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 16 }}>
            {m.type === "video" ? "🎥" : "📄"}
          </span>
          {m.url ? (
            <a
              href={m.url}
              target="_blank"
              rel="noreferrer"
              style={{
                fontSize: 14,
                fontWeight: 700,
                color: C.green500,
                flex: 1,
              }}
            >
              {m.label}
            </a>
          ) : (
            <span
              style={{ fontSize: 14, fontWeight: 700, color: C.ink, flex: 1 }}
            >
              {m.label}
            </span>
          )}
          {editable && (
            <button
              onClick={() => remove(i)}
              style={{
                background: "none",
                border: "none",
                color: C.inkFaint,
                cursor: "pointer",
              }}
            >
              <X size={13} />
            </button>
          )}
        </div>
      ))}
      {editable && (
        <div
          style={{
            display: "flex",
            gap: 6,
            alignItems: "center",
            marginTop: 4,
          }}
        >
          <button
            onClick={() => setType(type === "doc" ? "video" : "doc")}
            title="Toggle document / video"
            style={{
              border: `1px solid ${C.line}`,
              borderRadius: 8,
              background: "#fff",
              cursor: "pointer",
              padding: "6px 9px",
              fontSize: 14,
            }}
          >
            {type === "video" ? "🎥" : "📄"}
          </button>
          <input
            placeholder="Material name"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            style={{ ...inputStyle(false), flex: 1.2 }}
          />
          <input
            placeholder="Link (optional)"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            style={{ ...inputStyle(false), flex: 1.2 }}
          />
          <button
            onClick={submit}
            style={{
              ...smallBtn,
              background: C.green400,
              color: "#fff",
              border: "none",
            }}
          >
            Add
          </button>
        </div>
      )}
    </div>
  );
}

const fieldLabel = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  fontSize: 12.5,
  fontWeight: 800,
  color: C.amberText,
  fontFamily: FONT,
};
const fieldTitle = {
  fontSize: 12.5,
  fontWeight: 900,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: C.amberText,
  marginBottom: 8,
  fontFamily: FONT,
};

function SignOffCard({ signoff, editable, onSave }) {
  const [local, setLocal] = useState(signoff);
  useEffect(() => setLocal(signoff), [signoff]);
  const set = (patch) => {
    const next = { ...local, ...patch };
    setLocal(next);
    onSave(next);
  };

  const Field = ({ label, value, field, textarea }) =>
    editable ? (
      <label style={fieldLabel}>
        {label}
        {textarea ? (
          <textarea
            value={local[field]}
            onChange={(e) => set({ [field]: e.target.value })}
            rows={2}
            style={{ ...inputStyle(false), resize: "vertical" }}
          />
        ) : (
          <input
            value={local[field]}
            onChange={(e) => set({ [field]: e.target.value })}
            style={inputStyle(false)}
          />
        )}
      </label>
    ) : (
      <div>
        <div style={fieldTitle}>{label}</div>
        <div style={{ fontSize: 13.5, color: C.ink, fontWeight: 600 }}>
          {value || "—"}
        </div>
      </div>
    );

  return (
    <div
      style={{
        background: C.amberBg,
        border: `2px dashed ${C.amberLight}`,
        borderRadius: 16,
        padding: "20px 24px",
        display: "flex",
        flexDirection: "column",
        gap: 18,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span
          style={{
            fontSize: 11,
            fontWeight: 900,
            letterSpacing: "0.09em",
            textTransform: "uppercase",
            color: "#fff",
            background: C.amber,
            borderRadius: 6,
            padding: "4px 10px",
          }}
        >
          Sign-Off
        </span>
        <h4
          style={{
            margin: 0,
            fontSize: 16,
            fontWeight: 900,
            color: C.amberText,
            fontFamily: FONT,
          }}
        >
          Assessment &amp; sign-off record
        </h4>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Field
          label="Target Completion"
          value={local.targetCompletion}
          field="targetCompletion"
        />
        <Field label="Subject Matter Expert" value={local.sme} field="sme" />
      </div>

      <Field
        label="Overview"
        value={local.overview}
        field="overview"
        textarea
      />

      <div>
        <div style={fieldTitle}>Learning Outcomes</div>
        <BulletListView
          items={local.learningOutcomes}
          editable={editable}
          onChange={(v) => set({ learningOutcomes: v })}
          placeholder="Understand…"
        />
      </div>

      <div>
        <div style={fieldTitle}>Training Materials</div>
        <MaterialsListView
          materials={local.materials}
          editable={editable}
          onChange={(v) => set({ materials: v })}
        />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <div>
          <div style={fieldTitle}>Assessment</div>
          <MiniChecklistView
            items={local.assessment}
            editable={editable}
            onChange={(v) => set({ assessment: v })}
          />
        </div>
        <div>
          <div style={fieldTitle}>Evidence</div>
          <MiniChecklistView
            items={local.evidence}
            editable={editable}
            onChange={(v) => set({ evidence: v })}
          />
        </div>
      </div>

      <div>
        <div style={fieldTitle}>Assessment Outcome</div>
        {editable ? (
          <div style={{ display: "flex", gap: 10 }}>
            {["Still Developing", "Competent"].map((label) => {
              const active = local.outcome === label;
              return (
                <button
                  key={label}
                  className="check-box"
                  onClick={() => set({ outcome: active ? null : label })}
                  style={{
                    border: `1.5px solid ${active ? C.green400 : C.line}`,
                    background: active ? C.green400 : "#fff",
                    color: active ? "#fff" : C.ink,
                    borderRadius: 99,
                    padding: "8px 18px",
                    fontSize: 13,
                    fontWeight: 800,
                    cursor: "pointer",
                    fontFamily: FONT,
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        ) : (
          <span
            style={{
              fontSize: 13.5,
              fontWeight: 700,
              color: local.outcome === "Competent" ? C.green500 : C.inkSoft,
            }}
          >
            {local.outcome || "Not yet assessed"}
          </span>
        )}
      </div>

      <Field label="Assessed By" value={local.assessedBy} field="assessedBy" />

      <div
        style={{
          borderTop: `1px solid ${C.amberLight}`,
          paddingTop: 16,
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 16,
        }}
      >
        <Field
          label="SME Sign-Off — Name"
          value={local.signName}
          field="signName"
        />
        <Field label="Date" value={local.signDate} field="signDate" />
      </div>
    </div>
  );
}
// Rough match from a Month 1 module's title to its Resource Library topic
// folder — good enough for a "related resources" link, not meant to be
// exhaustive or exact for every possible module title an admin might add.
function matchLibraryTopic(title) {
  const t = (title || "").toLowerCase();
  if (
    t.includes("legislation") ||
    t.includes("pathway") ||
    t.includes("approval")
  )
    return "Pathways & Legislation";
  if (t.includes("flora") || t.includes("habitat")) return "Flora";
  if (t.includes("fauna")) return "Fauna";
  if (t.includes("report")) return "Reporting";
  if (t.includes("gis") || t.includes("mapping") || t.includes("spatial"))
    return "GIS";
  if (t.includes("business") || t.includes("operations"))
    return "Business Operations";
  if (t.includes("project") || t.includes("delivery")) return "Projects";
  return null;
}

function ModuleBlock({
  month,
  module,
  idx,
  isAdmin,
  onMutate,
  onToast,
  onGoToLibraryTopic,
}) {
  const [open, setOpen] = useState(idx === 0);
  const [editingTitle, setEditingTitle] = useState(false);
  const { done, total } = moduleCounts(module);
  const p = pct(done, total);
  const saveTimer = React.useRef(null);
  const libraryTopic = matchLibraryTopic(module.title);

  const saveTimers = React.useRef({});
  const pendingPatch = React.useRef({});
  const flush = (itemId) => {
    const patch = pendingPatch.current[itemId];
    if (!patch) return;
    pendingPatch.current[itemId] = null;
    saveTracked(() => db.saveItemProgress(itemId, patch, undefined)).catch(() =>
      onToast("Couldn't save — try again"),
    );
  };
  const progress = (itemId, patch) => {
    onMutate((d) => {
      Object.assign(
        module.subheadings.find((s) => s.id === itemId),
        patch,
      );
    });
    pendingPatch.current[itemId] = {
      ...(pendingPatch.current[itemId] || {}),
      ...patch,
    };
    clearTimeout(saveTimers.current[itemId]);
    if ("done" in patch) {
      flush(itemId);
      return;
    }
    saveTimers.current[itemId] = setTimeout(() => flush(itemId), 700);
  };

  const saveSignoff = (next) => {
    onMutate((d) => {
      module.signoff = next;
    });
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveTracked(() => db.updateSignoff(module.id, next)).catch(() =>
        onToast("Couldn't save sign-off"),
      );
    }, 500);
  };

  const saveTitle = (title) => {
    const clean = title.trim() || module.title;
    onMutate((d) => {
      module.title = clean;
    });
    setEditingTitle(false);
    saveTracked(() => db.updateModule(module.id, { title: clean })).catch(() =>
      onToast("Couldn't save module heading"),
    );
  };

  const deleteModule = async () => {
    if (!window.confirm(`Delete "${module.title}" and all its content?`))
      return;
    try {
      await db.deleteModule(module.id);
      onMutate((d) => {
        month.modules = month.modules.filter((m) => m.id !== module.id);
      });
    } catch {
      onToast("Couldn't delete module");
    }
  };

  const addTopic = async () => {
    const label = window.prompt("Topic name");
    if (!label) return;
    try {
      const item = await db.addItem(
        { module_id: module.id },
        label,
        module.subheadings.length,
      );
      onMutate((d) => {
        module.subheadings.push({
          id: item.id,
          title: label,
          showDate: false,
          done: false,
          date: "",
          notes: "",
          comment: "",
          links: [],
        });
      });
    } catch {
      onToast("Couldn't add topic");
    }
  };

  return (
    <div
      style={{
        background: C.cardBg,
        border: `1px solid ${C.line}`,
        borderRadius: 16,
        overflow: "hidden",
        boxShadow: "0 2px 10px rgba(35,48,31,0.05)",
      }}
    >
      <div
        onClick={() => !editingTitle && setOpen((o) => !o)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 14,
          padding: "16px 22px",
          background: `linear-gradient(100deg, ${C.greenTintSoft}, #f8f9f1 70%)`,
          cursor: editingTitle ? "default" : "pointer",
          borderBottom: open ? `1px solid ${C.line}` : "none",
        }}
      >
        <div
          style={{
            width: 8,
            height: 28,
            borderRadius: 99,
            background: `linear-gradient(180deg, ${C.green400}, ${C.green200})`,
            flexShrink: 0,
          }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          {isAdmin && editingTitle ? (
            <input
              autoFocus
              defaultValue={module.title}
              onClick={(e) => e.stopPropagation()}
              onBlur={(e) => saveTitle(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && e.target.blur()}
              style={{ ...inputStyle(false), fontWeight: 900, fontSize: 15 }}
            />
          ) : (
            <h3
              onClick={(e) => {
                if (isAdmin) {
                  e.stopPropagation();
                  setEditingTitle(true);
                }
              }}
              style={{
                margin: 0,
                fontSize: 16.5,
                fontWeight: 900,
                color: C.ink,
                fontFamily: FONT,
                cursor: isAdmin ? "text" : "default",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              {idx + 1}. {module.title}
              {isAdmin && (
                <Pencil
                  size={11}
                  style={{ opacity: 0.35, flexShrink: 0 }}
                  data-print="hide"
                />
              )}
            </h3>
          )}
          <div
            style={{
              fontSize: 12.5,
              fontWeight: 700,
              color: C.inkSoft,
              marginTop: 2,
            }}
          >
            SME: {module.sme}
          </div>
        </div>
        <span
          style={{
            fontSize: 12.5,
            fontWeight: 800,
            color: p === 100 ? "#fff" : C.green500,
            background: p === 100 ? C.green400 : C.greenTint,
            borderRadius: 99,
            padding: "4px 12px",
            flexShrink: 0,
          }}
        >
          {done} / {total}
        </span>
        {isAdmin && (
          <button
            data-print="hide"
            onClick={(e) => {
              e.stopPropagation();
              deleteModule();
            }}
            title="Delete module"
            style={{
              background: "none",
              border: "none",
              color: C.rust,
              cursor: "pointer",
            }}
          >
            <X size={16} />
          </button>
        )}
        <span data-print="hide">
          {open ? (
            <ChevronDown size={18} color={C.inkSoft} />
          ) : (
            <ChevronRight size={18} color={C.inkSoft} />
          )}
        </span>
      </div>

      <div
        className="module-body"
        style={{
          padding: "8px 22px 22px",
          display: open ? "flex" : "none",
          flexDirection: "column",
          gap: 18,
        }}
      >
        <div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns:
                "34px minmax(0,1.3fr) minmax(0,1fr) minmax(0,0.85fr)",
              gap: 12,
              padding: "10px 0 6px",
              fontSize: 11,
              fontWeight: 900,
              letterSpacing: "0.09em",
              textTransform: "uppercase",
              color: C.inkFaint,
              borderBottom: `1px solid ${C.lineSoft}`,
            }}
          >
            <span>Done</span>
            <span>Topic</span>
            <span>Notes</span>
            <span>Links</span>
          </div>
          {module.subheadings.map((s) => (
            <ItemRow
              key={s.id}
              item={s}
              showDate={false}
              isAdmin={isAdmin}
              onProgress={(patch) => progress(s.id, patch)}
              onLinkAdd={async (label, url) => {
                try {
                  const link = await db.addLink(
                    s.id,
                    label,
                    url,
                    s.links.length,
                  );
                  onMutate((d) => {
                    s.links.push({ id: link.id, label, url });
                  });
                } catch {
                  onToast("Couldn't add link");
                }
              }}
              onLinkRemove={async (linkId) => {
                try {
                  await db.removeLink(linkId);
                  onMutate((d) => {
                    s.links = s.links.filter((l) => l.id !== linkId);
                  });
                } catch {
                  onToast("Couldn't remove link");
                }
              }}
              onRename={async (label) => {
                try {
                  await db.renameItem(s.id, label);
                  onMutate((d) => {
                    s.title = label;
                  });
                } catch {
                  onToast("Couldn't rename topic");
                }
              }}
              onRemove={async () => {
                if (!window.confirm(`Remove "${s.title}"?`)) return;
                try {
                  await db.deleteItem(s.id);
                  onMutate((d) => {
                    module.subheadings = module.subheadings.filter(
                      (x) => x.id !== s.id,
                    );
                  });
                } catch {
                  onToast("Couldn't remove topic");
                }
              }}
            />
          ))}
          {isAdmin && (
            <button
              data-print="hide"
              onClick={addTopic}
              style={{ ...addSmallBtn, marginTop: 10 }}
            >
              <Plus size={12} /> Add topic
            </button>
          )}
        </div>
        {libraryTopic && onGoToLibraryTopic && (
          <button
            data-print="hide"
            onClick={() => onGoToLibraryTopic(libraryTopic)}
            style={{
              alignSelf: "flex-start",
              display: "flex",
              alignItems: "center",
              gap: 6,
              background: C.greenTintSoft,
              border: `1px solid ${C.greenTint}`,
              borderRadius: 8,
              padding: "8px 14px",
              fontSize: 12.5,
              fontWeight: 800,
              color: C.green700,
              cursor: "pointer",
              fontFamily: FONT,
            }}
          >
            <BookOpen size={13} /> Related resources &amp; quizzes (
            {libraryTopic}) →
          </button>
        )}
        <SignOffCard
          signoff={module.signoff}
          editable={isAdmin}
          onSave={saveSignoff}
        />
      </div>
    </div>
  );
}

function MonthNameEditable({ month, isAdmin, onSave }) {
  const [editing, setEditing] = useState(false);
  if (isAdmin && editing) {
    return (
      <input
        autoFocus
        defaultValue={month.name}
        onBlur={(e) => {
          onSave(e.target.value.trim() || month.name);
          setEditing(false);
        }}
        onKeyDown={(e) => e.key === "Enter" && e.target.blur()}
        style={{
          ...inputStyle(false),
          width: 160,
          fontWeight: 900,
          fontSize: 14,
          letterSpacing: "0.02em",
          textTransform: "uppercase",
        }}
      />
    );
  }
  return (
    <h3
      onClick={() => isAdmin && setEditing(true)}
      style={{
        margin: 0,
        fontSize: 15,
        fontWeight: 900,
        color: C.green600,
        fontFamily: FONT,
        letterSpacing: "0.02em",
        textTransform: "uppercase",
        cursor: isAdmin ? "text" : "default",
        display: "flex",
        alignItems: "center",
        gap: 5,
      }}
    >
      {month.name}
      {isAdmin && (
        <Pencil size={10} style={{ opacity: 0.35 }} data-print="hide" />
      )}
    </h3>
  );
}

function LDPhase({
  ldMonths,
  num,
  isAdmin,
  onMutate,
  onToast,
  onGoToLibraryTopic,
}) {
  const { done, total } = ldCounts(ldMonths);
  const p = pct(done, total);

  const addMonth = async () => {
    const name = window.prompt(
      "Name the new month (e.g. Month 2)",
      `Month ${ldMonths.length + 1}`,
    );
    if (!name) return;
    try {
      const m = await db.addMonth(name, ldMonths.length);
      onMutate((d) => {
        d.ldMonths.push({ id: m.id, name, modules: [] });
      });
    } catch {
      onToast("Couldn't add month");
    }
  };
  const addModule = async (month) => {
    const title = window.prompt("Module title");
    if (!title) return;
    const sme = window.prompt("Subject matter expert(s)") || "";
    try {
      const mod = await db.addModule(
        month.id,
        title,
        sme,
        month.modules.length,
      );
      onMutate((d) => {
        month.modules.push({
          id: mod.id,
          title,
          sme,
          subheadings: [],
          signoff: {
            targetCompletion: "",
            sme,
            overview: "",
            learningOutcomes: [],
            materials: [],
            assessment: [],
            evidence: [],
            outcome: null,
            assessedBy: sme,
            signName: "",
            signDate: "",
          },
        });
      });
    } catch {
      onToast("Couldn't add module");
    }
  };

  const toggleLock = async (month) => {
    const next = !month.unlocked;
    onMutate((d) => {
      month.unlocked = next;
    });
    try {
      await db.updateMonthLock(month.id, next);
    } catch {
      onToast("Couldn't update lock");
    }
  };

  const saveMonthName = (month, name) => {
    onMutate((d) => {
      month.name = name;
    });
    saveTracked(() => db.updateMonthName(month.id, name)).catch(() =>
      onToast("Couldn't save month heading"),
    );
  };

  return (
    <section
      id="phase-ld"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 20,
        scrollMarginTop: 74,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          borderRadius: 16,
          padding: "18px 24px",
          background: `linear-gradient(120deg, ${C.green800} 0%, ${C.green500} 55%, ${C.green300} 100%)`,
          color: "#fdfdf8",
          boxShadow: "0 6px 18px rgba(30,77,43,0.22)",
        }}
      >
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: 12,
            background: "rgba(255,255,255,0.16)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 18,
            fontWeight: 900,
            color: "#e8f0d8",
            flexShrink: 0,
          }}
        >
          {num}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2
            style={{
              margin: 0,
              fontSize: 24,
              fontWeight: 900,
              letterSpacing: "-0.01em",
              fontFamily: FONT,
            }}
          >
            Learning &amp; Development Modules
          </h2>
          <div
            style={{
              fontSize: 13,
              fontWeight: 700,
              color: C.cream,
              marginTop: 2,
            }}
          >
            Training curriculum, by month — each module carries its own sign-off
            record
          </div>
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexShrink: 0,
          }}
        >
          <div
            style={{
              width: 110,
              height: 8,
              borderRadius: 99,
              background: "rgba(255,255,255,0.2)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                height: "100%",
                borderRadius: 99,
                background: "#d5e4b5",
                width: `${p}%`,
                transition: "width 0.4s ease",
              }}
            />
          </div>
          <span style={{ fontSize: 13, fontWeight: 800, color: "#e8f0d8" }}>
            {p}%
          </span>
        </div>
      </div>

      {ldMonths.map((month) => {
        // Locked months are invisible to staff entirely — admins still see
        // them (with the toggle) so they can draft ahead before unlocking.
        if (!isAdmin && !month.unlocked) return null;
        return (
          <div
            key={month.id}
            style={{ display: "flex", flexDirection: "column", gap: 14 }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <MonthNameEditable
                month={month}
                isAdmin={isAdmin}
                onSave={(name) => saveMonthName(month, name)}
              />
              {isAdmin && (
                <button
                  data-print="hide"
                  onClick={() => toggleLock(month)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    border: "none",
                    cursor: "pointer",
                    fontFamily: FONT,
                    fontSize: 11,
                    fontWeight: 800,
                    borderRadius: 20,
                    padding: "4px 10px",
                    background: month.unlocked ? C.greenTint : "#f3e3d3",
                    color: month.unlocked ? C.green500 : C.amberText,
                  }}
                >
                  {month.unlocked ? (
                    <>
                      <Unlock size={11} /> Unlocked — visible to staff
                    </>
                  ) : (
                    <>
                      <Lock size={11} /> Locked — admin only
                    </>
                  )}
                </button>
              )}
            </div>
            {month.modules.map((mod, idx) => (
              <ModuleBlock
                key={mod.id}
                month={month}
                module={mod}
                idx={idx}
                isAdmin={isAdmin}
                onMutate={onMutate}
                onToast={onToast}
                onGoToLibraryTopic={onGoToLibraryTopic}
              />
            ))}
            {isAdmin && (
              <button
                data-print="hide"
                onClick={() => addModule(month)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  border: `1px dashed #b7c4a8`,
                  background: "#f8faf2",
                  color: C.green500,
                  borderRadius: 10,
                  padding: "8px 16px",
                  fontSize: 13,
                  fontWeight: 800,
                  cursor: "pointer",
                  fontFamily: FONT,
                }}
              >
                <Plus size={13} /> Add module to {month.name}
              </button>
            )}
          </div>
        );
      })}
      {isAdmin && (
        <button
          data-print="hide"
          onClick={addMonth}
          style={{
            alignSelf: "flex-start",
            display: "flex",
            alignItems: "center",
            gap: 8,
            border: `1px solid ${C.green400}`,
            background: "#fff",
            color: C.green500,
            borderRadius: 10,
            padding: "9px 18px",
            fontSize: 13,
            fontWeight: 800,
            cursor: "pointer",
            fontFamily: FONT,
          }}
        >
          <Plus size={13} /> Add month
        </button>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------
   Admin: manage who else can administer the workbook
----------------------------------------------------------------- */

function StaffLoginsPanel({ onToast }) {
  const [open, setOpen] = useState(true);
  const [newEmail, setNewEmail] = useState("");
  const [customPassword, setCustomPassword] = useState("");
  const [forceChange, setForceChange] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState(null); // { email, tempPassword }
  const [secondsLeft, setSecondsLeft] = useState(0);

  // Auto-hide the temp password 2 minutes after it's shown, so it doesn't
  // linger on a shared screen. A live countdown tells the admin how long is left.
  useEffect(() => {
    if (!issued) return;
    setSecondsLeft(120);
    const tick = setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          clearInterval(tick);
          setIssued(null);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(tick);
  }, [issued]);

  const create = async () => {
    const email = newEmail.trim().toLowerCase();
    if (!email.endsWith("@ecologyconsulting.au")) {
      onToast("Must be an @ecologyconsulting.au email");
      return;
    }
    if (customPassword && customPassword.length < 8) {
      onToast("Custom password must be at least 8 characters");
      return;
    }
    setBusy(true);
    setIssued(null);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const res = await fetch("/api/admin/invite-staff", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session?.access_token || ""}`,
        },
        body: JSON.stringify({
          email,
          password: customPassword || undefined,
          forceChange,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        onToast(body.error || "Couldn't create login");
        return;
      }
      setIssued({ email: body.email, tempPassword: body.tempPassword });
      setNewEmail("");
      setCustomPassword("");
      setForceChange(true);
      setShowAdvanced(false);
    } catch {
      onToast("Couldn't reach the server");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-print="hide"
      style={{
        background: "#fff",
        border: `2px solid ${C.green400}`,
        borderRadius: 16,
        padding: "16px 22px",
      }}
    >
      <div
        onClick={() => setOpen((o) => !o)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          cursor: "pointer",
        }}
      >
        <span
          style={{
            fontSize: 10.5,
            fontWeight: 900,
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            color: "#fff",
            background: C.green400,
            borderRadius: 20,
            padding: "3px 10px",
            flexShrink: 0,
          }}
        >
          Step 1 — Admin only
        </span>
        <Lock size={16} color={C.green500} />
        <h3
          style={{
            margin: 0,
            fontSize: 15,
            fontWeight: 900,
            color: C.ink,
            fontFamily: FONT,
            flex: 1,
          }}
        >
          Set up a new staff member
        </h3>
        {open ? (
          <ChevronDown size={16} color={C.inkSoft} />
        ) : (
          <ChevronRight size={16} color={C.inkSoft} />
        )}
      </div>
      {open && (
        <div
          style={{
            marginTop: 14,
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <p
            style={{
              margin: 0,
              fontSize: 12.5,
              color: C.inkSoft,
              fontWeight: 600,
              lineHeight: 1.6,
            }}
          >
            This is where onboarding a new person actually starts — an admin
            action, done from here, not from the staff sign-in screen itself:
          </p>
          <p
            style={{
              margin: 0,
              fontSize: 12.5,
              color: C.inkSoft,
              fontWeight: 600,
              lineHeight: 1.6,
            }}
          >
            1. You create their login here (below) — they get a one-time
            temporary password
            <br />
            2. You relay it to them directly (Slack, in person, phone)
            <br />
            3. They sign in, set their own password, and fill in their own
            Employee Details as their first onboarding step
            <br />
            4. From there they work through the rest of the onboarding worksheet
            themselves — you can follow their progress any time from the roster
            below
          </p>
          <div style={{ display: "flex", gap: 6 }}>
            <input
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="name@ecologyconsulting.au"
              onKeyDown={(e) => e.key === "Enter" && create()}
              style={{ ...inputStyle(false), flex: 1 }}
            />
            <button
              onClick={create}
              disabled={busy}
              style={{
                ...smallBtn,
                background: C.green400,
                color: "#fff",
                border: "none",
                opacity: busy ? 0.6 : 1,
              }}
            >
              {busy ? "Creating…" : "Create login"}
            </button>
          </div>

          <button
            onClick={() => setShowAdvanced((s) => !s)}
            style={{ ...addSmallBtn, alignSelf: "flex-start" }}
          >
            {showAdvanced ? "Hide" : "Show"} advanced options (choose your own
            password — for a specific test account, not for everyone)
          </button>
          {showAdvanced && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 8,
                background: C.greenTintSoft,
                borderRadius: 8,
                padding: "10px 12px",
              }}
            >
              <input
                type="text"
                value={customPassword}
                onChange={(e) => setCustomPassword(e.target.value)}
                placeholder="Custom password (optional, min. 8 characters)"
                style={inputStyle(false)}
              />
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: C.inkSoft,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={forceChange}
                  onChange={(e) => setForceChange(e.target.checked)}
                />
                Require this account to set its own password on first login
                (recommended — leave checked for anyone but a personal test
                account)
              </label>
            </div>
          )}

          {issued && (
            <div
              style={{
                background: C.amberBg,
                border: `1px solid ${C.amberLight}`,
                borderRadius: 8,
                padding: "10px 12px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  marginBottom: 4,
                }}
              >
                <div
                  style={{ fontSize: 12, fontWeight: 800, color: C.amberText }}
                >
                  Copy it now — hides in {Math.floor(secondsLeft / 60)}:
                  {String(secondsLeft % 60).padStart(2, "0")}
                </div>
                <button
                  onClick={() => setIssued(null)}
                  style={{
                    background: "none",
                    border: `1px solid ${C.amberLight}`,
                    color: C.amberText,
                    borderRadius: 6,
                    padding: "3px 9px",
                    fontSize: 11,
                    fontWeight: 800,
                    cursor: "pointer",
                    fontFamily: FONT,
                  }}
                >
                  Hide now
                </button>
              </div>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: C.ink }}>
                {issued.email}
              </div>
              <div
                style={{
                  fontFamily: "monospace",
                  fontSize: 15,
                  fontWeight: 700,
                  color: C.ink,
                  marginTop: 2,
                  userSelect: "all",
                }}
              >
                {issued.tempPassword}
              </div>
              <div
                style={{
                  height: 3,
                  borderRadius: 99,
                  background: "#eaddc0",
                  marginTop: 8,
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    height: "100%",
                    width: `${(secondsLeft / 120) * 100}%`,
                    background: C.amber,
                    transition: "width 1s linear",
                  }}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------
   Admin: staff onboarding progress (list + read-only detail report)
----------------------------------------------------------------- */

function relativeTime(iso) {
  if (!iso) return "—";
  const diff = Date.now() - new Date(iso).getTime();
  const d = Math.floor(diff / 86400000);
  if (d <= 0) return "today";
  if (d === 1) return "yesterday";
  if (d < 30) return `${d} days ago`;
  const mo = Math.floor(d / 30);
  return mo === 1 ? "1 month ago" : `${mo} months ago`;
}

function StaffReport({ staff, onBack, onToast }) {
  const [board, setBoard] = useState(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    db.fetchWorkbook(staff.id)
      .then((wb) => {
        if (alive) setBoard(wb);
      })
      .catch(() => {
        if (alive) onToast("Couldn't load this staff member's progress");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [staff.id, onToast]);

  const done = staff.done,
    total = staff.total,
    p = pct(done, total);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <button
        onClick={onBack}
        data-print="hide"
        style={{
          alignSelf: "flex-start",
          display: "flex",
          alignItems: "center",
          gap: 6,
          background: "#fff",
          border: `1px solid ${C.lineSoft}`,
          color: C.green600,
          borderRadius: 8,
          padding: "7px 12px",
          fontSize: 13,
          fontWeight: 800,
          cursor: "pointer",
          fontFamily: FONT,
        }}
      >
        <ChevronRight size={14} style={{ transform: "rotate(180deg)" }} /> All
        staff
      </button>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          borderRadius: 16,
          padding: "18px 24px",
          background: `linear-gradient(120deg, ${C.green800} 0%, ${C.green500} 55%, ${C.green300} 100%)`,
          color: "#fdfdf8",
        }}
      >
        <div
          style={{
            width: 48,
            height: 48,
            borderRadius: 99,
            background: "rgba(255,255,255,0.18)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 18,
            fontWeight: 900,
            flexShrink: 0,
          }}
        >
          {staff.name
            .split(" ")
            .map((w) => w[0])
            .slice(0, 2)
            .join("")
            .toUpperCase()}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 22, fontWeight: 900 }}>
            {staff.name}
          </h2>
          <div style={{ fontSize: 13, fontWeight: 700, color: C.cream }}>
            {staff.email}
          </div>
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexShrink: 0,
          }}
        >
          <div
            style={{
              width: 120,
              height: 8,
              borderRadius: 99,
              background: "rgba(255,255,255,0.2)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                height: "100%",
                borderRadius: 99,
                background: "#d5e4b5",
                width: `${p}%`,
              }}
            />
          </div>
          <span style={{ fontSize: 14, fontWeight: 900 }}>{p}%</span>
        </div>
      </div>

      {loading && (
        <div
          style={{
            padding: 30,
            textAlign: "center",
            color: C.inkSoft,
            fontWeight: 700,
          }}
        >
          Loading progress…
        </div>
      )}

      {board &&
        board.phases.map((phase) => {
          const pc = phaseCounts(phase);
          return (
            <div
              key={phase.id}
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <h3
                  style={{
                    margin: 0,
                    fontSize: 16,
                    fontWeight: 900,
                    color: C.green700,
                  }}
                >
                  {phase.label}
                </h3>
                <span
                  style={{ fontSize: 12, fontWeight: 800, color: C.inkFaint }}
                >
                  {pc.done}/{pc.total}
                </span>
              </div>
              {phase.sections.map((s) => (
                <div
                  key={s.id}
                  style={{
                    background: C.cardBg,
                    border: `1px solid ${C.line}`,
                    borderRadius: 14,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "12px 18px",
                      background: C.greenTintSoft,
                      borderBottom: `1px solid ${C.line}`,
                    }}
                  >
                    <h4
                      style={{
                        margin: 0,
                        fontSize: 14.5,
                        fontWeight: 900,
                        color: C.ink,
                        flex: 1,
                      }}
                    >
                      {s.title}
                    </h4>
                    {s.mentor && (
                      <span
                        style={{
                          fontSize: 11.5,
                          fontWeight: 700,
                          color: C.green500,
                          background: "#EAF3E0",
                          padding: "3px 10px",
                          borderRadius: 20,
                          display: "flex",
                          alignItems: "center",
                          gap: 4,
                        }}
                      >
                        <Users2 size={10} /> {s.mentor}
                      </span>
                    )}
                  </div>
                  <div style={{ padding: "4px 18px 12px" }}>
                    {s.items.map((item) => (
                      <div
                        key={item.id}
                        style={{
                          display: "flex",
                          alignItems: "flex-start",
                          gap: 12,
                          padding: "9px 0",
                          borderBottom: `1px solid ${C.lineFaint}`,
                        }}
                      >
                        <div
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: 6,
                            flexShrink: 0,
                            marginTop: 1,
                            border: `2px solid ${item.done ? C.green400 : "#c2cdb6"}`,
                            background: item.done ? C.green400 : "#fff",
                            color: "#fff",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          {item.done && <Check size={12} />}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: 14,
                              fontWeight: 700,
                              color: C.green600,
                            }}
                          >
                            {item.title}
                          </div>
                          <div
                            style={{
                              display: "flex",
                              gap: 18,
                              marginTop: 3,
                              flexWrap: "wrap",
                            }}
                          >
                            {item.showDate && (
                              <span
                                style={{
                                  fontSize: 12,
                                  fontWeight: 600,
                                  color: item.date ? C.inkSoft : C.inkFaint,
                                }}
                              >
                                Date: {item.date || "—"}
                              </span>
                            )}
                            <span
                              style={{
                                fontSize: 12,
                                fontWeight: 600,
                                color: item.notes ? C.inkSoft : C.inkFaint,
                              }}
                            >
                              Notes: {item.notes || "—"}
                            </span>
                          </div>
                          {item.comment && (
                            <div
                              style={{
                                marginTop: 6,
                                fontSize: 12,
                                fontWeight: 600,
                                color: C.amberText,
                                background: C.amberBg,
                                border: `1px solid ${C.amberLight}`,
                                borderRadius: 6,
                                padding: "5px 9px",
                              }}
                            >
                              <strong>Admin note:</strong> {item.comment}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          );
        })}
    </div>
  );
}

function StaffProgress({ onToast }) {
  const [state, setState] = useState({ loading: true, staff: [], error: "" });
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    let alive = true;
    db.fetchStaffProgress()
      .then((res) => {
        if (alive) setState({ loading: false, staff: res.staff, error: "" });
      })
      .catch((e) => {
        if (alive)
          setState({
            loading: false,
            staff: [],
            error: e.message || "Failed to load",
          });
      });
    return () => {
      alive = false;
    };
  }, []);

  if (selected)
    return (
      <StaffReport
        staff={selected}
        onBack={() => setSelected(null)}
        onToast={onToast}
      />
    );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <h2
          style={{
            margin: 0,
            fontSize: 22,
            fontWeight: 900,
            color: C.green700,
          }}
        >
          Staff Onboarding Progress
        </h2>
        <p
          style={{
            margin: "4px 0 0",
            fontSize: 13.5,
            fontWeight: 600,
            color: C.inkSoft,
          }}
        >
          Everyone who has signed in. Click a name to view their completed
          items, dates, and notes.
        </p>
      </div>

      {state.loading && (
        <div
          style={{
            padding: 30,
            textAlign: "center",
            color: C.inkSoft,
            fontWeight: 700,
          }}
        >
          Loading staff…
        </div>
      )}
      {state.error && (
        <div
          style={{
            padding: 16,
            background: C.amberBg,
            border: `1px solid ${C.amberLight}`,
            borderRadius: 12,
            color: C.amberText,
            fontWeight: 700,
          }}
        >
          {state.error}
        </div>
      )}
      {!state.loading && !state.error && state.staff.length === 0 && (
        <div
          style={{
            padding: 24,
            textAlign: "center",
            color: C.inkSoft,
            fontWeight: 600,
            background: C.cardBg,
            border: `1px dashed ${C.line}`,
            borderRadius: 12,
          }}
        >
          No staff have signed in yet.
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {state.staff.map((s) => (
          <button
            key={s.id}
            onClick={() => setSelected(s)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 16,
              textAlign: "left",
              cursor: "pointer",
              background: C.cardBg,
              border: `1px solid ${C.line}`,
              borderRadius: 14,
              padding: "14px 18px",
              fontFamily: FONT,
            }}
          >
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 99,
                background: C.greenTint,
                color: C.green600,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 15,
                fontWeight: 900,
                flexShrink: 0,
              }}
            >
              {s.name
                .split(" ")
                .map((w) => w[0])
                .slice(0, 2)
                .join("")
                .toUpperCase()}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 15, fontWeight: 900, color: C.ink }}>
                  {s.name}
                </span>
                {s.isAdmin && (
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 900,
                      letterSpacing: "0.04em",
                      textTransform: "uppercase",
                      color: "#8a6d1a",
                      background: "#f6ebca",
                      borderRadius: 20,
                      padding: "2px 8px",
                      display: "flex",
                      alignItems: "center",
                      gap: 3,
                    }}
                  >
                    <ShieldCheck size={10} /> Admin
                  </span>
                )}
              </div>
              <div
                style={{ fontSize: 12.5, fontWeight: 600, color: C.inkSoft }}
              >
                {s.email} · last active {relativeTime(s.lastSignIn)}
              </div>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                flexShrink: 0,
              }}
            >
              <div
                style={{
                  width: 130,
                  height: 8,
                  borderRadius: 99,
                  background: C.lineSoft,
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    height: "100%",
                    borderRadius: 99,
                    background: s.percent === 100 ? C.green400 : C.green300,
                    width: `${s.percent}%`,
                  }}
                />
              </div>
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 900,
                  color: C.green600,
                  width: 68,
                  textAlign: "right",
                }}
              >
                {s.done}/{s.total} · {s.percent}%
              </span>
              <ChevronRight size={18} color={C.inkFaint} />
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   Live auto-save indicator (subscribes to saveTracked events)
----------------------------------------------------------------- */

/* ---------------------------------------------------------------
   Settings — self-service password change, for anyone signed in
   (this is what fixes an admin with no password: sign in via
   email link, then set one here yourself, no other admin needed)
----------------------------------------------------------------- */

function SettingsModal({
  onClose,
  onToast,
  displayMode = "auto",
  onDisplayModeChange,
}) {
  const { setNewPassword, completePasswordChange } = useAuth();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [status, setStatus] = useState("idle");
  const [message, setMessage] = useState("");
  const [passwordSaved, setPasswordSaved] = useState(false);
  const dialogRef = useRef(null);
  const openerRef = useRef(typeof document === "undefined" ? null : document.activeElement);
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => {
      dialog.close();
      if (openerRef.current?.isConnected) openerRef.current.focus();
    };
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    setMessage("");
    if (!passwordSaved && password.length < 10) {
      setStatus("error");
      setMessage("Use at least 10 characters.");
      return;
    }
    if (!passwordSaved && password !== confirm) {
      setStatus("error");
      setMessage("Passwords don't match.");
      return;
    }
    setStatus("sending");
    const { error, passwordSaved: saved } = await (passwordSaved ? completePasswordChange() : setNewPassword(password));
    setPasswordSaved(Boolean(saved));
    if (error) {
      setStatus("error");
      setMessage(error);
      return;
    }
    setStatus("done");
    onToast("Password updated");
    setTimeout(onClose, 900);
  };

  return (
    <dialog
      ref={dialogRef}
      className="ec-settings-dialog"
      aria-labelledby="ec-settings-title"
      data-print="hide"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "#fff",
          borderRadius: 16,
          padding: "28px 26px",
          width: "100%",
          maxWidth: 380,
          maxHeight: "calc(100dvh - 40px)",
          overflowY: "auto",
          boxShadow: "0 20px 60px rgba(0,0,0,0.3)",
        }}
      >
        <h3
          id="ec-settings-title"
          style={{
            margin: 0,
            fontSize: 17,
            fontWeight: 900,
            color: C.ink,
            fontFamily: FONT,
          }}
        >
          Settings
        </h3>
        <section
          className="display-settings"
          aria-labelledby="display-settings-heading"
        >
          <div>
            <strong id="display-settings-heading">Display layout</strong>
            <p>
              Desktop is selected automatically on wide screens. Tablet and
              mobile are optional preview modes.
            </p>
          </div>
          <div
            className="display-settings__options"
            role="radiogroup"
            aria-label="Display layout"
          >
            {[
              { id: "auto", label: "Auto" },
              { id: "desktop", label: "Desktop" },
              { id: "tablet", label: "Tablet" },
              { id: "mobile", label: "Mobile" },
            ].map((option) => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={displayMode === option.id}
                className={displayMode === option.id ? "selected" : ""}
                onClick={() => onDisplayModeChange?.(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </section>
        <hr className="display-settings__divider" />
        <h3
          style={{
            margin: 0,
            fontSize: 17,
            fontWeight: 900,
            color: C.ink,
            fontFamily: FONT,
          }}
        >
          Change your password
        </h3>
        <p
          style={{
            fontSize: 12.5,
            fontWeight: 600,
            color: C.inkSoft,
            marginTop: 6,
            lineHeight: 1.5,
          }}
        >
          Sets the password for your own account. If you've been signing in with
          a temporary password or an email link, this makes password sign-in
          yours going forward.
        </p>
        {status === "done" ? (
          <div
            role="status"
            style={{
              marginTop: 16,
              background: C.greenTintSoft,
              border: `1px solid ${C.greenTint}`,
              borderRadius: 10,
              padding: "12px 14px",
              fontSize: 13,
              fontWeight: 700,
              color: C.green700,
            }}
          >
            Password updated.
          </div>
        ) : (
          <form
            onSubmit={submit}
            style={{
              marginTop: 16,
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <label className="ec-auth-label" htmlFor="settings-password">New password</label>
            <p id="settings-password-help">Use at least 10 characters.</p>
            <input
              id="settings-password" className="ec-auth-field" aria-describedby="settings-password-help settings-password-feedback"
              disabled={passwordSaved}
              type="password"
              required
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="New password (at least 10 characters)"
              autoComplete="new-password"
              style={{ ...inputStyle(false), outline: undefined }}
            />
            <label className="ec-auth-label" htmlFor="settings-confirm">Confirm new password</label>
            <input
              id="settings-confirm" className="ec-auth-field" aria-describedby="settings-password-help settings-password-feedback"
              disabled={passwordSaved}
              type="password"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Confirm new password"
              autoComplete="new-password"
              style={{ ...inputStyle(false), outline: undefined }}
            />
            <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
              <button
                type="submit"
                disabled={status === "sending"}
                style={{
                  flex: 1,
                  background: C.green400,
                  color: "#fff",
                  border: "none",
                  borderRadius: 8,
                  padding: "10px 14px",
                  fontSize: 13.5,
                  fontWeight: 800,
                  cursor: status === "sending" ? "default" : "pointer",
                  opacity: status === "sending" ? 0.7 : 1,
                  fontFamily: FONT,
                }}
              >
                {status === "sending" ? "Saving…" : passwordSaved ? "Retry completion" : "Save password"}
              </button>
              <button
                type="button"
                onClick={onClose}
                style={{
                  background: "#fff",
                  border: `1px solid ${C.line}`,
                  color: C.inkSoft,
                  borderRadius: 8,
                  padding: "10px 14px",
                  fontSize: 13.5,
                  fontWeight: 800,
                  cursor: "pointer",
                  fontFamily: FONT,
                }}
              >
                Cancel
              </button>
            </div>
            <div id="settings-password-feedback" role={status === "error" ? "alert" : "status"} style={{ color: C.rust, fontSize: 12.5, fontWeight: 700 }}>
              {status === "error" ? message : status === "sending" ? "Saving your password…" : ""}
            </div>
          </form>
        )}
      </div>
    </dialog>
  );
}

function SaveStatus() {
  const [status, setStatus] = useState("idle");
  const revert = React.useRef(null);
  useEffect(() => {
    return onSaveStatus((s) => {
      setStatus(s);
      clearTimeout(revert.current);
      if (s === "saved")
        revert.current = setTimeout(() => setStatus("synced"), 1800);
    });
  }, []);
  if (status === "idle") return null;
  const map = {
    saving: {
      icon: <Loader2 size={13} className="wb-spin" />,
      text: "Saving…",
    },
    saved: { icon: <CheckCircle2 size={13} />, text: "Saved" },
    synced: { icon: <CheckCircle2 size={13} />, text: "All changes saved" },
    error: {
      icon: <AlertCircle size={13} />,
      text: "Save failed — retrying on next change",
    },
  };
  const s = map[status] || map.synced;
  const danger = status === "error";
  return (
    <div
      data-print="hide"
      aria-live="polite"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        fontSize: 12,
        fontWeight: 800,
        color: danger ? "#ffd9d1" : C.cream,
        background: "rgba(255,255,255,0.12)",
        border: `1px solid ${danger ? "rgba(255,150,130,0.5)" : "rgba(255,255,255,0.25)"}`,
        borderRadius: 8,
        padding: "6px 10px",
        whiteSpace: "nowrap",
      }}
    >
      {s.icon} {s.text}
    </div>
  );
}

/* ---------------------------------------------------------------
   App
----------------------------------------------------------------- */

/* ---------------------------------------------------------------
   Workbook sidebar — a real table of contents. Click any heading,
   jump straight to it. Same list either side of the login (admin
   or staff), pure navigation, no permissions involved.
----------------------------------------------------------------- */

function WorkbookSidebar({ navItems }) {
  return (
    <aside
      className="wb-sidebar"
      data-print="hide"
      style={{
        width: 220,
        flexShrink: 0,
        position: "sticky",
        top: 84,
        alignSelf: "flex-start",
        display: "flex",
        flexDirection: "column",
        gap: 4,
        maxHeight: "calc(100vh - 110px)",
        overflowY: "auto",
      }}
    >
      <div
        style={{
          fontSize: 11,
          fontWeight: 900,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          color: C.inkFaint,
          padding: "0 10px 6px",
        }}
      >
        On this page
      </div>
      {navItems.map((n) => {
        const complete = n.total > 0 && n.done === n.total;
        return (
          <a
            key={n.id}
            href={`#phase-${n.id}`}
            style={{
              textDecoration: "none",
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "9px 10px",
              borderRadius: 8,
              color: C.green600,
              fontSize: 13,
              fontWeight: 700,
              border: `1px solid transparent`,
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "#fff";
              e.currentTarget.style.borderColor = C.lineSoft;
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "transparent";
              e.currentTarget.style.borderColor = "transparent";
            }}
          >
            <span style={{ flex: 1, minWidth: 0 }}>{n.label}</span>
            <span
              style={{
                fontSize: 10.5,
                fontWeight: 900,
                color: complete ? C.green400 : C.inkFaint,
                flexShrink: 0,
              }}
            >
              {n.done}/{n.total}
            </span>
          </a>
        );
      })}
    </aside>
  );
}

/* ---------------------------------------------------------------
   Admin landing page — welcome + the three big starting actions
----------------------------------------------------------------- */

function displayNameFromEmail(email) {
  const local = (email || "").split("@")[0] || "";
  return (
    local
      .split(/[._-]+/)
      .filter(Boolean)
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
      .join(" ") || email
  );
}

function ActionTile({ icon, label, desc, color, onClick }) {
  return (
    <button
      onClick={onClick}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 12,
        textAlign: "left",
        cursor: "pointer",
        background: "#fff",
        border: `1px solid ${C.line}`,
        borderRadius: 16,
        padding: "22px 22px",
        fontFamily: FONT,
        flex: 1,
        minWidth: 220,
        boxShadow: "0 2px 10px rgba(35,48,31,0.05)",
      }}
    >
      <div
        style={{
          width: 46,
          height: 46,
          borderRadius: 12,
          background: `linear-gradient(135deg, ${color}, ${color}cc)`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "#fff",
        }}
      >
        {icon}
      </div>
      <div style={{ fontSize: 16, fontWeight: 900, color: C.ink }}>{label}</div>
      <div
        style={{
          fontSize: 12.5,
          fontWeight: 600,
          color: C.inkSoft,
          lineHeight: 1.5,
        }}
      >
        {desc}
      </div>
    </button>
  );
}

function AdminHome({ onNavigate }) {
  const { session, user } = useAuth();
  const [counts, setCounts] = useState({});
  const [regulatoryOpen, setRegulatoryOpen] = useState(0);
  const [visibilityTarget, setVisibilityTarget] = useState("");
  const [visibility, setVisibility] = useState({});
  const [ecadoViewer, setEcadoViewer] = useState(false);
  const isPrimary = user?.email?.trim().toLowerCase() === "aaron.dooley@ecologyconsulting.au";

  useEffect(() => {
    if (!session?.access_token) return;
    // Reuses the existing Ecado escalations endpoint purely as a viewer
    // probe — it already 404s for anyone not on the ecado_viewers
    // allow-list, so a 200 here is the correct signal to show the tile at
    // all. Never assume any admin can see this; only actual viewers do.
    fetch("/api/ecado/escalations/close", {
      headers: { Authorization: `Bearer ${session.access_token}` },
    })
      .then((r) => setEcadoViewer(r.ok))
      .catch(() => setEcadoViewer(false));
  }, [session?.access_token]);

  useEffect(() => {
    if (!session?.access_token) return;
    fetch("/api/admin-counts", {
      headers: { Authorization: `Bearer ${session.access_token}` },
    })
      .then((r) => r.json())
      .then((d) => setCounts(d.counts || {}))
      .catch(() => {});
    fetch("/api/regulatory-watch", {
      headers: { Authorization: `Bearer ${session.access_token}` },
    })
      .then((r) => (r.ok ? r.json() : { updates: [] }))
      .then((d) =>
        setRegulatoryOpen(
          (d.updates || []).filter((update) =>
            ["new", "reviewing"].includes(update.status),
          ).length,
        ),
      )
      .catch(() => setRegulatoryOpen(0));
  }, [session?.access_token]);

  useEffect(() => {
    if (!session?.access_token) return;
    fetch("/api/portal-visibility?scope=me", {
      headers: { Authorization: `Bearer ${session.access_token}` },
    })
      .then((response) =>
        response.ok ? response.json() : { visibility: {} },
      )
      .then((data) => setVisibility(data.visibility || {}))
      .catch(() => setVisibility({}));
  }, [session?.access_token]);

  // Project Health remains inside Projects & Operations. The remaining administration
  // areas use the same image-backed domain-card language as Staff Home so the control
  // centre is recognisable at a glance, rather than a collection of flat panels.
  const domains = [
    {
      eyebrow: "Platform guidance",
      title: "Portal guides",
      desc: "Role-specific Admin Portal walkthroughs for navigating operational domains and controlled workflows.",
      accent: "#e7c979",
      accent2: "#243a31",
      Icon: PlayCircle,
      mode: "adminvideos",
      resourceKey: "admin.domain_videos",
      photo: "everlastings.png",
    },
    {
      eyebrow: "Commercial control",
      title: "Quote Pipeline",
      desc: "Track enquiry, proposal, review and award stages without leaving the control centre.",
      accent: "#d87955",
      accent2: "#34150d",
      Icon: FileText,
      mode: "quotepipeline",
      resourceKey: "admin.quote_pipeline",
      photo: "rosella.png",
    },
    {
      eyebrow: "Project control",
      title: "Projects & Operations",
      desc: "Project setup, allocations, schedules, client records and the portfolio health report.",
      accent: "#5fc9c9",
      accent2: "#0b3838",
      Icon: Building2,
      mode: "adminprojects",
      resourceKey: "admin.projects",
      photo: "palm-cockatoo.png",
    },
    {
      eyebrow: "Safety & governance",
      title: "WHS & Compliance",
      desc: "WHS monitoring, controlled governance, drafts, toolbox talks and incident oversight.",
      accent: "#9cbf5a",
      accent2: "#203615",
      Icon: ShieldCheck,
      mode: "whsmonitor",
      resourceKey: "admin.whs",
      photo: "wedgetail-eagle.jpg",
    },
    {
      eyebrow: "People & equipment records",
      title: "Internal Registers",
      desc: "Staff training, qualifications and certificate expiry oversight. Asset & Equipment register coming soon.",
      accent: "#9cbf5a",
      accent2: "#203615",
      Icon: ClipboardList,
      mode: "internalregisters",
      resourceKey: "admin.internal_registers",
      photo: "everlastings.png",
    },
    {
      eyebrow: "Delivery planning",
      title: "Staff Capacity Planner",
      desc: "Live workload view across the team — allocated hours, approved leave, deadlines and available capacity.",
      accent: "#c9a35f",
      accent2: "#3a2c0c",
      Icon: CalendarDays,
      mode: "staffcapacity",
      resourceKey: "admin.staff_capacity",
      photo: "kangaroo.png",
    },
    {
      eyebrow: "Service desk",
      title: "Service Requests",
      desc: "Review and action staff leave, training and equipment requests.",
      accent: "#8fbfdd",
      accent2: "#16232c",
      Icon: Send,
      mode: "servicerequests",
      resourceKey: "admin.service_requests",
      photo: "kookaburra.png",
    },
    {
      eyebrow: "Portal stewardship",
      title: "Portal Management",
      desc: "Staff access, roles, development progress and controlled onboarding assignments.",
      accent: "#e7c979",
      accent2: "#3a2c0c",
      Icon: Users2,
      mode: "portalmgmt",
      resourceKey: "admin.portal_management",
      photo: "koala.png",
    },
    {
      eyebrow: "Official change alert",
      title: "Regulatory Watch",
      desc: "Review official legislative, BAM and threatened flora/fauna survey updates before staff are notified.",
      accent: "#e7c979",
      accent2: "#423414",
      Icon: AlertCircle,
      mode: "regulatorywatch",
      resourceKey: "admin.regulatory_watch",
      photo: "redtail-cockatoo.png",
      regulatoryOpen,
    },
    {
      eyebrow: "Species reference",
      title: "Species Profiles & Survey Requirements",
      desc: "Threatened flora and fauna reference, field-photo verification and survey timing standards.",
      accent: "#5fc9c9",
      accent2: "#0b3838",
      Icon: Leaf,
      mode: "speciesprofiles",
      resourceKey: "admin.species",
      photo: "wattle.png",
    },
    {
      eyebrow: "Learning library",
      title: "Learning & Development",
      desc: "Core training modules, decision aids, manager tools and governance — with review and approval.",
      accent: "#d789a6",
      accent2: "#321322",
      Icon: BookOpen,
      mode: "ldlibrary",
      resourceKey: "admin.learning",
      photo: "lorikeet.png",
    },
  ];

  // Only rendered for actual ecado_viewers — never assume, always the
  // probe result. Uses href, not mode, since Ecado is a real page route
  // (/admin/ecado), not an internal view switch.
  if (ecadoViewer) {
    domains.push({
      eyebrow: "Project Manager briefing",
      title: "Ecado",
      desc: "On-request Project Manager briefs: portfolio, deadlines, budgets, spend, staff leave and workload. Restricted to granted viewers.",
      accent: "#c9962a",
      accent2: "#2a1c08",
      Icon: ShieldCheck,
      href: "/admin/ecado",
      resourceKey: "admin.ecado",
      photo: "wedgetail-eagle.jpg",
    });
  }

  const canSeeDomain = (resourceKey) => {
    if (isPrimary) return true;
    if (resourceKey === "admin.quote_pipeline") return visibility[resourceKey] === true;
    return visibility[resourceKey] !== false;
  };

  return (
    <div
      style={{
        width: "100%",
        display: "flex",
        flexDirection: "column",
        gap: 26,
        fontFamily: FONT,
      }}
    >
      {/* Source order is row-major: three desktop columns, one on smaller screens.
          Retired Task Brief navigation is omitted; legacy records/routes remain. */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(3, minmax(0,1fr))",
          gridAutoFlow: "row",
          gap: 16,
        }}
        className="admin-tile-grid"
        aria-label="Admin portal areas"
      >
        {domains.filter((domain) => canSeeDomain(domain.resourceKey)).map(
          ({
            eyebrow,
            title,
            desc,
            accent,
            accent2,
            Icon,
            soon,
            mode,
            href,
            photo,
            resourceKey,
            regulatoryOpen: domainRegulatoryOpen,
          }) => (
            <div key={title} className="admin-domain-card-shell" data-domain={mode || "ecado"}>
            <a
              href={href || "#"}
              onClick={(e) => {
                if (href && !soon) return;
                e.preventDefault();
                if (soon) return;
                onNavigate(mode);
              }}
              className="ec-row domain-tile"
              style={{
                position: "relative",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                minHeight: 210,
                padding: 24,
                borderRadius: 18,
                overflow: "hidden",
                color: "#fff",
                textDecoration: "none",
                background: `linear-gradient(150deg, #101a17 0%, #0a1210 60%, #060b0a 100%)`,
                border: `1px solid ${accent}33`,
                boxShadow: `0 1px 2px rgba(18,33,26,.07), 0 24px 46px -28px rgba(18,33,26,.65), inset 0 1px 0 rgba(255,255,255,.04)`,
                opacity: soon ? 0.9 : 1,
                cursor: soon ? "default" : "pointer",
              }}
            >
              {/* Native flora/fauna reference image, eucalyptus duotone and subtle pattern. */}
              <div
                style={{
                  position: "absolute",
                  zIndex: 0,
                  inset: 0,
                  background: `url('/assets/${photo}') center/cover`,
                  filter: "grayscale(.18) contrast(1.06)",
                  opacity: 0.88,
                  pointerEvents: "none",
                }}
              />
              <div
                style={{
                  position: "absolute",
                  zIndex: 0,
                  inset: 0,
                  background: `linear-gradient(142deg, ${accent2}c9 0%, rgba(7, 20, 13, .48) 56%, ${accent2}94 100%)`,
                  pointerEvents: "none",
                }}
              />
              <div
                style={{
                  position: "absolute",
                  zIndex: 0,
                  inset: 0,
                  backgroundImage: `repeating-linear-gradient(115deg, ${accent}16 0px, ${accent}16 2px, transparent 2px, transparent 34px)`,
                  pointerEvents: "none",
                }}
              />
              <div
                style={{
                  position: "absolute",
                  zIndex: 0,
                  right: -60,
                  bottom: -60,
                  width: 220,
                  height: 220,
                  borderRadius: "50%",
                  background: `radial-gradient(circle, ${accent}3d 0%, transparent 70%)`,
                  pointerEvents: "none",
                }}
              />
              {/* top accent bar */}
              <div
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  right: 0,
                  height: 3,
                  background: `linear-gradient(90deg, ${accent}, transparent 85%)`,
                }}
              />

              <div
                style={{
                  position: "relative",
                  zIndex: 1,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                }}
              >
                <div
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 12,
                    flexShrink: 0,
                    background: `linear-gradient(135deg, ${accent}, ${accent2})`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    boxShadow: `0 8px 18px -6px ${accent}88`,
                  }}
                >
                  {Icon && <Icon size={21} color="#f6faf8" strokeWidth={2.2} />}
                </div>
                <ArrowUpRight
                  size={18}
                  color={`${accent}`}
                  style={{ opacity: 0.55, flexShrink: 0 }}
                />
              </div>

              <div style={{ position: "relative", zIndex: 1 }}>
                <div
                  style={{
                    fontFamily: MONO,
                    fontSize: 10,
                    letterSpacing: "0.18em",
                    textTransform: "uppercase",
                    color: accent,
                    marginBottom: 9,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  {eyebrow}
                  {soon && (
                    <span
                      style={{
                        background: "rgba(255,255,255,0.15)",
                        borderRadius: 5,
                        padding: "1px 7px",
                        letterSpacing: "0.05em",
                        color: "#fff",
                      }}
                    >
                      Soon
                    </span>
                  )}
                  {counts[mode] > 0 && (
                    <span
                      style={{
                        background: accent,
                        color: "#0a120f",
                        borderRadius: 999,
                        padding: "2px 10px",
                        fontWeight: 800,
                        letterSpacing: "0.02em",
                      }}
                    >
                      {counts[mode]} pending
                    </span>
                  )}
                  {domainRegulatoryOpen > 0 && (
                    <span
                      style={{
                        background: "#e7c979",
                        color: "#1b3824",
                        borderRadius: 999,
                        padding: "2px 10px",
                        fontWeight: 900,
                        letterSpacing: "0.02em",
                      }}
                    >
                      {domainRegulatoryOpen} regulatory review
                      {domainRegulatoryOpen === 1 ? "" : "s"}
                    </span>
                  )}
                </div>
                <div
                  style={{
                    fontFamily: SERIF,
                    fontSize: 25,
                    lineHeight: 1.12,
                    marginBottom: 8,
                    color: "#f6faf8",
                  }}
                >
                  {title}
                </div>
                <p
                  style={{
                    margin: 0,
                    fontSize: 12.8,
                    lineHeight: 1.55,
                    color: "rgba(242,248,246,0.72)",
                    maxWidth: "46ch",
                  }}
                >
                  {desc}
                </p>
              </div>
            </a>
            {isPrimary ? (
              <button
                type="button"
                className="portal-visibility-eye"
                title={`Manage visibility for ${title}`}
                aria-label={`Manage visibility for ${title}`}
                onClick={() => setVisibilityTarget(resourceKey)}
              >
                <Eye size={16} />
              </button>
            ) : null}
            </div>
          ),
        )}
      </div>
      {isPrimary && visibilityTarget ? (
        <PortalVisibilityManager
          resourceKey={visibilityTarget}
          onClose={() => setVisibilityTarget("")}
        />
      ) : null}
    </div>
  );
}

// Staff-portal landing: a domain control centre matching the admin design.
// Domain cards are the primary navigation and the calendar renders only accepted
// task deadlines returned by the protected Remote Tasks API; it never fabricates records.
function StaffHome({ user, onNavigate, hasAssignedOnboarding = false }) {
  const { session } = useAuth();
  const [feedback, setFeedback] = useState({ outcomes: [], unseen: 0 });
  const [showOutcomes, setShowOutcomes] = useState(false);
  const [portalEvents, setPortalEvents] = useState([]);
  const [visibility, setVisibility] = useState({});

  useEffect(() => {
    if (!session?.access_token) return;
    fetch("/api/portal-visibility?scope=me", {
      headers: { Authorization: `Bearer ${session.access_token}` },
    })
      .then((response) =>
        response.ok ? response.json() : { visibility: {} },
      )
      .then((data) => setVisibility(data.visibility || {}))
      .catch(() => setVisibility({}));
    fetch("/api/staff-feedback", {
      headers: { Authorization: `Bearer ${session.access_token}` },
    })
      .then((r) => r.json())
      .then((d) =>
        setFeedback({ outcomes: d.outcomes || [], unseen: d.unseen || 0 }),
      )
      .catch(() => {});
    fetch("/api/portal-events?limit=100", {
      headers: { Authorization: `Bearer ${session.access_token}` },
    })
      .then((r) => r.json())
      .then((d) => setPortalEvents(Array.isArray(d.events) ? d.events : []))
      .catch(() => {});
  }, [session?.access_token]);

  const markSeen = async () => {
    setShowOutcomes(true);
    if (feedback.unseen > 0 && session?.access_token) {
      try {
        await fetch("/api/staff-feedback", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: "{}",
        });
        setFeedback((f) => ({ ...f, unseen: 0 }));
      } catch {}
    }
  };

  // My Onboarding is shown only after an administrator has Lock & Assigned at
  // least one module for this staff member. This prevents a blank domain from
  // appearing for staff who have not been given an onboarding programme.
  const allDomains = [
    {
      key: "staffvideos",
      resourceKey: "staff.domain_videos",
      n: "01",
      eyebrow: "Platform guidance",
      title: "Portal guides",
      desc: "Short walkthroughs for navigating Staff Portal domains, finding the right workflow and working within your role.",
      Icon: PlayCircle,
      photo: "everlastings",
      base: "#235346",
      g1: "#3c8471",
      g2: "#102e27",
    },
    {
      key: "notifications",
      resourceKey: "staff.notifications",
      n: "02",
      eyebrow: "Workflow & alerts",
      title: "Notifications",
      desc: "Task briefs, project allocations and decisions requiring your attention.",
      Icon: BellRing,
      photo: "redtail-cockatoo",
      base: "#19452e",
      g1: "#286544",
      g2: "#071c11",
      href: "/staff/notifications",
    },
    {
      key: "qa",
      resourceKey: "staff.qa",
      n: "QA",
      eyebrow: "Quality & accountability",
      title: "My QA tasks",
      desc: "Your assigned work, independent reviews, delegated approvals and fieldwork acknowledgements.",
      Icon: ClipboardCheck,
      photo: "everlastings",
      base: "#3B7438",
      g1: "#51794a",
      g2: "#173f29",
      href: "/staff/qa",
    },
    {
      key: "projects",
      resourceKey: "staff.projects",
      n: "03",
      eyebrow: "Delivery workspace",
      title: "My Projects",
      desc: "All active project briefs, teams, schedules, QA and budget balances. Update your assigned work in its controlled workspace.",
      Icon: FileText,
      photo: "kangaroo",
      base: "#1d6b6b",
      g1: "#238383",
      g2: "#0c2b2b",
      href: "/staff/projects",
    },
    {
      key: "servicerequests",
      resourceKey: "staff.service_requests",
      n: "04",
      eyebrow: "Staff support",
      title: "Service Requests",
      desc: "Submit and track leave, training, equipment, remote/delivery and other internal requests.",
      Icon: LifeBuoy,
      photo: "bottlebrush",
      base: "#49634f",
      g1: "#6f8d6f",
      g2: "#192a20",
      href: "/staff/service-requests",
    },
    {
      key: "timesheets",
      resourceKey: "staff.timesheets",
      n: "05",
      eyebrow: "Time & delivery",
      title: "Project Tracker Entries",
      desc: "Project tracker history, filters, XLSX export and official time entry.",
      Icon: Clock3,
      photo: "koala",
      base: "#365a6c",
      g1: "#47758a",
      g2: "#132b38",
      href: "/staff/timesheets",
    },
    {
      key: "staffforms",
      resourceKey: "staff.forms",
      n: "06",
      eyebrow: "Safety, requests & governance",
      title: "WHS & EC Forms",
      desc: "Forms, requests, and approved internal policies and procedures.",
      Icon: ShieldCheck,
      photo: "kookaburra",
      base: "#8a5b2e",
      g1: "#c9962a",
      g2: "#2a1c08",
    },
    {
      key: "ldlibrary",
      resourceKey: "staff.learning",
      n: "07",
      eyebrow: "People & learning",
      title: "Learning & Development",
      desc: "Your approved training modules, resources and quizzes.",
      Icon: BookOpen,
      photo: "lorikeet",
      base: "#7d3b5c",
      g1: "#9c4a72",
      g2: "#2a1420",
    },
    {
      key: "species",
      resourceKey: "staff.species",
      n: "08",
      eyebrow: "Species reference",
      title: "Species Profiles & Survey Requirements",
      desc: "Search the threatened flora and fauna library, attach field photos for expert verification, and check survey timing standards.",
      Icon: BookOpen,
      photo: "wattle",
      base: "#1e5b36",
      g1: "#2f8f8f",
      g2: "#0b2317",
    },
    {
      key: "capacity",
      resourceKey: "staff.capacity",
      n: "09",
      eyebrow: "Delivery planning",
      title: "Staff Capacity Planner",
      desc: "See the team's live workload — allocated hours, approved leave and available capacity. Read-only.",
      Icon: CalendarDays,
      photo: "kangaroo",
      base: "#8a6d2f",
      g1: "#c9962a",
      g2: "#2a1c08",
    },
    {
      key: "mine",
      resourceKey: "staff.onboarding",
      n: "10",
      requiresOnboarding: true,
      eyebrow: "Getting started",
      title: "My Onboarding",
      desc: "Your individually assigned onboarding modules and progress record.",
      Icon: ClipboardList,
      photo: "wattle",
      base: "#2f5c2f",
      g1: "#3b7a3d",
      g2: "#123320",
    },
  ];
  const unreadForDomain = (key) =>
    portalEvents.filter((event) => {
      if (event.read_at) return false;
      // Must match the exclusions in StaffNotifications.js's EXCLUDED_EVENT_TYPES —
      // those event types are deliberately hidden from the notification feed
      // because they already surface in My Projects (remote_task_assigned) and
      // Timesheets (project_tracker_entry). Counting them here too made the
      // badge show more than the feed actually displayed underneath it.
      if (key === "notifications")
        return !["remote_task_assigned", "project_tracker_entry", "legis_brief_ready"].includes(String(event.event_type || "")) && event.source_table !== "monday_briefs";
      if (key === "projects")
        return (
          [
            "remote_tasks",
            "project_activities",
          ].includes(event.source_table) ||
          (String(event.event_type || "").includes("project_") && !String(event.event_type || "").includes("tracker")) ||
          String(event.event_type || "").includes("remote_task")
        );
      if (key === "servicerequests")
        return (
          String(event.event_type || "").includes("service_request") ||
          event.source_table === "service_requests"
        );
      if (key === "timesheets")
        return (
          String(event.event_type || "").includes("tracker") ||
          String(event.event_type || "").includes("timesheet")
        );
      return false;
    }).length;
  const domains = allDomains
    .filter((domain) => !domain.requiresOnboarding || hasAssignedOnboarding)
    .filter((domain) => visibility[domain.resourceKey] !== false)
    .map((domain) => ({ ...domain, unread: unreadForDomain(domain.key) }));

  return (
    <div
      className="staff-home-shell"
      style={{
        width: "100%",
        maxWidth: 1440,
        margin: "0 auto",
        display: "flex",
        flexDirection: "column",
        gap: 22,
        fontFamily: FONT,
      }}
    >
      {showOutcomes && feedback.outcomes.length > 0 && (
        <div
          style={{
            background: C.paperCard,
            border: `1px solid ${C.hair}`,
            borderRadius: 15,
            padding: "18px 20px",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 12,
            }}
          >
            <h2
              style={{
                margin: 0,
                fontFamily: SERIF,
                fontSize: 18,
                fontWeight: 400,
                color: C.inkDeep,
              }}
            >
              Recent outcomes
            </h2>
            <button
              onClick={() => setShowOutcomes(false)}
              style={{
                background: "none",
                border: "none",
                color: C.sage,
                cursor: "pointer",
                fontFamily: MONO,
                fontSize: 11,
                textTransform: "uppercase",
                letterSpacing: "0.08em",
              }}
            >
              Hide
            </button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
            {feedback.outcomes.slice(0, 8).map((o) => {
              const good = o.status === "approved" || o.status === "reviewed";
              const actioned = o.status === "actioned";
              const col = actioned ? C.gold : good ? C.eucalypt : C.rustAccent;
              const label =
                {
                  approved: "Approved",
                  declined: "Declined",
                  reviewed: "Reviewed",
                  actioned: "Action required",
                }[o.status] || o.status;
              return (
                <div
                  key={o.kind + o.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    padding: "10px 12px",
                    border: `1px solid ${C.hairSoft}`,
                    borderRadius: 10,
                    borderLeft: `3px solid ${col}`,
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{ fontSize: 13.5, fontWeight: 600, color: C.ink }}
                    >
                      {o.kind === "whs" ? whsFormDisplayTitle(o.type, o.title) : o.title}
                    </div>
                    {o.note && (
                      <div
                        style={{
                          fontSize: 12,
                          color: C.sageText,
                          marginTop: 3,
                        }}
                      >
                        Note: {o.note}
                      </div>
                    )}
                    <div style={{ fontSize: 11, color: C.sage, marginTop: 3 }}>
                      {o.at ? new Date(o.at).toLocaleDateString("en-AU") : ""}
                    </div>
                  </div>
                  <span
                    style={{
                      fontSize: 10.5,
                      fontWeight: 800,
                      textTransform: "uppercase",
                      letterSpacing: "0.03em",
                      color: col,
                      background: `${col}14`,
                      padding: "3px 10px",
                      borderRadius: 999,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {label}
                  </span>
                </div>
              );
            })}
          </div>
          <p
            style={{
              margin: "12px 0 0",
              fontSize: 11.5,
              color: C.sage,
              fontStyle: "italic",
            }}
          >
            Full detail is in your submission history within the WHS &amp; EC
            Forms area.
          </p>
        </div>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) 330px",
          gap: 26,
          alignItems: "start",
        }}
        className="staff-home-grid"
      >
        {/* Domains — left */}
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(2, minmax(0,1fr))",
              gap: 16,
            }}
            className="staff-domain-grid"
          >
            {domains.map(
              ({
                key,
                n,
                eyebrow,
                title,
                desc,
                Icon,
                photo,
                base,
                g1,
                g2,
                href,
                unread,
              }) => (
                <a
                  key={key}
                  href="#"
                  onClick={(e) => {
                    e.preventDefault();
                    if (href) window.location.href = href;
                    else onNavigate(key);
                  }}
                  className="ec-row"
                  style={{
                    position: "relative",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "flex-end",
                    minHeight: 214,
                    padding: 22,
                    borderRadius: 16,
                    overflow: "hidden",
                    color: "#fff",
                    background: base,
                    textDecoration: "none",
                    boxShadow:
                      "0 1px 2px rgba(18,33,26,.07), 0 22px 44px -30px rgba(18,33,26,.55)",
                  }}
                >
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      background: `url('/assets/${photo}.png') center/cover`,
                      filter: "grayscale(0.35)",
                      opacity: 0.82,
                    }}
                  />
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      background: `linear-gradient(150deg, ${g1}, ${g2} 82%)`,
                      mixBlendMode: "multiply",
                    }}
                  />
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      background:
                        "linear-gradient(to top, rgba(6,18,12,.88), rgba(6,18,12,.05) 68%)",
                    }}
                  />
                  <div
                    style={{
                      position: "relative",
                      display: "flex",
                      flexDirection: "column",
                      height: "100%",
                      justifyContent: "space-between",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                      }}
                    >
                      <div
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: 9,
                          background: "rgba(255,255,255,.16)",
                          border: "1px solid rgba(255,255,255,.24)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        <Icon size={17} />
                      </div>
                      {unread ? (
                        <span
                          className="ec-row-unread"
                          aria-label={`${unread > 99 ? "More than 99" : unread} unread items`}
                        >
                          {unread > 99 ? "99+" : unread}
                        </span>
                      ) : null}
                    </div>
                    <div>
                      <div
                        style={{
                          fontFamily: MONO,
                          fontSize: 10,
                          letterSpacing: "0.18em",
                          textTransform: "uppercase",
                          color: "rgba(233,201,121,0.95)",
                          marginBottom: 8,
                        }}
                      >
                        {eyebrow}
                      </div>
                      <div
                        style={{
                          fontFamily: SERIF,
                          fontSize: 25,
                          lineHeight: 1.12,
                          marginBottom: 7,
                        }}
                      >
                        {title}
                      </div>
                      <p
                        style={{
                          margin: 0,
                          fontSize: 12.8,
                          lineHeight: 1.5,
                          color: "rgba(255,255,255,0.8)",
                        }}
                      >
                        {desc}
                      </p>
                    </div>
                  </div>
                </a>
              ),
            )}
          </div>
        </div>

        {/* Noticeboard + calendar — right */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div
            style={{
              background: C.paperCard,
              border: `1px solid ${C.hair}`,
              borderRadius: 15,
              padding: "18px 20px",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 10,
              }}
            >
              <h2
                style={{
                  margin: 0,
                  fontFamily: SERIF,
                  fontSize: 18,
                  fontWeight: 400,
                  color: C.inkDeep,
                }}
              >
                Staff noticeboard
              </h2>
              <a
                href="/staff/noticeboard?workspace=staffhome"
                style={{
                  fontFamily: MONO,
                  fontSize: 10.5,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  fontWeight: 500,
                  color: C.teal,
                  textDecoration: "none",
                }}
              >
                Open →
              </a>
            </div>
            <Noticeboard compact />
          </div>

          <StaffPortalTaskCalendar />
        </div>
      </div>
    </div>
  );
}

const PORTAL_WORKSPACE_MODES = {
  staff: new Set(["staffhome", "library", "mine", "ldlibrary", "staffvideos", "species", "capacity", "staffforms"]),
  admin: new Set(["home", "library", "portalmgmt", "draft", "adminprojects", "quotepipeline", "staffcapacity", "remoteops", "whsmonitor", "regulatorywatch", "servicerequests", "ldlibrary", "internalregisters", "adminvideos", "speciesprofiles", "staff", "healthreport"]),
};
const LEGACY_WORKSPACE_MODES = { forms: "staffforms", whsmonitor: "whsmonitor", "regulatory-watch": "regulatorywatch", regulatorywatch: "regulatorywatch", quote_pipeline: "quotepipeline", quotepipeline: "quotepipeline", adminprojects: "adminprojects", portalmgmt: "portalmgmt", species: "species" };

function resolvePortalWorkspace(activePortal, includeIncomingUrl = false) {
  const home = activePortal === "admin" ? "home" : "staffhome";
  if (typeof window === "undefined") return home;
  try {
    const valid = (value) => PORTAL_WORKSPACE_MODES[activePortal].has(value);
    if (includeIncomingUrl) {
      const params = new URLSearchParams(window.location.search);
      const requestedPortal = params.get("portal");
      if (!requestedPortal || requestedPortal === activePortal) {
        const requested = params.get("workspace") || LEGACY_WORKSPACE_MODES[params.get("area") || params.get("mode")];
        if (valid(requested)) return requested;
      }
    }
    const key = activePortal === "admin" ? "ec-admin-portal-location" : "ec-staff-portal-location";
    const saved = window.localStorage.getItem(key);
    return valid(saved) ? saved : home;
  } catch { return home; }
}

export default function OnboardingWorkbook() {
  const {
    user,
    session,
    isAdmin: hasAdminRights,
    portal,
    setPortal,
    signOut,
  } = useAuth();
  // The whole workbook keys off "isAdmin" for what to show/allow. Being in the
  // staff portal means seeing the staff experience even if you hold admin
  // rights, so the effective admin flag is role AND portal — not role alone.
  const inAdminPortal = hasAdminRights && portal === "admin";
  const isAdmin = inAdminPortal;
  const [data, setData] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState("");
  const portalLocationKey = inAdminPortal
    ? "ec-admin-portal-location"
    : "ec-staff-portal-location";
  const portalHomeMode = inAdminPortal ? "home" : "staffhome";
  const activePortal = inAdminPortal ? "admin" : "staff";
  const [workspaceLocation, setWorkspaceLocation] = useState(() => ({
    portal: activePortal, mode: resolvePortalWorkspace(activePortal, true),
  }));
  // Derive the incoming portal's location before rendering or persistence. Never
  // save the outgoing portal's mode under the incoming portal's storage key.
  const mode = workspaceLocation.portal === activePortal
    ? workspaceLocation.mode : resolvePortalWorkspace(activePortal);
  const setMode = useCallback((nextMode) => {
    setWorkspaceLocation((current) => ({
      portal: activePortal,
      mode: typeof nextMode === "function" ? nextMode(current.mode) : nextMode,
    }));
  }, [activePortal]);

  const visitedWorkspaces = useRef([]);
  const lastWorkspace = useRef(null);
  useEffect(() => {
    if (lastWorkspace.current && lastWorkspace.current !== mode) visitedWorkspaces.current.push(lastWorkspace.current);
    lastWorkspace.current = mode;
  }, [mode]);
  useEffect(() => { visitedWorkspaces.current = []; lastWorkspace.current = null; }, [inAdminPortal]);

  // Preserve a user's working location independently in the Staff and Admin
  // experiences. Restoring a saved location prevents a browser reload or a
  // switch between open windows from dropping the user back at the home cards;
  // every rendered workspace remains separately guarded by isAdmin.
  useEffect(() => {
    try {
      const nextMode = PORTAL_WORKSPACE_MODES[activePortal].has(mode) ? mode : portalHomeMode;
      if (workspaceLocation.portal !== activePortal || workspaceLocation.mode !== nextMode) {
        setWorkspaceLocation({ portal: activePortal, mode: nextMode });
      }
      window.localStorage.setItem(portalLocationKey, nextMode);

      // Keep the exact active domain in the browser URL without navigating or
      // dropping component state. This survives refresh, duplicated tabs and a
      // user returning to a previously open portal window.
      const url = new URL(window.location.href);
      url.searchParams.set("portal", activePortal);
      if (nextMode === portalHomeMode) url.searchParams.delete("workspace");
      else url.searchParams.set("workspace", nextMode);
      window.history.replaceState(window.history.state, "", url.toString());
    } catch {}
  }, [mode, activePortal, workspaceLocation, portalHomeMode, portalLocationKey]);

  // Deliberately do not listen for focus or storage events here. Each open tab
  // keeps its own React state and URL, so moving between tabs never replaces the
  // page being worked on. localStorage above is used only to seed a newly opened
  // portal window that has no explicit workspace URL.
  const [libraryTopic, setLibraryTopic] = useState(null);
  const [hasAssignedOnboarding, setHasAssignedOnboarding] = useState(false);
  const goToLibraryTopic = useCallback((topic) => {
    setLibraryTopic(topic);
    setMode("library");
  }, []);

  // The Staff Portal must not advertise My Onboarding until an administrator has
  // explicitly locked and assigned at least one module to the signed-in user.
  useEffect(() => {
    let current = true;
    if (!user?.id) {
      setHasAssignedOnboarding(false);
      return () => {
        current = false;
      };
    }
    supabase
      .from("assigned_modules")
      .select("id")
      .eq("staff_user_id", user.id)
      .eq("unlocked", true)
      .limit(1)
      .then(({ data, error }) => {
        if (current)
          setHasAssignedOnboarding(!error && (data || []).length > 0);
      })
      .catch(() => {
        if (current) setHasAssignedOnboarding(false);
      });
    return () => {
      current = false;
    };
  }, [user?.id]);

  useEffect(() => {
    if (!inAdminPortal && !hasAssignedOnboarding && mode === "mine")
      setMode("staffhome");
  }, [hasAssignedOnboarding, inAdminPortal, mode]);
  useEffect(() => {
    const handler = () => setMode("remoteops");
    const quoteHandler = () => setMode("quotepipeline");
    if (typeof window !== "undefined") {
      window.addEventListener("ec-goto-remoteops", handler);
      window.addEventListener("ec-goto-quotepipeline", quoteHandler);
    }
    return () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("ec-goto-remoteops", handler);
        window.removeEventListener("ec-goto-quotepipeline", quoteHandler);
      }
    };
  }, []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [displayMode, setDisplayMode] = useState("auto");
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("ec-display-mode");
      if (["auto", "desktop", "tablet", "mobile"].includes(saved))
        setDisplayMode(saved);
    } catch {}
  }, []);
  const updateDisplayMode = useCallback((nextMode) => {
    setDisplayMode(nextMode);
    try {
      window.localStorage.setItem("ec-display-mode", nextMode);
    } catch {}
  }, []);
  // Projects & Operations intentionally contains delivery setup and portfolio
  // health only. Quote Pipeline is its own Commercial Control domain card.
  const initialProjectLocation = (() => {
    if (typeof window === "undefined") return { view: "setup", id: "", name: "" };
    try {
      const params = new URLSearchParams(window.location.search);
      const view = params.get("projectView");
      return {
        view: ["setup", "tracker", "portfolio", "health", "closeout", "qa"].includes(view) ? view : "setup",
        id: params.get("projectId") || "",
        name: params.get("projectName") || "",
      };
    } catch {
      return { view: "setup", id: "", name: "" };
    }
  })();
  const [projectsSubview, setProjectsSubview] = useState(initialProjectLocation.view); // "setup" | "tracker" | "portfolio" | "health" | "closeout"
  const [projectTrackerTargetId, setProjectTrackerTargetId] = useState(initialProjectLocation.id);
  const [projectSetupTargetId, setProjectSetupTargetId] = useState(initialProjectLocation.id || null);
  const [projectCloseOutTarget, setProjectCloseOutTarget] = useState({ id: initialProjectLocation.id, name: initialProjectLocation.name });
  const [projectQaTargetId, setProjectQaTargetId] = useState(initialProjectLocation.id || null);
  const qaActorKey = inAdminPortal && session?.user?.id ? `${session.user.id}:admin` : "";
  const qaToken = session?.access_token || "";
  const [qaAccess, setQaAccess] = useState({ actor: "", token: "", status: "loading" });
  const qaRequestRef = useRef(null);
  if (!qaRequestRef.current || qaRequestRef.current.actor !== qaActorKey || qaRequestRef.current.token !== qaToken || qaRequestRef.current.mode !== mode) {
    qaRequestRef.current = { actor: qaActorKey, token: qaToken, mode };
  }
  const qaRequestIdentity = qaRequestRef.current;
  const qaVisibility = !qaActorKey || !qaToken ? "hidden"
    : qaAccess.actor === qaActorKey && qaAccess.token === qaToken ? qaAccess.status : "loading";
  const qaMountKey = `${qaActorKey}:${projectQaTargetId || "portfolio"}`;
  const qaMountRef = useRef({ key: "", authorised: false });
  if (qaMountRef.current.key !== qaMountKey || !qaActorKey || !qaToken || qaVisibility === "hidden") {
    qaMountRef.current = { key: qaMountKey, authorised: false };
  }
  if (qaVisibility === "visible") qaMountRef.current.authorised = true;
  const qaMounted = qaMountRef.current.authorised;
  const [portfolioVisibility, setPortfolioVisibility] = useState("loading");
  const [managementAccess, setManagementAccess] = useState({ token: "", status: "loading" });
  const managementVisibility = managementAccess.token === session?.access_token ? managementAccess.status : "loading";

  useEffect(() => {
    if (!inAdminPortal || !["portalmgmt", "staff"].includes(mode) || !session?.access_token) return;
    const controller = new AbortController();
    const token = session.access_token;
    setManagementAccess({ token, status: "loading" });
    fetch("/api/portal-visibility?scope=me&resources=admin.portal_management", {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: controller.signal,
    }).then((response) => {
      if (!response.ok) throw new Error("Could not check Portal Management access.");
      return response.json();
    }).then((body) => setManagementAccess({ token, status: body.visibility?.["admin.portal_management"] === true ? "visible" : "hidden" }))
      .catch((error) => { if (error.name !== "AbortError") setManagementAccess({ token, status: "error" }); });
    return () => controller.abort();
  }, [inAdminPortal, mode, session?.access_token]);

  useEffect(() => {
    if (!qaActorKey || mode !== "adminprojects" || !qaToken) return;
    const controller = new AbortController();
    let disposed = false;
    const current = () => !disposed && !controller.signal.aborted && qaRequestRef.current === qaRequestIdentity;
    const update = (status) => { if (current()) setQaAccess({ actor: qaActorKey, token: qaToken, status }); };
    update("loading");
    fetch("/api/portal-visibility?scope=me&resources=admin.projects.qa", {
      headers: { Authorization: `Bearer ${qaToken}` }, cache: "no-store", signal: controller.signal,
    }).then((response) => {
      if ([401, 403, 404].includes(response.status)) { update("hidden"); return null; }
      if (!response.ok) throw new Error("Could not check QA visibility.");
      return response.json();
    }).then((body) => { if (body) update(body.visibility?.["admin.projects.qa"] === true ? "visible" : "hidden"); })
      .catch((error) => { if (error.name !== "AbortError") update("error"); });
    return () => { disposed = true; controller.abort(); };
  }, [qaActorKey, qaToken, mode, qaRequestIdentity]);

  useEffect(() => {
    if (!inAdminPortal || mode !== "adminprojects" || !session?.access_token) return;
    const controller = new AbortController();
    setPortfolioVisibility("loading");
    fetch("/api/portal-visibility?scope=me&resources=admin.projects.portfolio", {
      headers: { Authorization: `Bearer ${session.access_token}` },
      cache: "no-store",
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw new Error("Could not check portfolio visibility.");
        return response.json();
      })
      .then((body) => setPortfolioVisibility(body.visibility?.["admin.projects.portfolio"] === true ? "visible" : "hidden"))
      .catch((error) => { if (error.name !== "AbortError") setPortfolioVisibility("error"); });
    return () => controller.abort();
  }, [inAdminPortal, mode, session?.access_token]);

  // The main workspace persists above. Preserve the selected Project &
  // Operations subview and project too, so opening a separate file/page and
  // returning never drops someone back at the project-domain landing page.
  useEffect(() => {
    if (mode !== "adminprojects" || typeof window === "undefined") return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("projectView", projectsSubview);
      const projectId = projectsSubview === "tracker"
        ? projectTrackerTargetId
        : projectsSubview === "setup"
          ? projectSetupTargetId
          : projectsSubview === "closeout"
            ? projectCloseOutTarget.id
            : projectsSubview === "qa"
              ? projectQaTargetId
              : "";
      if (projectId) url.searchParams.set("projectId", projectId);
      else url.searchParams.delete("projectId");
      if (projectsSubview === "closeout" && projectCloseOutTarget.name) url.searchParams.set("projectName", projectCloseOutTarget.name);
      else url.searchParams.delete("projectName");
      window.history.replaceState(window.history.state, "", url.toString());
    } catch {}
  }, [mode, projectsSubview, projectTrackerTargetId, projectSetupTargetId, projectCloseOutTarget, projectQaTargetId]);

  // Compatibility for the retired standalone Health Report route. Quote
  // Pipeline and Remote Operations remain first-class administrator domains.
  useEffect(() => {
    if (!inAdminPortal || mode !== "healthreport") return;
    setProjectsSubview("health");
    setMode("adminprojects");
  }, [inAdminPortal, mode]);

  const showToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2200);
  }, []);

  const load = useCallback(async () => {
    setLoaded(false);
    setLoadError("");
    try {
      const wb = await db.fetchWorkbook();
      if (!wb) throw new Error("No workbook data was returned.");
      setData(wb);
    } catch (e) {
      console.error(e);
      setLoadError("Couldn't load the onboarding workbook. Check your connection and retry, or sign out.");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const mutate = (fn) =>
    setData((prev) => {
      // structuredClone-free shallow-safe mutation: operate on the same
      // object graph the callback closures already captured, then
      // shallow-copy to trigger a re-render.
      fn(prev);
      return {
        ...prev,
        phases: [...prev.phases],
        ldMonths: [...prev.ldMonths],
      };
    });

  if (loadError) {
    return (
      <main className="ec-portal-shell ec-workbook-recovery">
        <h1>Workbook unavailable</h1>
        <p role="alert">{loadError}</p>
        <div className="ec-recovery-actions">
          <button type="button" onClick={load}>Retry</button>
          <button type="button" onClick={signOut}>Sign out</button>
        </div>
      </main>
    );
  }

  if (!loaded || !data) {
    return (
      <div
        className="ec-portal-shell" role="status"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          height: "100%",
          fontFamily: FONT,
          color: C.green800,
        }}
      >
        Loading the onboarding workbook…
      </div>
    );
  }

  const navItems = [
    ...data.phases.map((p) => ({
      id: p.id,
      label: p.label,
      ...phaseCounts(p),
    })),
    { id: "ld", label: "Learning & Development", ...ldCounts(data.ldMonths) },
  ];

  return (
    <div
      className={`ec-portal-shell ec-display-${displayMode}`}
      style={{
        minHeight: "100%",
        background: C.bg,
        fontFamily: FONT,
        color: C.ink,
        borderRadius: 12,
        overflow: "hidden",
        border: `1px solid ${C.line}`,
      }}
    >
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,300..700;1,6..72,300..500&family=Archivo:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&display=swap"
      />
      <style>{`
        @keyframes wb-spin { to { transform: rotate(360deg); } }
        .wb-spin { animation: wb-spin 0.8s linear infinite; }
        @media print {
          nav, [data-print="hide"] { display: none !important; }
          button:not(.check-box) { display: none !important; }
          .module-body { display: flex !important; }
          a { color: ${C.green500} !important; text-decoration: underline !important; }
          input, textarea { border-color: #ccc !important; background: #fff !important; }
          body { background: #fff !important; }
        }
      `}</style>

      {/* Header */}
      <header
        style={{
          position: "relative",
          overflow: "hidden",
          background: C.forest,
          color: "#f2f6ef",
        }}
      >
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: "url('/assets/rosella.png') center 38%/cover",
            filter: "grayscale(0.4)",
            opacity: 0.34,
          }}
        />
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: `linear-gradient(100deg, ${C.forestDeep} 0%, #1c5231 55%, #3d7a45 100%)`,
            mixBlendMode: "multiply",
          }}
        />
        <div
          style={{
            position: "relative",
            maxWidth: 1240,
            margin: "0 auto",
            padding: "24px 32px 22px",
            display: "flex",
            alignItems: "center",
            gap: 22,
            flexWrap: "wrap",
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: 9,
              padding: "8px 11px",
              display: "flex",
              alignItems: "center",
            }}
          >
            <img
              src="/logo.png"
              alt="Ecology Consulting"
              style={{ height: 28, width: "auto", display: "block" }}
            />
          </div>
          <div style={{ flex: "1 1 240px" }}>
            <div
              style={{
                fontFamily: SERIF,
                fontSize: 25,
                fontWeight: 400,
                lineHeight: 1.15,
              }}
            >
              Welcome, {displayNameFromEmail(user?.email)}
            </div>
            <div
              style={{
                fontFamily: MONO,
                fontSize: 11,
                letterSpacing: "0.1em",
                textTransform: "uppercase",
                color: "rgba(242,246,239,0.62)",
                marginTop: 5,
              }}
            >
              {new Date().toLocaleDateString("en-AU", {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
              })}{" "}
              · {inAdminPortal ? "Admin portal" : "Staff portal"}
            </div>
          </div>
          <div
            data-print="hide"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <button type="button" className="ec-hdr-btn" style={ecHdrBtn} onClick={() => {
              const previous = visitedWorkspaces.current.pop();
              lastWorkspace.current = previous || (inAdminPortal ? "home" : "staffhome");
              setMode(lastWorkspace.current);
            }} title="Return to the previous portal workspace">Back</button>
            <button
              onClick={() => {
                setMode(inAdminPortal ? "home" : "staffhome");
                if (typeof window !== "undefined")
                  window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className="ec-hdr-btn"
              style={ecHdrBtnGold}
              title={
                inAdminPortal
                  ? "Return to the admin home"
                  : "Return to the staff home"
              }
            >
              <HomeIcon size={13} /> Home
            </button>
            {hasAdminRights && (
              <button
                onClick={() => setPortal(inAdminPortal ? "staff" : "admin")}
                className="ec-hdr-btn"
                style={inAdminPortal ? ecHdrBtn : ecHdrBtnGold}
                title={
                  inAdminPortal
                    ? "Switch to your staff portal"
                    : "Switch to the admin portal"
                }
              >
                {inAdminPortal ? (
                  <>
                    <Users2 size={13} /> Staff portal
                  </>
                ) : (
                  <>
                    <ShieldCheck size={13} /> Admin portal
                  </>
                )}
              </button>
            )}
            <SaveStatus />
            <button
              onClick={() => setSettingsOpen(true)}
              className="ec-hdr-btn"
              style={ecHdrBtn}
            >
              <Settings size={13} /> Settings
            </button>
            <button
              onClick={() => window.print()}
              className="ec-hdr-btn"
              style={ecHdrBtn}
            >
              <FileText size={13} /> Save as PDF
            </button>
            <button
              onClick={() => {
                if (window.confirm("Sign out of the portal?")) signOut();
              }}
              className="ec-hdr-btn"
              style={ecHdrBtnGhost}
            >
              <LogOut size={13} /> Sign out
            </button>
          </div>
        </div>
      </header>

      {/* Domain cards and the persistent header Home control are the sole portal-level navigation.
          Embedded sub-tabs remain available inside each selected domain. */}
      {inAdminPortal && (
        <nav
          hidden
          aria-label="Retired portal topic navigation"
          style={{
            position: "sticky",
            top: 0,
            zIndex: 50,
            background: `${C.paperAlt}f2`,
            backdropFilter: "blur(10px)",
            borderBottom: `1px solid ${C.hair}`,
            padding: "13px 32px",
          }}
        >
          <div
            style={{
              maxWidth: 1240,
              margin: "0 auto",
              display: "flex",
              gap: 10,
              flexWrap: "wrap",
              alignItems: "stretch",
            }}
          >
            {[
              {
                key: "staffhome",
                label: "Home",
                desc: "Your staff portal home",
                Icon: HomeIcon,
                staffOnly: true,
              },
              {
                key: "home",
                label: "Home",
                desc: "Your starting point",
                Icon: HomeIcon,
                adminOnly: true,
              },
              {
                key: "portalmgmt",
                label: "Portal Management",
                desc: "Staff, progress & onboarding",
                Icon: Users2,
                adminOnly: true,
              },
              {
                key: "mine",
                label: "My Onboarding",
                desc: "Your personally assigned modules",
                Icon: ClipboardList,
                staffOnly: true,
                requiresOnboarding: true,
              },
              {
                key: "staffforms",
                label: "WHS & EC Forms",
                desc: "Forms, requests and Internal Governance",
                Icon: ShieldCheck,
                staffOnly: true,
              },
              {
                key: "ldlibrary",
                label: "Learning & Development",
                desc: "Modules, resources & quizzes",
                Icon: BookOpen,
                staffOnly: true,
              },
              {
                key: "species",
                label: "Species Profiles & Survey Requirements",
                desc: "Flora, fauna & survey timing standards",
                Icon: BookOpen,
                staffOnly: true,
              },
              {
                key: "capacity",
                label: "Staff Capacity Planner",
                desc: "Team workload, leave & available capacity (read-only)",
                Icon: CalendarDays,
                staffOnly: true,
              },
              {
                key: "projects",
                label: "Projects & Tracker",
                desc: "Your allocations, schedules, work status and budget",
                Icon: FileText,
                staffOnly: true,
                href: "/staff/projects",
              },
              {
                key: "timesheets",
                label: "Project Tracker",
                desc: "Your project tracker entries and activity status",
                Icon: Clock3,
                staffOnly: true,
                href: "/staff/timesheets",
              },
              // "Task Briefs" removed: it pointed at the retired
              // /staff/remote-operations route, and the Notifications domain
              // card above already covers "Task briefs, project allocations and
              // decisions requiring your attention" — two cards, one
              // destination. Remote/delivery issues are raised through Service
              // Requests ("Remote / delivery issue").
            ]
              .filter((item) => {
                if (item.requiresOnboarding && !hasAssignedOnboarding)
                  return false;
                if (item.staffOnly) return !inAdminPortal;
                if (item.adminOnly) return inAdminPortal;
                return true;
              })
              .map(({ key, label, desc, Icon, href }) => {
                const active = mode === key;
                return (
                  <button
                    key={key}
                    onClick={() => {
                      if (href) {
                        const target = new URL(href, window.location.origin);
                        target.searchParams.set("workspace", mode);
                        window.location.href = `${target.pathname}${target.search}${target.hash}`;
                        return;
                      }
                      setMode(key);
                      if (key === "library") setLibraryTopic(null);
                    }}
                    className="ec-nav-tab"
                    style={{
                      cursor: "pointer",
                      display: "flex",
                      flexDirection: "column",
                      gap: 3,
                      alignItems: "flex-start",
                      padding: "9px 15px",
                      borderRadius: 10,
                      fontFamily: FONT,
                      textAlign: "left",
                      minWidth: 150,
                      border: `1px solid ${active ? "transparent" : C.hairSoft}`,
                      background: active
                        ? C.paperCard
                        : "rgba(255,253,248,0.55)",
                      boxShadow: active
                        ? `inset 3px 0 0 ${C.eucalypt}`
                        : "none",
                    }}
                  >
                    <span
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 7,
                        fontSize: 13,
                        fontWeight: 600,
                        color: active ? C.inkDeep : C.sageText,
                      }}
                    >
                      <Icon size={14} /> {label}
                    </span>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 400,
                        color: C.sage,
                        lineHeight: 1.3,
                      }}
                    >
                      {desc}
                    </span>
                  </button>
                );
              })}
          </div>
        </nav>
      )}

      {/* Main content */}
      <div
        className="wb-layout"
        style={{
          // The Project Tracker's timesheet tab carries seven operational
          // columns. On a wide desktop, give this focused admin workspace a
          // wider canvas so entries remain readable without horizontal sliding.
          maxWidth: inAdminPortal && mode === "adminprojects" && projectsSubview === "tracker" ? 1600 : 1280,
          margin: "0 auto",
          padding: "40px 32px 80px",
          display: "flex",
          gap: 32,
          alignItems: "flex-start",
          background: C.paper,
        }}
      >
        {/* Retired checklist-only shell: portal users always land on a domain home. */}
        <main
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            gap: 56,
          }}
        >
          {mode === "staffhome" && !inAdminPortal ? (
            <StaffHome
              user={user}
              onNavigate={setMode}
              hasAssignedOnboarding={hasAssignedOnboarding}
            />
          ) : mode === "library" ? (
            <ResourceLibrary
              key={libraryTopic || "root"}
              isAdmin={isAdmin}
              onToast={showToast}
              initialTopic={libraryTopic}
            />
          ) : mode === "mine" && !inAdminPortal && hasAssignedOnboarding ? (
            <MyOnboarding onToast={showToast} />
          ) : mode === "mine" && !inAdminPortal ? (
            <StaffHome
              user={user}
              onNavigate={setMode}
              hasAssignedOnboarding={hasAssignedOnboarding}
            />
          ) : isAdmin && ["portalmgmt", "staff"].includes(mode) && managementVisibility !== "visible" ? (
            <p role="status">{managementVisibility === "loading" ? "Checking Portal Management access…" : managementVisibility === "error" ? "Could not check Portal Management access. Please refresh." : "You do not have access to Portal Management. Please email the Project Manager if you need access."}</p>
          ) : isAdmin && mode === "portalmgmt" && managementVisibility === "visible" ? (
            <PortalManagement
              onToast={showToast}
              onboardingContent={
                <div className="pm-onboarding-content">
                  <BlankInductionPrintButton phases={data.phases} />
                  <StaffProgress onToast={showToast} />
                  <DraftOnboarding
                    onToast={showToast}
                    currentEmail={user?.email}
                  />
                  <AdminOnboardingAssignments onToast={showToast} />
                </div>
              }
            />
          ) : isAdmin && mode === "draft" ? (
            <DraftOnboarding onToast={showToast} currentEmail={user?.email} />
          ) : isAdmin && mode === "adminprojects" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              <div
                className="admin-subtabs"
                data-print="hide"
                role="tablist"
                aria-label="Projects and Operations areas"
              >
                <button
                  role="tab"
                  aria-selected={projectsSubview === "setup"}
                  className={
                    "admin-subtab" + (projectsSubview === "setup" ? " sel" : "")
                  }
                  onClick={() => setProjectsSubview("setup")}
                >
                  Initiate &amp; plan
                </button>
                <button
                  role="tab"
                  aria-selected={projectsSubview === "tracker"}
                  className={
                    "admin-subtab" +
                    (projectsSubview === "tracker" ? " sel" : "")
                  }
                  onClick={() => setProjectsSubview("tracker")}
                >
                  <ClipboardList size={13} /> Project Tracker
                </button>
                {qaVisibility === "visible" && <button
                  role="tab"
                  aria-selected={projectsSubview === "qa"}
                  className={"admin-subtab" + (projectsSubview === "qa" ? " sel" : "")}
                  onClick={() => { setProjectQaTargetId(null); setProjectsSubview("qa"); }}
                >
                  <ClipboardCheck size={13} /> Portfolio QA status
                </button>}
                {portfolioVisibility === "visible" && <button
                  role="tab"
                  aria-selected={projectsSubview === "portfolio"}
                  className={
                    "admin-subtab" +
                    (projectsSubview === "portfolio" ? " sel" : "")
                  }
                  onClick={() => setProjectsSubview("portfolio")}
                >
                  <BarChart3 size={13} /> Portfolio tracker overview
                </button>}
                <button
                  role="tab"
                  aria-selected={projectsSubview === "health"}
                  className={
                    "admin-subtab" +
                    (projectsSubview === "health" ? " sel" : "")
                  }
                  onClick={() => setProjectsSubview("health")}
                >
                  <TrendingUp size={13} /> Health report
                </button>
                <button
                  role="tab"
                  aria-selected={projectsSubview === "closeout"}
                  className={
                    "admin-subtab" +
                    (projectsSubview === "closeout" ? " sel" : "")
                  }
                  onClick={() => setProjectsSubview("closeout")}
                >
                  <ClipboardCheck size={13} /> Project Close-out
                </button>
              </div>
              {projectsSubview === "setup" && (
                <AdminProjectSetup
                  initialProjectId={projectSetupTargetId}
                  qaVisibility={qaVisibility}
                  onOpenTracker={(projectId) => {
                    setProjectTrackerTargetId(projectId || "");
                    setProjectsSubview("tracker");
                  }}
                  onOpenCloseOut={(projectId, projectName) => {
                    setProjectCloseOutTarget({ id: projectId || "", name: projectName || "" });
                    setProjectsSubview("closeout");
                  }}
                  onOpenInternalQa={qaVisibility === "visible" ? (projectId) => {
                    setProjectQaTargetId(projectId || null);
                    setProjectsSubview("qa");
                  } : null}
                />
              )}
              {projectsSubview === "tracker" && (
                <AdminProjectTracker
                  initialProjectId={projectTrackerTargetId}
                  qaVisibility={qaVisibility}
                  onToast={showToast}
                  onOpenProjectSetup={(projectId) => {
                    setProjectSetupTargetId(projectId);
                    setProjectsSubview("setup");
                  }}
                  onOpenInternalQa={qaVisibility === "visible" ? (projectId) => {
                    setProjectQaTargetId(projectId || null);
                    setProjectsSubview("qa");
                  } : null}
                />
              )}
              {projectsSubview === "qa" && <>
                <div hidden={qaVisibility !== "visible"} inert={qaVisibility !== "visible" ? "" : undefined}>
                {qaMounted ? (
                <ProjectQADashboard
                  key={qaMountKey}
                  projectId={projectQaTargetId}
                  portfolioMode={!projectQaTargetId}
                  onBack={() => setProjectQaTargetId(null)}
                />
                ) : null}
                </div>
                {qaVisibility !== "visible" ? <p role="status">{qaVisibility === "loading" ? "Checking QA access…" : qaVisibility === "error" ? "Could not check QA access. Please refresh." : "You do not have access to Internal QA."}</p> : null}
              </>}
              {projectsSubview === "portfolio" && portfolioVisibility !== "visible" && (
                <p role="status">
                  {portfolioVisibility === "loading" ? "Checking portfolio visibility…" : portfolioVisibility === "error" ? "Could not check portfolio visibility. Please refresh or contact an administrator." : "You do not have access to this portal area. Please email the Project Manager if you need access."}
                </p>
              )}
              {(projectsSubview === "health" || (projectsSubview === "portfolio" && portfolioVisibility === "visible")) && (
                <ProjectHealthReport
                  key={projectsSubview}
                  view={projectsSubview}
                  onManageProject={(projectId) => {
                    setProjectSetupTargetId(projectId);
                    setProjectsSubview("setup");
                  }}
                  onOpenProjectTracker={(projectId) => {
                    setProjectTrackerTargetId(projectId);
                    setProjectsSubview("tracker");
                  }}
                />
              )}
              {projectsSubview === "closeout" && (
                projectCloseOutTarget.id ? (
                  <div>
                    <div data-print="hide" style={{ marginBottom: 16 }}>
                      <button type="button" className="aps-secondary" onClick={() => setProjectCloseOutTarget({ id: "", name: "" })}>
                        Choose another project
                      </button>
                    </div>
                    <ProjectCloseOut
                      key={projectCloseOutTarget.id}
                      projectId={projectCloseOutTarget.id}
                      projectName={projectCloseOutTarget.name}
                      onToast={showToast}
                    />
                  </div>
                ) : (
                  <ProjectCloseOutSelector
                    onOpen={(project) => setProjectCloseOutTarget({ id: project.id, name: project.name })}
                  />
                )
              )}
            </div>
          ) : isAdmin && mode === "quotepipeline" ? (
            <AdminQuotePipeline />
          ) : isAdmin && mode === "staffcapacity" ? (
            <StaffCapacityPlanner />
          ) : isAdmin && mode === "remoteops" ? (
            <AdminRemoteOps />
          ) : isAdmin && mode === "whsmonitor" ? (
            <AdminWhsGovernance
              onToast={showToast}
              initialSubdomain="monitor"
            />
          ) : isAdmin && mode === "regulatorywatch" ? (
            <AdminRegulatoryWatch onToast={showToast} />
          ) : isAdmin && mode === "servicerequests" ? (
            <AdminServiceRequests />
          ) : isAdmin && mode === "ldlibrary" ? (
            <AdminLearningLibrary />
          ) : isAdmin && mode === "internalregisters" ? (
            <AdminInternalRegisters onToast={showToast} />
          ) : isAdmin && mode === "adminvideos" ? (
            <SaasDomainVideos audience="admin" />
          ) : isAdmin && mode === "speciesprofiles" ? (
            <AdminSpeciesProfiles onToast={showToast} />
          ) : mode === "ldlibrary" && !inAdminPortal ? (
            <StaffLearningLibrary />
          ) : mode === "staffvideos" && !inAdminPortal ? (
            <SaasDomainVideos audience="staff" />
          ) : mode === "species" && !inAdminPortal ? (
            <SpeciesProfiles onToast={showToast} onHome={() => setMode("staffhome")} />
          ) : mode === "capacity" && !inAdminPortal ? (
            <StaffCapacityPlanner mode="staff" />
          ) : mode === "staffforms" && !inAdminPortal ? (
            <WhsEcFormsDomain onToast={showToast} />
          ) : isAdmin && mode === "staff" && managementVisibility === "visible" ? (
            <PortalManagement
              onToast={showToast}
              onboardingContent={
                <div className="pm-onboarding-content">
                  <BlankInductionPrintButton phases={data.phases} />
                  <StaffProgress onToast={showToast} />
                  <DraftOnboarding
                    onToast={showToast}
                    currentEmail={user?.email}
                  />
                  <AdminOnboardingAssignments onToast={showToast} />
                </div>
              }
            />
          ) : inAdminPortal ? (
            <AdminHome user={user} onNavigate={setMode} />
          ) : (
            // Safe staff fallback: the retired workbook is never a portal landing
            // page. If an obsolete URL or delayed state supplies an unknown mode,
            // return the staff member to the card-based Staff Portal home instead.
            <StaffHome
              user={user}
              onNavigate={setMode}
              hasAssignedOnboarding={hasAssignedOnboarding}
            />
          )}
        </main>
      </div>

      {settingsOpen && (
        <SettingsModal
          onClose={() => setSettingsOpen(false)}
          onToast={showToast}
          displayMode={displayMode}
          onDisplayModeChange={updateDisplayMode}
        />
      )}
      <Toast text={toast} />
    </div>
  );
}

const heroBtn = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  background: "rgba(255,255,255,0.14)",
  border: "1px solid rgba(255,255,255,0.3)",
  color: "#fdfdf8",
  borderRadius: 8,
  padding: "7px 12px",
  fontSize: 12.5,
  fontWeight: 800,
  cursor: "pointer",
  fontFamily: FONT,
};

const ecHdrBtn = {
  display: "flex",
  alignItems: "center",
  gap: 7,
  fontFamily: FONT,
  fontSize: 12.5,
  fontWeight: 500,
  padding: "9px 13px",
  border: "1px solid rgba(255,255,255,0.22)",
  borderRadius: 8,
  background: "rgba(255,255,255,0.08)",
  color: "#eaf1e8",
  cursor: "pointer",
};
const ecHdrBtnGold = {
  display: "flex",
  alignItems: "center",
  gap: 7,
  fontFamily: FONT,
  fontSize: 12.5,
  fontWeight: 600,
  padding: "9px 14px",
  border: "1px solid rgba(233,201,121,0.5)",
  borderRadius: 8,
  background: "rgba(233,201,121,0.16)",
  color: "#f0dca8",
  cursor: "pointer",
};
const ecHdrBtnGhost = {
  display: "flex",
  alignItems: "center",
  gap: 7,
  fontFamily: FONT,
  fontSize: 12.5,
  fontWeight: 500,
  padding: "9px 13px",
  border: "1px solid rgba(255,255,255,0.22)",
  borderRadius: 8,
  background: "transparent",
  color: "rgba(234,241,232,0.8)",
  cursor: "pointer",
};
