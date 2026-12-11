"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronLeft, Home } from "lucide-react";
import { staffProjectParentFromLocation } from "../lib/staffProjectNavigation";

/** A single navigation pattern for every direct portal workspace. */
export default function WorkspaceNav({
  audience = "staff",
  backHref,
  backLabel = "Back",
  onBack,
  className = "",
  showBack = true,
}) {
  // "/admin" is not a route; the administrator dashboard is served from "/".
  const baseHomeHref = audience === "admin" ? "/?portal=admin" : "/?portal=staff";
  const [homeHref, setHomeHref] = useState(baseHomeHref);
  const [parentHref, setParentHref] = useState(null);

  // A brief's allowlisted parent is distinct from the resumptive root workspace.
  // A denied storage read must not erase explicit same-origin return context.
  useEffect(() => {
    const restore = () => {
      let current;
      try {
        current = new URL(window.location.href);
      } catch {
        setHomeHref(baseHomeHref);
        setParentHref(null);
        return;
      }
      setParentHref(audience === "staff" ? staffProjectParentFromLocation(current.href) : null);
      try {
        const key = audience === "admin" ? "ec-admin-portal-location" : "ec-staff-portal-location";
        const workspace = current.searchParams.get("workspace") || window.localStorage.getItem(key);
        if (!workspace) { setHomeHref(baseHomeHref); return; }
        const target = new URL(baseHomeHref, window.location.origin);
        target.searchParams.set("workspace", workspace);
        setHomeHref(`${target.pathname}${target.search}`);
      } catch {
        setHomeHref(baseHomeHref);
      }
    };
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [audience, baseHomeHref]);
  const back = onBack ? (
    <button type="button" className="workspace-nav__button" onClick={onBack}>
      <ChevronLeft size={15} /> {backLabel}
    </button>
  ) : backHref ? (
    <Link className="workspace-nav__button" href={backHref}>
      <ChevronLeft size={15} /> {backLabel}
    </Link>
  ) : (
    <Link className="workspace-nav__button" href={parentHref || homeHref}>
      <ChevronLeft size={15} /> {parentHref ? "Back to project brief" : backLabel}
    </Link>
  );
  return (
    <nav className={`workspace-nav ${className}`.trim()} aria-label="Workspace navigation">
      {showBack && (back || <span aria-hidden="true" />)}
      <Link className="workspace-nav__home" href={homeHref}>
        <Home size={14} /> Return to {audience === "admin" ? "Admin" : "Staff"} portal
      </Link>
    </nav>
  );
}
