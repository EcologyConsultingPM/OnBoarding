"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "../../../lib/AuthProvider";
import StaffProjectTracker from "../../../components/StaffProjectTracker";

export default function StaffProjectTrackerPage() {
  const { session, loading, mustChangePassword } = useAuth();
  const router = useRouter();
  const [location, setLocation] = useState(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const projectId = params.get("projectId") || "";
    setLocation({
      projectId: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId) ? projectId : "",
      tab: params.get("tab") === "activities" ? "activities" : "",
    });
  }, []);
  useEffect(() => {
    if (loading) return;
    if (!session) router.replace("/login");
    else if (mustChangePassword) router.replace("/change-password");
  }, [loading, session, mustChangePassword, router]);
  if (loading || !session || mustChangePassword || !location) return null;
  return <StaffProjectTracker initialProjectId={location.projectId} initialTab={location.tab} />;
}
