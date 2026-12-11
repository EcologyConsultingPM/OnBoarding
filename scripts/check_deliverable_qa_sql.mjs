import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createQAWorkspace, applyQAAction, deliverableQALibrary } from '../lib/qa/engine.mjs';

// A fresh in-memory PostgreSQL database only. No environment, secrets or remote DB.
const db = new PGlite();
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const [OWNER, REVIEWER, APPROVER, ADMIN, OUTSIDER, INACTIVE] = [1, 2, 3, 4, 5, 6].map(id), PROJECT = id(100), HIDDEN = id(101);
const now = new Date().toISOString(), team = [OWNER, REVIEWER, APPROVER, ADMIN];
const actor = (user, admin = false) => ({ id: user, isAdmin: admin, projectMemberIds: team, activeUserIds: [...team, OUTSIDER] });
await db.exec(`
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',deleted_at timestamptz,banned_until timestamptz);
create table public.admin_emails(email text primary key);
create table public.portal_visibility_overrides(user_id uuid,resource_key text,is_visible boolean);
create table public.projects(id uuid primary key,name text,status text default 'active',project_lead_user_id uuid,overseeing_senior_ecologist_user_id uuid,deleted_at timestamptz);
create table public.project_allocations(id uuid primary key default gen_random_uuid(),project_id uuid,staff_user_id uuid,role_on_project text,active boolean default true);
create table public.project_activities(id uuid primary key default gen_random_uuid(),project_id uuid,staff_user_id uuid,is_active boolean default true,acceptance_status text);
create table public.project_activity_assignees(id uuid primary key default gen_random_uuid(),activity_id uuid,staff_user_id uuid,role text,acceptance_status text,removed_at timestamptz);
create table public.portal_events(id uuid primary key default gen_random_uuid(),recipient_id uuid references auth.users(id),event_type text,severity text,title text,body text,href text,source_table text,source_id uuid,created_at timestamptz default now(),read_at timestamptz,dismissed_at timestamptz);
`);
for (const [index, user] of [...team, OUTSIDER, INACTIVE].entries()) await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [user, `test${index}@ecologyconsulting.au`, JSON.stringify(user === INACTIVE ? { staff_directory_active: false } : {})]);
await db.query('insert into admin_emails(email) values($1)', ['test3@ecologyconsulting.au']);
await db.query('insert into projects(id,name,project_lead_user_id,overseeing_senior_ecologist_user_id) values($1,$2,$3,$4),($5,$6,$7,$8)', [PROJECT, 'Synthetic QA project', OWNER, REVIEWER, HIDDEN, 'Unrelated project', OUTSIDER, OUTSIDER]);
for (const user of team) await db.query('insert into project_allocations(project_id,staff_user_id,role_on_project) values($1,$2,$3)', [PROJECT, user, 'Synthetic project team']);
const migration = await readFile(new URL('../sql/2026-12-10-project-qa.sql', import.meta.url), 'utf8');
await db.exec(migration);
await db.exec(migration); // Idempotent additive installation, no data rewrite.
await db.exec(`select set_config('request.jwt.claim.role','service_role',false);`);
const commit = async (result, expected, user, admin = false, project = PROJECT, overrides = {}) => db.query('select public.project_qa_commit($1::uuid,$2::integer,$3::uuid,$4::boolean,$5::jsonb,$6::jsonb,$7::jsonb) as result limit 1', [project, expected, user, admin, JSON.stringify(overrides.workspace || result.newState), JSON.stringify(overrides.audit || result.audit), JSON.stringify(overrides.notifications || result.notifications)]);
const counts = async () => (await db.query('select (select count(*) from project_qa_workspaces) as states,(select count(*) from project_qa_audit) as audits,(select count(*) from project_qa_notifications) as outbox,(select count(*) from portal_events) as events limit 1')).rows[0];
const deny = async (fn, pattern) => assert.rejects(fn, pattern);

