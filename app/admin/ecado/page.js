"use client";

/**
 * /admin/ecado — the hidden Ecado domain.
 *
 * Client-side gate: calls the escalations API, which already 404s any
 * caller not on the ecado_viewers allow-list. On failure this redirects
 * away silently rather than rendering an error, since the whole point is
 * that this route's existence is never confirmed to anyone not on the list.
 * (The original design's server-side cookie-based notFound() guard doesn't
 * fit this app, which authenticates client-side via Bearer tokens
 * everywhere else — the real enforcement is still server-side, in the API
 * route and the database RLS underneath it, not in this page.)
 */

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "../../../lib/AuthProvider";
import EcadoConsole from "../../../components/ecado/EcadoConsole";
import WorkspaceNav from "../../../components/WorkspaceNav";

export default function EcadoPage() {
  const { session, loading: authLoading } = useAuth();
  const router = useRouter();
  const [state, setState] = useState("checking"); // checking | ok | denied
  const [escalations, setEscalations] = useState([]);
  const [viewerEmail, setViewerEmail] = useState("");

  useEffect(() => {
    if (authLoading) return;
    if (!session?.access_token) { router.replace("/login"); return; }

    fetch("/api/ecado/escalations/close", { headers: { Authorization: `Bearer ${session.access_token}` } })
      .then((response) => {
        if (!response.ok) throw new Error("denied");
        return response.json();
      })
      .then((data) => {
        setEscalations(data.escalations || []);
        setViewerEmail(session.user?.email || "");
        setState("ok");
      })
      .catch(() => {
        setState("denied");
        router.replace("/");
      });
  }, [authLoading, session, router]);

  if (state !== "ok") return null;

  // Restrained corporate shell; fonts are existing local assets, not a new service.
  return (
    <main className="ecado-page">
      <style>{`
        @font-face { font-family: "Ecado Quicksand"; src: url("/fonts/Quicksand-Regular.ttf") format("truetype"); font-weight: 400; font-style: normal; font-display: swap; }
        @font-face { font-family: "Ecado Quicksand"; src: url("/fonts/Quicksand-SemiBold.ttf") format("truetype"); font-weight: 600; font-style: normal; font-display: swap; }
        @font-face { font-family: "Ecado Quicksand"; src: url("/fonts/Quicksand-Bold.ttf") format("truetype"); font-weight: 700; font-style: normal; font-display: swap; }
        .ecado-page { max-width: 1180px; margin: 0 auto; padding: 28px 20px 56px; font-family: "Ecado Quicksand", "Quicksand", sans-serif; font-size: 14px; color: #23382b; }
        .ecado-hero { margin-bottom: 30px; padding-bottom: 22px; border-bottom: 1px solid #e3e6d8; }
        .ecado-kicker { margin: 14px 0 0; font-size: 14px; font-weight: 600; color: #4c5d52; }
        .ecado-hero h1 { margin: 8px 0 0; font-family: "Ecado Quicksand", "Quicksand", sans-serif; font-size: 34px; font-weight: 700; color: #173920; }
        .ecado-hero .ecado-lede { margin-top: 12px; max-width: 760px; font-size: 14px; color: #4c5d52; line-height: 1.7; }
        .ecado-viewer { margin-top: 14px; font-size: 14px; color: #4c5d52; }
        @media (max-width: 620px) { .ecado-page { padding: 20px 16px 40px; } .ecado-hero h1 { font-size: 28px; } }
      `}</style>
      <header className="ecado-hero">
        <WorkspaceNav audience="admin" backLabel="Back to portal" />
        <p className="ecado-kicker">Program &amp; Project Management Office</p>
        <h1>Ecado</h1>
        <p className="ecado-lede">
          Your on-request project management briefing agent: current portfolio, deadlines, approved budgets,
          recorded spend, staff leave, training and capacity. Nothing runs until you request it.
          Ecado advises; people approve, assign and change records in the source module. No email or review is scheduled.
        </p>
        <p className="ecado-viewer">Signed in as {viewerEmail} · restricted viewer access</p>
      </header>

      <EcadoConsole initialEscalations={escalations} />
    </main>
  );
}
