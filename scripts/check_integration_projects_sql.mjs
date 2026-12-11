import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const db=new PGlite();
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const P=id(1), U=id(2), V=id(3), O=id(4);
const primaries=[[id(5),'Aaron.Dooley@ecologyconsulting.au'],[id(6),'tony.webster@ecologyconsulting.au']];
const q=(sql,args=[])=>db.query(sql,args);
try {
 await db.exec(`
 create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth;
 create table auth.users(id uuid primary key,email text,deleted_at timestamptz,banned_until timestamptz,raw_user_meta_data jsonb default '{}');
 create table admin_emails(email text primary key);
 create table portal_visibility_overrides(user_id uuid,resource_key text,is_visible boolean);
 create table projects(id uuid primary key,name text,status text,deleted_at timestamptz,activities_approval_status text);
 create table project_allocations(id uuid primary key default gen_random_uuid(),project_id uuid,staff_user_id uuid,active boolean default true);
 create table project_deliverables(id uuid primary key,project_id uuid);
 create table project_schedule_items(id uuid primary key default gen_random_uuid(),project_id uuid,sort_order integer,title text,detail text,start_date text,end_date text,milestone boolean,progress_percent numeric,status text,locked boolean default false,is_active boolean default true,updated_at timestamptz,generated_from_activity_id uuid);
 create unique index generated_activity_unique on project_schedule_items(generated_from_activity_id) where generated_from_activity_id is not null and is_active=true;
 create table project_activities(id uuid primary key default gen_random_uuid(),project_id uuid,staff_user_id uuid,task_category text,title text,detail text,budget_hours numeric,budget_hours_tbc boolean,due_date date,start_date date,milestone boolean,status text,pause_reason text,sort_order integer,updated_at timestamptz,created_at timestamptz default now(),schedule_item_id uuid references project_schedule_items(id),acceptance_status text,response_note text,assigned_at timestamptz,accepted_at timestamptz,declined_at timestamptz,actioned_at timestamptz,started_at timestamptz,completed_at timestamptz,assigned_by uuid,notified_at timestamptz,progress_percent numeric,locked boolean,is_active boolean default true,deliverable_id uuid,created_by uuid);
 create table project_activity_assignees(id uuid primary key default gen_random_uuid(),activity_id uuid references project_activities(id),staff_user_id uuid,allocated_hours numeric,allocated_hours_tbc boolean,role text,acceptance_status text,response_note text,assigned_at timestamptz,accepted_at timestamptz,declined_at timestamptz,actioned_at timestamptz,assigned_by uuid,notified_at timestamptz,removed_at timestamptz,created_at timestamptz default now(),updated_at timestamptz,unique(activity_id,staff_user_id));
 create table project_activity_history(id uuid primary key default gen_random_uuid(),activity_id uuid,project_id uuid,staff_user_id uuid,previous_status text,new_status text,note text,changed_by uuid,changed_at timestamptz);
 create table portal_events(id uuid primary key default gen_random_uuid(),recipient_id uuid,event_type text,severity text,title text,body text,href text,source_table text,source_id uuid,created_at timestamptz default now(),read_at timestamptz,dismissed_at timestamptz);
 `);
 for(const [u,email] of [[U,'admin@example.invalid'],[V,'staff@example.invalid'],[O,'outside@example.invalid']]) await q('insert into auth.users(id,email) values($1,$2)',[u,email]);
 for(const [u,email] of primaries) {
  await q('insert into auth.users(id,email) values($1,$2)',[u,email]);
  for(const resource of ['admin','admin.projects']) await q('insert into portal_visibility_overrides values($1,$2,false)',[u,resource]);
 }
 await q('insert into admin_emails(email) values($1)',['admin@example.invalid']);
 await q("insert into projects values($1,'Synthetic project','planning',null,'draft')",[P]);
 for(const user of [U,V]) await q('insert into project_allocations(project_id,staff_user_id) values($1,$2)',[P,user]);
 for(const file of ['2026-12-11-project-integration-atomic.sql','2026-12-11-project-schedule-atomic.sql']) {
  const sql=await readFile(new URL(`../sql/${file}`,import.meta.url),'utf8');await db.exec(sql);await db.exec(sql);
 }
 const tables=['project_activities','project_schedule_items','project_activity_assignees','project_activity_history','portal_events','project_activity_assignment_deliveries'];
 const snapshot=async()=>JSON.stringify(await Promise.all(tables.map(async t=>(await q(`select * from ${t} order by 1 limit 500`)).rows)));
 const row={project_id:P,staff_user_id:U,task_category:'Reporting',title:'Report activity',detail:'Synthetic',budget_hours:4,budget_hours_tbc:false,start_date:'2026-12-11',due_date:'2026-12-12',milestone:false,status:'not_commenced',sort_order:1,progress_percent:0,locked:false,is_active:true,acceptance_status:'awaiting_response',assigned_by:U,assigned_at:'2026-12-11T00:00:00.000Z'};
 const team=[{staffUserId:U,allocatedHours:2,role:'contributor'},{staffUserId:V,allocatedHours:2,role:'contributor'}];
 const save=(actor=U,prior=null,stamp=null,changes={})=>q('select ec_save_project_activity_with_schedule($1,$2,$3,$4,$5::jsonb,$6::jsonb,true,1) as result limit 1',[P,actor,prior,stamp,JSON.stringify({...row,...changes}),JSON.stringify(team)]);
 const isAdmin=async actor=>(await q('select ec_project_integration_is_admin($1) allowed limit 1',[actor])).rows[0].allowed;
 const assertDenied=async(actor,label)=>{
  assert.equal(await isAdmin(actor),false,label);
  const before=await snapshot();
  await assert.rejects(save(actor),/PRJ_FORBIDDEN/,label);
  await assert.rejects(q('select ec_reconcile_project_assignment_delivery($1,$2) result limit 1',[P,actor]),/PRJ_FORBIDDEN/,label);
  await assert.rejects(q('select ec_save_project_schedule($1,$2,\'[]\'::jsonb) result limit 1',[P,actor]),/QA_FORBIDDEN/,label);
  assert.equal(await snapshot(),before,`${label}: all three denied RPCs must leave sources/history/delivery untouched`);
 };
 // CV-07: both protected primaries are absent from the register, including a
 // case-varied Auth email, and retain their existing visibility exception.
 for(const [actor,email] of primaries) {
  assert.equal((await q('select email from admin_emails where lower(email)=lower($1) limit 1',[email])).rows.length,0);
  assert.equal(await isAdmin(actor),true,`${email}: missing register must not block primary fallback`);
  await db.exec('begin');
  try {
   const receipt=(await save(actor)).rows[0].result;
   assert.equal(receipt.activity.created_by,actor);assert.equal(receipt.assignmentSyncDone,true);
   await q("update projects set status='active',activities_approval_status='approved' where id=$1",[P]);
   assert.equal((await q('select ec_reconcile_project_assignment_delivery($1,$2) result limit 1',[P,actor])).rows[0].result.notified,2);
   assert.equal((await q('select ec_reconcile_project_assignment_delivery($1,$2) result limit 1',[P,actor])).rows[0].result.notified,0);
   const schedule=[{id:receipt.activity.schedule_item_id,title:'Primary retimed',startDate:'2026-12-20',endDate:'2026-12-21',status:'active',progressPercent:40,locked:true}];
   assert.equal((await q('select ec_save_project_schedule($1,$2,$3::jsonb) result limit 1',[P,actor,JSON.stringify(schedule)])).rows[0].result.linkedActivityUpdates,1);
   assert.equal((await q('select changed_by from project_activity_history limit 1')).rows[0].changed_by,actor);
  } finally {await db.exec('rollback');}
 }
 assert.equal(await isAdmin(U),true,'Registered visible ordinary admin remains authorised');
 for(const actor of [O,V,id(99),null]) await assertDenied(actor,'Unregistered ordinary, missing or null actor');
 await q('delete from admin_emails where email=$1',['admin@example.invalid']);
 await assertDenied(U,'Ordinary admin without register row');
 await q('insert into admin_emails values($1)',['admin@example.invalid']);
 for(const resource of ['admin','admin.projects']) {
  await q('insert into portal_visibility_overrides values($1,$2,false)',[U,resource]);
  await assertDenied(U,`Ordinary admin hidden at ${resource}`);
  await q('delete from portal_visibility_overrides where user_id=$1',[U]);
 }
 await q("insert into portal_visibility_overrides values($1,'staff.projects',false)",[U]);
 assert.equal(await isAdmin(U),true,'Unrelated staff visibility does not deny Project Operations');
 await q('delete from portal_visibility_overrides where user_id=$1',[U]);
 for(const actor of [U,...primaries.map(([actor])=>actor)]) {
  for(const [column,value] of [['deleted_at','2099-01-01'],['banned_until','2099-01-01'],['raw_user_meta_data','{"staff_directory_active":false}']]) {
   await q(`update auth.users set ${column}=$2 where id=$1`,[actor,value]);
   await assertDenied(actor,`${column} guard for ordinary/primary actor`);
   await q(`update auth.users set ${column}=${column==='raw_user_meta_data'?"'{}'::jsonb":'null'} where id=$1`,[actor]);
  }
  await q("update auth.users set banned_until='2000-01-01' where id=$1",[actor]);
  assert.equal(await isAdmin(actor),true,'Expired ban remains allowed');
  await q('update auth.users set banned_until=null where id=$1',[actor]);
 }
 console.log('PASS CV-07 SQL: absent-register Aaron/Tony save, reconcile and schedule; ordinary register/resource denial and active-account/directory guards remain enforced for all three RPCs.');
 const trigger=async(table,timing,name,condition='true')=>db.exec(`create or replace function test_project_failure() returns trigger language plpgsql as $$begin if ${condition} then raise exception '${name}'; end if; return new; end;$$; create trigger injected_failure ${timing} on ${table} for each row execute function test_project_failure();`);
 for(const [table,timing,name,condition] of [['project_activities','before insert','TEST_ACTIVITY_INSERT','true'],['project_schedule_items','before insert','TEST_PROVENANCE','new.generated_from_activity_id is not null'],['project_activities','before update','TEST_LINK','new.schedule_item_id is not null'],['project_activity_assignees','before insert','TEST_ASSIGNEE','true']]) {
  await trigger(table,timing,name,condition);const before=await snapshot();
  await assert.rejects(save(),new RegExp(name));assert.equal(await snapshot(),before,`${name} must roll back all generated records`);
  await db.exec(`drop trigger injected_failure on ${table}`);
 }
 const before=await snapshot();await assert.rejects(save(O),/PRJ_FORBIDDEN/);assert.equal(await snapshot(),before);
 const receipt=(await save()).rows[0].result;const A=receipt.activity.id,S=receipt.activity.schedule_item_id;
 assert.equal(receipt.assignmentSyncDone,true);assert.ok(A&&S);assert.equal((await q('select generated_from_activity_id from project_schedule_items where id=$1 limit 1',[S])).rows[0].generated_from_activity_id,A);
 assert.equal((await q('select count(*)::integer n from project_activity_assignees limit 1')).rows[0].n,2);
 const after=await snapshot();await assert.rejects(save(U,A,'2000-01-01T00:00:00.000Z'),/PRJ_STALE_VERSION/);assert.equal(await snapshot(),after);
 console.log('PASS PRJ-INT-01/03 SQL: active administrator, locked exact timestamp, insert/provenance/link/assignee failures roll back without orphan schedule or duplicate source.');
 await q("update projects set status='active',activities_approval_status='approved' where id=$1",[P]);
 const deliver=actor=>q('select ec_reconcile_project_assignment_delivery($1,$2) result limit 1',[P,actor||U]);
 await trigger('portal_events','before insert','TEST_EVENT');const beforeEvent=await snapshot();await assert.rejects(deliver(),/TEST_EVENT/);assert.equal(await snapshot(),beforeEvent);await db.exec('drop trigger injected_failure on portal_events');
 await trigger('project_activity_assignees','before update','TEST_MARK');const beforeMark=await snapshot();await assert.rejects(deliver(),/TEST_MARK/);assert.equal(await snapshot(),beforeMark);await db.exec('drop trigger injected_failure on project_activity_assignees');
 assert.equal((await deliver()).rows[0].result.notified,2);assert.equal((await deliver()).rows[0].result.notified,0);
 assert.equal((await q('select count(*)::integer n from portal_events limit 1')).rows[0].n,2);
 // A lost/failed legacy mark adopts the same unique receipt without another event.
 await q('update project_activity_assignees set notified_at=null where activity_id=$1',[A]);assert.equal((await deliver()).rows[0].result.notified,0);
 assert.equal((await q('select count(*)::integer n from project_activity_assignment_deliveries limit 1')).rows[0].n,2);
 await assert.rejects(q('insert into project_activity_assignment_deliveries select * from project_activity_assignment_deliveries limit 1'),/duplicate key/);
 // Adopt a pre-migration confirmed event when the new receipt does not exist.
 await q('delete from project_activity_assignment_deliveries where recipient_id=$1',[V]);await q('update project_activity_assignees set notified_at=null where activity_id=$1 and staff_user_id=$2',[A,V]);
 assert.equal((await deliver()).rows[0].result.notified,0);assert.equal((await q('select count(*)::integer n from portal_events limit 1')).rows[0].n,2);
 await assert.rejects(deliver(O),/PRJ_FORBIDDEN/);
 console.log('PASS PRJ-INT-06 SQL: event/mark failure rollback; repeat delivery and prior-event adoption create exactly one event per recipient/assignment identity.');
 const schedule=[{id:S,title:'Retimed',startDate:'2026-12-20',endDate:'2026-12-21',status:'active',progressPercent:40,locked:true}];
 const saveSchedule=()=>q('select ec_save_project_schedule($1,$2,$3::jsonb) result limit 1',[P,U,JSON.stringify(schedule)]);
 for(const [table,timing,name] of [['project_activities','before update','TEST_LINKED_UPDATE'],['project_activity_history','before insert','TEST_HISTORY']]) {
  await trigger(table,timing,name);const before=await snapshot();await assert.rejects(saveSchedule(),new RegExp(name));assert.equal(await snapshot(),before);await db.exec(`drop trigger injected_failure on ${table}`);
 }
 const saved=(await saveSchedule()).rows[0].result;assert.equal(saved.linkedActivityUpdates,1);assert.equal(saved.schedule[0].start_date,'2026-12-20');
 const dates=(await q('select start_date::text,due_date::text,locked from project_activities where id=$1 limit 1',[A])).rows[0];assert.deepEqual(dates,{start_date:'2026-12-20',due_date:'2026-12-21',locked:true});
 assert.equal((await q('select count(*)::integer n from project_activity_history limit 1')).rows[0].n,1);
 const beforeRetire=await snapshot();await assert.rejects(q('select ec_save_project_schedule($1,$2,\'[]\'::jsonb) result limit 1',[P,U]),/QA_SCHEDULE_LINKED/);assert.equal(await snapshot(),beforeRetire);
 await db.exec('create table project_qa_workspaces(project_id uuid primary key,version integer)');await q('insert into project_qa_workspaces values($1,1)',[P]);const beforeQa=await snapshot();await assert.rejects(saveSchedule(),/QA_WORKSPACE_PRESENT/);assert.equal(await snapshot(),beforeQa);
 console.log('PASS PRJ-INT-07 SQL: exact text-schedule/date-activity types, linked update/history rollback, linked retirement denial and concurrent QA-workspace fallback denial.');
 await db.exec('set role authenticated');
 await assert.rejects(q('select ec_reconcile_project_assignment_delivery($1,$2) limit 1',[P,U]),/permission denied/);
 await assert.rejects(q('select ec_save_project_schedule($1,$2,\'[]\'::jsonb) limit 1',[P,U]),/permission denied/);
 await assert.rejects(q('select ec_save_project_activity_with_schedule($1,$2,null,null,$3::jsonb,$4::jsonb,true,1) limit 1',[P,U,JSON.stringify(row),JSON.stringify(team)]),/permission denied/);
 await assert.rejects(q('select delivery_key from project_activity_assignment_deliveries limit 1'),/permission denied/);
 await db.exec('reset role;set role service_role');assert.equal((await q('select delivery_key from project_activity_assignment_deliveries limit 1')).rows.length,1);
 console.log('PASS service-only RPC grants, private receipt table and idempotent offline installation. SQL remains unapplied.');
} finally {await db.close();}
