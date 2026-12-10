"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "../../../lib/AuthProvider";
import StaffMyProjects from "../../../components/StaffMyProjects";

import WorkspaceNav from "../../../components/WorkspaceNav";

export default function StaffProjectsPage() {
  const { session, loading, mustChangePassword } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (!session) router.replace("/login");
    else if (mustChangePassword) router.replace("/change-password");
  }, [loading, session, mustChangePassword, router]);

  if (loading || !session || mustChangePassword) return null;
  return <><div style={{ padding: "16px clamp(12px, 3vw, 40px)" }}><WorkspaceNav audience="staff" /></div><StaffMyProjects /></>;
}
