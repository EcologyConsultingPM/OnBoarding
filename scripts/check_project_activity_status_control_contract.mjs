import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("..", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

const staffTracker = await read("components/StaffProjectTracker.js");
const adminTracker = await read("components/AdminProjectTracker.js");
const statusRoute = await read("app/api/my-activities/route.js");
const adminTrackerRoute = await read("app/api/admin/project-tracker/route.js");
const setup = await read("components/AdminProjectSetup.js");
const projectRoute = await read("app/api/projects/[projectId]/route.js");
const activitiesRoute = await read("app/api/projects/[projectId]/activities/route.js");
const staffCapacity = await read("components/StaffCapacityPlanner.js");
const styles = await read("app/globals.css");
const scheduleSql = await read("sql/2026-12-11-project-schedule-atomic.sql");

assert.match(staffTracker, /id: "activities", label: "Work activities"/, "Staff Project Tracker must expose a Work activities tab.");
assert.match(staffTracker, /You can update only work allocated to you/, "Staff must be told their update permission is limited to their own assignments.");
assert.match(staffTracker, /saveActivityStatus/, "Staff work activity status must have a save handler.");
assert.match(staffTracker, /\/api\/my-activities\?id=\$\{activity\.id\}/, "Staff work activity status must call the protected status API.");
assert.match(staffTracker, /Pause reason/, "Staff must provide a reason when pausing an activity.");

assert.match(statusRoute, /const adminOverride = access\.isAdmin && body\?\.administratorOverride === true/, "The status API must recognise an explicit administrator override.");
assert.match(statusRoute, /adminOverride \? "admin\.projects\.tracker" : "staff\.projects\.activities"/, "The override must require tracker-administration access.");
assert.match(statusRoute, /overrideReason\.length < 10/, "Administrator overrides must require an audit reason.");
assert.match(statusRoute, /Administrator override:/, "Administrator override reasons must be retained in the activity audit record.");
assert.match(statusRoute, /project_activity_history/, "Activity status changes must remain auditable.");
assert.match(statusRoute, /recipientId = adminOverride \? existing\.staff_user_id/, "An administrator override must notify the assigned staff member.");
assert.match(statusRoute, /refreshLinkedSchedule/, "Activity changes must refresh the linked schedule.");
assert.match(statusRoute, /Assign this activity to a staff member before recording an administrator status override/, "Unassigned activities must be protected from non-notifiable overrides.");

assert.match(adminTracker, /Administrator override/, "The administrator tracker must render a labelled override panel.");
assert.match(adminTracker, /Save status override/, "The administrator tracker must expose a save status override action.");
assert.match(adminTracker, /administratorOverride: true/, "The administrator tracker must call the explicit override contract.");
assert.match(adminTracker, /activityOverride\.reason\.trim\(\)\.length < 10/, "The administrator tracker must make the audit reason visibly mandatory.");
assert.match(adminTracker, /!row\.staffUserId/, "The administrator tracker must disable overrides for unassigned activity rows.");
assert.match(adminTrackerRoute, /progressPercent: number\(activity\.progress_percent\)/, "The admin tracker must provide the current activity completion percentage to the override editor.");
assert.match(adminTrackerRoute, /const staffUserId = activity\.staff_user_id \|\| assignees\[0\]\?\.staffUserId \|\| null/, "The admin tracker must retain a legacy primary-assignee projection while providing the shared team separately.");
assert.match(adminTrackerRoute, /assignees,\s*staffNames: assignees\.map/, "The admin tracker must expose all assigned staff for a shared work activity.");
assert.match(styles, /\.apt-activity-override/, "The administrator override panel must have dedicated visual styling.");

const overseeingIndex = setup.indexOf("Select Overseeing Senior Ecologist");
const leadIndex = setup.indexOf("Select Project Lead");
assert.ok(overseeingIndex >= 0 && leadIndex >= 0 && overseeingIndex < leadIndex, "Overseeing Senior Ecologist must appear before Project Lead in setup.");
const selectorSegment = setup.slice(overseeingIndex - 500, leadIndex + 500);
assert.match(selectorSegment, /value=\{project\.overseeing_senior_ecologist_user_id/, "The first selector must remain bound to Overseeing Senior Ecologist data.");
assert.match(selectorSegment, /value=\{project\.project_lead_user_id/, "The second selector must remain bound to Project Lead data.");

assert.doesNotMatch(setup, /Mark complete/, "Work Activities setup must not expose a duplicate direct-completion action.");
assert.match(setup, /Set delivery status and completion in the next <strong>Schedule<\/strong> step/, "Work Activities must direct administrators to Schedule for delivery progress updates.");
assert.match(setup, /Save activities & continue to Schedule/, "The Work Activities primary action must save the plan and lead directly to Schedule.");
assert.match(setup, /updateScheduleStatus/, "Schedule status changes must use the dedicated Schedule update handler.");
assert.match(setup, /updateScheduleProgress/, "Schedule completion changes must use the dedicated Schedule update handler.");
assert.match(setup, /status === "completed" \? 100/, "Completing a Schedule line must set completion to 100%.");

assert.match(projectRoute, /rpc\("ec_save_project_schedule"/, "Non-QA schedule saves must call the atomic schedule transaction.");
assert.match(scheduleSql, /schedule_item_id=saved_row.id/, "Schedule saves must locate linked Work Activities by schedule item.");
assert.match(scheduleSql, /start_date=start_day::date,due_date=end_day::date/, "Schedule saves must copy revised Schedule dates to linked Work Activities atomically.");
assert.match(scheduleSql, /date_changed:=activity.start_date IS DISTINCT FROM/, "Schedule saves must detect linked date changes.");
assert.match(scheduleSql, /dates synchronised atomically/, "Schedule-driven dates must be auditable.");
assert.match(scheduleSql, /locked=saved_row.locked/, "The Schedule lock must apply to linked staff activities.");
assert.match(scheduleSql, /INSERT INTO public.project_activity_history/, "Schedule-driven changes must remain auditable in the same transaction.");
assert.match(scheduleSql, /'linkedActivityUpdates',updates/, "Schedule saves must return the linked activity update count.");

assert.match(activitiesRoute, /function planIdentity\(row\)/, "Activity saves must define a stable plan identity for stale local drafts.");
assert.match(activitiesRoute, /existingByPlanIdentity/, "Activity saves must index existing planned activities for safe retry recovery.");
assert.match(activitiesRoute, /generatedScheduleByActivityId/, "Activity saves must index existing generated Schedule rows by activity.");
assert.match(activitiesRoute, /recoveredGeneratedScheduleId/, "Activity saves must re-adopt a Schedule row left by an interrupted prior save.");
assert.match(activitiesRoute, /project_schedule_generated_activity_unique/, "Activity save recovery must document protection against duplicate generated Schedule rows.");
assert.match(activitiesRoute, /const existingForInputId = validId\(input\.id\) \? existingById\.get\(input\.id\) : null;/, "A stale draft ID must be resolved against the current project before a duplicate row is created.");
assert.match(activitiesRoute, /const invalidScheduleSelection = inputRows\.find\(/, "A stale Schedule ID must be checked before rejecting a recoverable activity draft.");
assert.match(activitiesRoute, /If the activity itself can be recovered/, "Stale Schedule validation must permit recovery to the current generated row.");

assert.match(staffCapacity, /endpoint = mode === "staff" \? "\/api\/staff\/capacity" : "\/api\/admin\/staff-capacity"/, "Staff Capacity must use the read-only staff capacity endpoint.");
assert.match(staffCapacity, /refreshBlockedRef\.current/, "Calendar refresh must protect open and unsaved editors in both portal views.");
assert.match(staffCapacity, /setData\(\(\) => payload\)/, "Fresh source snapshots must replace stale calendar entries rather than merge them.");
assert.match(staffCapacity, /window\.addEventListener\("focus", refreshAfterReturn\)/, "Both calendar views must reload when their window receives focus.");
assert.match(staffCapacity, /document\.addEventListener\("visibilitychange", refreshAfterReturn\)/, "Both calendar views must reload when their tab becomes visible.");
assert.match(staffCapacity, /className="scp-refresh"/, "Staff Capacity must offer a visible manual refresh fallback.");
assert.match(styles, /\.scp-refresh \{/, "The Staff Capacity refresh control must have dedicated styling.");

console.log("Project activity status contract passed: staff own-status updates, audited administrator overrides, Schedule-led dates and progress, interrupted activity-save recovery, capacity refresh, staff notices and requested project-team selector order are verified.");
