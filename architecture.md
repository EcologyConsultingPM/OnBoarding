# Ecology Consulting platform architecture

## Existing application

Next.js App Router and React serve the existing EcologyConsultingPM/OnBoarding application. Vercel is the production host; Supabase supplies authentication, project/operational data, protected persistence and private records. The bound Manus workspace is for source editing and isolated development, not replacement production hosting. Dependency versions, existing domains, cron jobs, storage and authentication integration remain unchanged.

`app/` owns pages and protected API routes. `components/` owns existing staff/admin workspaces. `lib/` contains shared tracker, request, visibility, source-refresh and QA logic. `sql/` holds reviewed migrations; `scripts/` holds persistent regression checks. Existing plan.md retains historical architecture decisions for timesheet importing, financial reconciliation, learning, WHS, staff overview and earlier QA releases.

## QA architecture

`lib/qa/catalogue.json` and `engine.mjs` retain all Stage 00–10 definitions and controlled transitions. `server.js` and `app/api/project-qa/` enforce active membership, resource visibility, current-source assessment and exact-version personal authority. `configuration.mjs` supplies shared current-action and configuration projections. Deliverable generation and independent output acceptance remain in the existing deliverable QA modules and workspace.

`components/ProjectQADashboard.js` remains the single setup/tracker/standalone project QA interface. Simplify only its navigation and overview presentation. Keep the deliverable child mounted while inactive to retain local drafts; hide overview-only panels on non-overview views. Existing task, gate, plan, component and output drawers/actions are reused.

A small pure `lib/qa/process.mjs` projection supplies ordered stage-control outcomes and current gate presentation. It consumes saved/redacted records and the server assessment; it does not grant authority, recompute server gate readiness or persist changes. Missing assessment stays unknown. Stage-control Pass and recorded/current gate approval remain distinct. Persistent pure and actual-component tests exercise this projection and its navigation.

## Corporate design

Retain the accepted dark forest workspace, elevated green panels, Quicksand, bright neutral text and labelled green/blue/amber/red status colours. Avoid new imagery. Keep one concise Next required action at the top of Overview, followed by the Stage 00–10 pathway and supporting summary/approval panels. The four main QA views are Overview, Stages & checks, Deliverable QA and Reviews & approvals; secondary tools remain under a native keyboard-accessible More selector.

Use the existing scoped stylesheet and responsive layouts. Labels and reasons must remain legible on mobile and in embedded trackers. Preserve visible keyboard focus, accessible dialogs, Escape handling and current task IDs. Setup steps 5–7 are described separately from the technical QA stages.

## Testing and release

Reuse existing isolated engine, component, integration and synthetic Chromium checks; add focused process/navigation regressions. Do not write shared live test records. Stop managed development before building because development and production builds share .next; restart and health-check afterwards. Preserve remote source changes, push the managed checkpoint separately from the existing GitHub feature branch, and deploy that exact tested source to the existing Vercel project. Verify deployment and actual-domain access before claiming the interface is live.