await db.exec(`create table public.project_deliverables(id uuid primary key,project_id uuid,deliverable_type text,title text,due_date date,is_active boolean default true);`);
const extension = await readFile(new URL('../sql/2026-12-10-deliverable-qa.sql',import.meta.url),'utf8');
await db.exec(extension); await db.exec(extension);
const OUTPUT='00000000-0000-0000-0000-000000000201', service=deliverableQALibrary.services.find(s=>s.id==='FFA');
await db.query('insert into project_deliverables(id,project_id,deliverable_type,title,due_date) values($1,$2,$3,$4,$5)',[OUTPUT,PROJECT,service.id,'Synthetic output','2026-12-20']);
let state=createQAWorkspace(PROJECT);
let result=applyQAAction(state,{type:'set_governance',projectManagerId:OWNER,seniorEcologistId:REVIEWER,delegatingAuthorityIds:[ADMIN]},actor(ADMIN,true),now);
await commit(result,0,ADMIN,true);state=result.newState;
const modelActor=(id,admin=false)=>({...actor(id,admin),deliverables:[{id:OUTPUT,deliverable_type:service.id,title:'Synthetic output',due_date:'2026-12-20'}]});
const triggers=Object.fromEntries(deliverableQALibrary.triggers.map(t=>[t.id,{decision:'not_triggered',reason:'Synthetic scope assessment'}]));
result=applyQAAction(state,{type:'generate_deliverable_qa',mappings:[{id:OUTPUT,type:service.id}],triggerDecisions:triggers},modelActor(OWNER),now);
await commit(result,state.version,OWNER);state=result.newState;
assert.equal(state.deliverableQA.status,'draft');
result=applyQAAction(state,{type:'submit_deliverable_qa',qaPlanVersion:state.deliverableQA.version,declaration:'Scope reviewed'},modelActor(OWNER),now);
await db.query('update project_deliverables set title=$1 where id=$2',['Changed title',OUTPUT]);
await deny(()=>commit(result,state.version,OWNER),/QA_DELIVERABLES_CHANGED/);
await db.query('update project_deliverables set title=$1 where id=$2',['Synthetic output',OUTPUT]);
const prior=await counts();
const notification={recipientId:REVIEWER,eventType:'qa_test',title:'Injected notification failure',href:`/staff/qa?projectId=${PROJECT}`,dedupKey:`${PROJECT}:${result.newState.version}:${REVIEWER}:qa_test`};
await db.exec(`create function public.test_dqa_failure() returns trigger language plpgsql as $$begin if new.title='Injected notification failure' then raise exception 'TEST_DQA_FAILURE';end if;return new;end;$$;create trigger test_dqa_failure before insert on public.portal_events for each row execute function public.test_dqa_failure();`);
await deny(()=>commit(result,state.version,OWNER,false,PROJECT,{notifications:[notification]}),/TEST_DQA_FAILURE/);assert.deepEqual(await counts(),prior);
await commit(result,state.version,OWNER);state=result.newState;
const fake=structuredClone(state);fake.version+=1;fake.deliverableQA.status='authorised';fake.deliverableQA.authorisation={version:fake.deliverableQA.version,actorId:REVIEWER,delegation:{id:'missing'}};
const forged={newState:fake,audit:{projectId:PROJECT,actorId:REVIEWER,action:'authorise_deliverable_qa',entityId:'deliverableQA',version:fake.version,before:state,after:fake},notifications:[]};
await deny(()=>commit(forged,state.version,REVIEWER),/QA_FORBIDDEN/);

result=applyQAAction(state,{type:'grant_delegation',delegateId:REVIEWER,scopes:['qa-plan'],effectiveFrom:'2026-12-01T00:00:00Z',expiresAt:'2027-01-01T00:00:00Z',competenceEvidence:'Synthetic expert',reason:'Named technical plan oversight'},modelActor(ADMIN),now);
await commit(result,state.version,ADMIN);state=result.newState;
let d=Object.values(state.delegations).find(d=>d.delegateId===REVIEWER);
result=applyQAAction(state,{type:'accept_delegation',delegationId:d.id,declaration:'Personally accepted'},modelActor(REVIEWER),now);await commit(result,state.version,REVIEWER);state=result.newState;
result=applyQAAction(state,{type:'authorise_deliverable_qa',qaPlanVersion:state.deliverableQA.version,decision:'authorised',findings:'Checked current scope and all triggers',declaration:'Personally authorised'},modelActor(REVIEWER),now);
await db.query('update auth.users set raw_user_meta_data=$1 where id=$2',[JSON.stringify({staff_directory_active:false}),REVIEWER]);
await deny(()=>commit(result,state.version,REVIEWER),/QA_INACTIVE_ACTOR/);
await db.query('update auth.users set raw_user_meta_data=$1 where id=$2',[JSON.stringify({staff_directory_active:true}),REVIEWER]);
await commit(result,state.version,REVIEWER);state=result.newState;
await db.exec(`create table public.project_qa_overdue_delivery(project_id uuid,recipient_id uuid,reminder_date date,event_id uuid,primary key(project_id,recipient_id,reminder_date));`);
const synthetic=structuredClone(state);synthetic.gates.G0.status='approved';synthetic.gates.G0.approval={version:synthetic.gates.G0.version};
synthetic.deliverableQA.outputs[OUTPUT].ownerId=OWNER;synthetic.deliverableQA.outputs[OUTPUT].dueDate='2026-12-01';synthetic.deliverableQA.outputs[OUTPUT].status='assigned';
await db.query('update project_qa_workspaces set workspace=$1 where project_id=$2',[JSON.stringify(synthetic),PROJECT]);
assert.ok((await db.query('select public.project_qa_require_gate($1,$2) as result limit 1',[PROJECT,'G0'])).rows[0].result);
await deny(()=>db.query('select public.project_qa_require_gate($1,$2) as result limit 1',[PROJECT,'GF']),/QA_GATE_BLOCKED/);
const sent=(await db.query('select public.project_qa_notify_overdue() as sent limit 1')).rows[0].sent;assert.ok(sent>=2,'Output-only deadline notifies current owner and project oversight');
assert.equal((await db.query('select public.project_qa_notify_overdue() as sent limit 1')).rows[0].sent,0,'Same-day reminders deduplicate');
await db.query('update project_deliverables set title=$1 where id=$2',['Material saved source change',OUTPUT]);
await deny(()=>db.query('select public.project_qa_require_gate($1,$2) as result limit 1',[PROJECT,'G0']),/QA_GATE_BLOCKED/);

