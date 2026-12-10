"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "../../../lib/AuthProvider";
import ProjectQADashboard from "../../../components/ProjectQADashboard";
import WorkspaceNav from "../../../components/WorkspaceNav";

export default function StaffQAPage() {
  const { session, loading, mustChangePassword } = useAuth();
  const router = useRouter();
  const [projectId, setProjectId] = useState(null);
  useEffect(() => {
    if (loading) return;
    if (!session) router.replace("/login");
    else if (mustChangePassword) router.replace("/change-password");
  }, [loading, session, mustChangePassword, router]);
  useEffect(() => {
    const read = () => setProjectId(new URLSearchParams(window.location.search).get("projectId") || null);
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  if (loading || !session || mustChangePassword) return null;
  return <main style={{ maxWidth: 1600, margin: "0 auto", padding: "24px clamp(12px, 3vw, 40px)", minHeight: "100vh" }}>
    <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 16 }}><WorkspaceNav audience="staff" /></div>
    <ProjectQADashboard projectId={projectId} staffMode onBack={() => setProjectId(null)} />
  </main>;
}
