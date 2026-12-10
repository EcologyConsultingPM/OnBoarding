"use client";

import StaffProjectOverview from "./StaffProjectOverview";

// Broad visibility is deliberately separate from mutation authority. The brief
// overview is read-only; assigned activity, time-entry and delegated QA actions
// retain their existing server-controlled workspaces.
export default function StaffMyProjects() {
  return <StaffProjectOverview />;
}