// Restore a complete synthetic current snapshot to probe lifecycle authority.
await db.query('update project_deliverables set title=$1 where id=$2',['Synthetic output',OUTPUT]);
const approved=structuredClone(synthetic);
for(const [bucket,prefix] of [['components','qa-component'],['outputs','qa-output']]) for(const item of Object.values(approved.deliverableQA[bucket])) {
  item.ownerId=OWNER;item.reviewerId=REVIEWER;item.approverId=APPROVER;item.status='approved';
  const d={id:`fixture:${item.id}`,projectId:PROJECT,delegateId:APPROVER,scopes:[`${prefix}:${item.id}`],effectiveFrom:'2026-12-01T00:00:00Z',expiresAt:'2027-01-01T00:00:00Z',acceptedAt:now};
  approved.delegations[d.id]=d;item.approval={version:item.version,actorId:APPROVER,delegation:{id:d.id}};
}
approved.gates.GF.status='approved';approved.gates.GF.approval={version:approved.gates.GF.version};
const saveFixture=async w=>db.query('update project_qa_workspaces set workspace=$1 where project_id=$2',[JSON.stringify(w),PROJECT]);
const guard=()=>db.query('select public.project_qa_require_gate($1,$2) as result limit 1',[PROJECT,'GF']);
await saveFixture(approved);assert.ok((await guard()).rows[0].result);
const first=Object.values(approved.deliverableQA.components)[0], delegationId=first.approval.delegation.id;
for(const patch of [{revokedAt:now},{expiresAt:now},{scopes:['qa-output:wrong']},{delegateId:REVIEWER},{acceptedAt:null}]) {
  const changed=structuredClone(approved);Object.assign(changed.delegations[delegationId],patch);await saveFixture(changed);await deny(guard,/QA_GATE_BLOCKED/);
}
await saveFixture(approved);
await db.query('update auth.users set raw_user_meta_data=$1 where id=$2',[JSON.stringify({staff_directory_active:false}),APPROVER]);await deny(guard,/QA_GATE_BLOCKED/);
await db.query('update auth.users set raw_user_meta_data=$1 where id=$2',[JSON.stringify({staff_directory_active:true}),APPROVER]);
// A transaction can start with authority current and check after it expires.
// PGlite provides one connection: this tests wall-clock versus transaction time,
// not a two-session blocking lock race.
const delayed=structuredClone(approved), planId=delayed.deliverableQA.authorisation.delegation.id;
await db.exec('begin');
const expiry=(await db.query("select now()+interval '100 milliseconds' as expiry limit 1")).rows[0].expiry;
delayed.delegations[planId].expiresAt=new Date(expiry).toISOString();await saveFixture(delayed);
await new Promise(resolve=>setTimeout(resolve,180));await deny(guard,/QA_GATE_BLOCKED/);await db.exec('rollback');
// Component submission must recheck plan authority, even when actor is current.
const submitTarget=Object.values(approved.deliverableQA.components)[0];
const submitting=structuredClone(approved);submitting.version+=1;
submitting.deliverableQA.components[submitTarget.id].status='submitted';
submitting.deliverableQA.components[submitTarget.id].submission={version:submitTarget.version,actorId:OWNER};
submitting.delegations[planId].expiresAt='2020-01-01T00:00:00Z';
const dependent={newState:submitting,audit:{projectId:PROJECT,actorId:OWNER,action:'submit_qa_component',entityId:submitTarget.id,version:submitting.version,before:approved,after:submitting},notifications:[]};
await saveFixture(approved);await deny(()=>commit(dependent,approved.version,OWNER),/QA_FORBIDDEN/);
// Static lock-order contract accompanies current-inactive runtime denials.
assert.ok(extension.includes('perform public.project_qa_lock_signatories'));
assert.ok(extension.includes('t := clock_timestamp(); -- Receipt time sampled after all blocking prerequisite locks.'));
assert.ok(!extension.includes('t timestamptz := clock_timestamp()'));
assert.ok(extension.includes('QA-plan authority expired before persistence'));
console.log('Audit SQL invariants passed: current scope/expiry/revocation, inactive signatories, dependent plan authority and expiry after transaction start. Two-session lock races remain staging acceptance.');
await db.close();console.log('Deliverable QA SQL passed: idempotent additive migration; pinned current deliverables; stale source denial; forged Senior Ecologist authority denial; atomic state/audit/notification rollback.');
