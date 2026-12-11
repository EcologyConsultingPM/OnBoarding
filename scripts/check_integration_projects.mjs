import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
function load(path, exports, dependencies = {}) {
  const source = fs.readFileSync(`${root}/${path}`, 'utf8');
  const code = source.replace(/^import[\s\S]*?;\s*$/gm, '').replace(/\bexport\s+(?=(?:async\s+)?function|const|let|class)/g, '');
  return vm.runInNewContext(`${code}\n;({${exports.join(',')}})`, { Response, Request, URL, console, Date, Map, Set, ...dependencies }, { filename: path });
}
const clone = value => structuredClone(value);
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const P=uuid(1), U=uuid(2), V=uuid(3), A=uuid(4), S=uuid(5), T=uuid(7);
class DB {
  constructor(tables={}, failure=()=>null) { this.tables=clone(tables); this.failure=failure; this.seq=100; this.calls=[]; this.auth={admin:{listUsers:async()=>({data:{users:[{id:U,email:'maker@example.invalid'},{id:V,email:'reviewer@example.invalid'}]}})}}; }
  from(table) { return new Query(this,table); }
  async rpc(name,args) { this.calls.push({rpc:name,args}); return this.rpcResult?.(name,args) || {data:null,error:{code:'PGRST202',message:'Offline RPC not installed'}}; }
}
class Query {
  constructor(db,table) { this.db=db; this.table=table; this.op='read'; this.filters=[]; this.columns='*'; this.singleMode=false; this.options={}; }
  select(columns='*',options={}) { this.columns=columns; this.options=options; return this; }
  eq(k,v) {this.filters.push(r=>r[k]===v);return this;}
  neq(k,v) {this.filters.push(r=>r[k]!==v);return this;}
  in(k,v) {this.filters.push(r=>v.includes(r[k]));return this;}
  is(k,v) {this.filters.push(r=>v===null?r[k]==null:r[k]===v);return this;}
  order(k,o={}) {this.orderBy=[k,o.ascending!==false];return this;}
  limit(n) {this.limitBy=n;return this;}
  range(a,b) {this.rangeBy=[a,b];return this;}
  single() {this.singleMode=true;return this;}
  maybeSingle() {this.singleMode=true;return this;}
  insert(payload) {this.op='insert';this.payload=clone(payload);return this;}
  update(payload) {this.op='update';this.payload=clone(payload);return this;}
  upsert(payload) {this.op='upsert';this.payload=clone(payload);return this;}
  delete() {this.op='delete';return this;}
  then(resolve,reject) {return Promise.resolve().then(()=>this.execute()).then(resolve,reject);}
  execute() {
    this.db.calls.push({table:this.table,op:this.op,columns:this.columns,payload:this.payload});
    const failure=this.db.failure(this);
    if(failure) return {data:null,error:failure,count:null};
    const table=this.db.tables[this.table] ||= [];
    let rows=table.filter(r=>this.filters.every(f=>f(r)));
    if(this.op==='insert') { rows=(Array.isArray(this.payload)?this.payload:[this.payload]).map(r=>({id:uuid(this.db.seq++),...r}));table.push(...rows); }
    if(this.op==='upsert') {rows=[this.payload];table.push(...rows);}
    if(this.op==='update') for(const row of rows) Object.assign(row,this.payload);
    if(this.op==='delete') this.db.tables[this.table]=table.filter(r=>!rows.includes(r));
    const count=rows.length;
    if(this.orderBy) {const [k,asc]=this.orderBy;rows.sort((a,b)=>asc?String(a[k]).localeCompare(String(b[k])):String(b[k]).localeCompare(String(a[k])));}
    if(this.rangeBy) rows=rows.slice(this.rangeBy[0],this.rangeBy[1]+1);
    if(this.limitBy!=null) rows=rows.slice(0,this.limitBy);
    rows=rows.map(row=>this.columns==='*'?clone(row):Object.fromEntries(this.columns.split(',').map(k=>k.trim()).filter(k=>Object.hasOwn(row,k)).map(k=>[k,clone(row[k])])));
    return {data:this.options.head?null:this.singleMode?rows[0]??null:rows,error:null,count};
  }
}
const hours=load('lib/workActivityHours.js',['resolveHoursInput','resolveAssigneeInput','hoursPayload','allocationBudgetError','selectWithHoursFlags']);
const categories=load('lib/projectWorkCategories.js',['STANDARD_WORK_CATEGORIES']);
const periods=load('lib/projectBudgetPeriods.js',['validBudgetDate','budgetEntryPeriodError']);
const basis=load('lib/projectSetupBudgetBasis.js',['monthlyBudgetBaselineForSources','monthlyBudgetInputError','projectOperationsBudgetSync'],load('lib/projectBudgetPeriods.js',['serviceMonthForSource']));
const wbs=load('lib/ecologicalWbs.js',['activityDetail','activityHours','wbsForDeliverable'],categories);
const activityPath='app/api/projects/[projectId]/activities/route.js';
const projectPath='app/api/projects/[projectId]/route.js';
const outputPath='app/api/projects/[projectId]/deliverables/route.js';
const generatorPath='app/api/projects/[projectId]/tracker/auto-generate/route.js';
const approvalPath='app/api/projects/[projectId]/activities/approval/route.js';
function dependencies(db,isAdmin=true) {return {requireSession:async()=>({admin:db,user:{id:U},isAdmin}),serverError:e=>Response.json({error:e.message},{status:500}),listDirectoryUsers:async()=>[{id:U},{id:V}],guardQAGate:async()=>null,guardQAArchive:async()=>null,saveQASchedule:async()=>null,...hours,...categories,...basis,...periods};}
const req=(body,method='PUT',url=`https://example.invalid/api/projects/${P}`)=>new Request(url,{method,headers:{'Content-Type':'application/json'},body:method==='GET'?undefined:JSON.stringify(body)});
const ctx={params:{projectId:P}};
const base=()=>({projects:[{id:P,name:'Synthetic project',created_by:U,status:'planning',activities_approval_status:'draft',deleted_at:null,budget_hours:20,budget_dollars:2000,default_hourly_rate:100}],project_allocations:[{id:uuid(8),project_id:P,staff_user_id:U,active:true,hourly_rate:100,allocated_hours:20}],project_deliverables:[],project_activities:[],project_activity_assignees:[],project_schedule_items:[],project_budget_sources:[],project_budget_allocations:[],portal_events:[]});
const input={id:A,title:'Original activity',taskCategory:'Reporting',budgetHours:4,startDate:'2026-12-11',dueDate:'2026-12-12',scheduleItemId:S,assignees:[{staffUserId:U,allocatedHours:4}]};
const activity={id:A,project_id:P,staff_user_id:U,task_category:'Reporting',title:'Concurrent edit',detail:null,budget_hours:4,budget_hours_tbc:false,start_date:'2026-12-11',due_date:'2026-12-12',schedule_item_id:S,sort_order:1,status:'not_commenced',progress_percent:0,is_active:true,updated_at:'2026-12-11T03:01:00.000Z'};
const schedule={id:S,project_id:P,title:'Concurrent edit',start_date:'2026-12-11',end_date:'2026-12-12',sort_order:1,status:'not_commenced',progress_percent:0,is_active:true,generated_from_activity_id:A,locked:false};
const assignment={id:uuid(9),activity_id:A,staff_user_id:U,allocated_hours:4,role:'contributor',acceptance_status:'accepted',notified_at:'2026-12-11T03:00:00.000Z'};
const prepared=()=>{const tables=base();tables.project_activities=[activity];tables.project_schedule_items=[schedule];tables.project_activity_assignees=[assignment];return tables;};
const writes=db=>db.calls.filter(c=>c.op&&c.op!=='read');
// Actual bulk handler: missing, invalid and stale versions never mutate a row.
for(const loadedUpdatedAt of [undefined,'bad','2026-12-11T03:00:00.000Z']) {
  const db=new DB(prepared()); const route=load(activityPath,['PUT'],dependencies(db));
  const response=await route.PUT(req({activities:[{...input,loadedUpdatedAt}],forceSave:true}),ctx);
  assert.equal(response.status,409);assert.ok((await response.json()).conflicts);assert.equal(writes(db).length,0);
}
{
 const db=new DB(prepared()); const route=load(activityPath,['PUT'],dependencies(db));
 const response=await route.PUT(req({activities:[{...input,loadedUpdatedAt:activity.updated_at}]}),ctx);assert.equal(response.status,200);
 const saved=await response.json();assert.equal(saved.activities[0].title,'Original activity');
 const second=await route.PUT(req({activities:[{...input,title:'Stale second editor',loadedUpdatedAt:activity.updated_at}]}),ctx);assert.equal(second.status,409);
 assert.equal(db.tables.project_activities[0].title,'Original activity');
}
{
 const db=new DB(prepared(),q=>{if(q.table==='project_activities'&&q.op==='update') db.tables.project_activities[0].updated_at='2026-12-11T03:02:00.000Z';return null;});
 const route=load(activityPath,['PUT'],dependencies(db));const response=await route.PUT(req({activities:[{...input,loadedUpdatedAt:activity.updated_at}]}),ctx);
 assert.equal(response.status,409);assert.equal(db.tables.project_activities[0].title,'Concurrent edit');assert.equal(db.tables.project_schedule_items[0].title,'Concurrent edit');assert.equal(db.tables.project_activity_assignees[0].allocated_hours,4);
}
console.log('PASS PRJ-INT-01: missing/stale versions, two editors and post-preflight CAS race.');
{
 const tables=base();tables.deliverable_templates=[{id:T,code:'SYNTHETIC_CUSTOM',name:'Synthetic memo',standard_activities:[{title:'Draft memo',category:'Reporting',defaultHours:2}]}];
 let fail=true;const db=new DB(tables,q=>fail&&q.table==='project_activities'&&q.op==='insert'?{code:'TEST_FAIL',message:'synthetic activity insert failure'}:null);
 const route=load(outputPath,['POST'],{...dependencies(db),...wbs});const requestId=uuid(80);
 const first=await route.POST(req({templateId:T,requestId},'POST'),ctx);assert.equal(first.status,500);const partial=await first.json();assert.equal(partial.saved,true);assert.equal(partial.deliverable.id,requestId);assert.equal(partial.resumeDeliverableId,requestId);
 fail=false;const second=await route.POST(req({templateId:T,requestId,resumeDeliverableId:requestId},'POST'),ctx);assert.equal(second.status,201);
 const third=await route.POST(req({templateId:T,requestId},'POST'),ctx);assert.equal(third.status,200);
 assert.equal(db.tables.project_deliverables.length,1);assert.equal(db.tables.project_activities.length,1);
 assert.equal((await route.POST(req({templateId:T,resumeDeliverableId:uuid(81)},'POST'),ctx)).status,404);
}
console.log('PASS PRJ-INT-02: retained UUID, generation-only retry and completed request replay.');
{
 const db=new DB(base());const route=load(activityPath,['PUT'],dependencies(db));const newInput={...input};delete newInput.id;delete newInput.scheduleItemId;
 const response=await route.PUT(req({activities:[newInput]}),ctx);assert.equal(response.status,409);assert.equal(writes(db).length,0);
 const call=db.calls.find(c=>c.rpc==='ec_save_project_activity_with_schedule');assert.ok(call);assert.equal(call.args.p_row.schedule_item_id,null);assert.equal(call.args.p_assignees[0].staffUserId,U);
}
console.log('PASS PRJ-INT-03: new generated rows require the atomic RPC; no separate-write fallback.');
const original={id:uuid(10),project_id:P,source_code:'ORG',source_type:'original',approval_status:'approved',service_period_start:null,service_period_end:null};
const monthly={...original,service_period_start:'2026-12-01',service_period_end:'2026-12-31'};
for (const sources of [[monthly,{...monthly,id:uuid(11)}],[{...monthly,id:uuid(11)},monthly],[{...original,approval_status:'draft'}],[original,{...original,id:uuid(11)}],[],[original,{...original,id:uuid(12),source_type:'variation',service_period_start:'2026-12-01'}]]) {
 const tables=prepared();tables.project_budget_sources=sources;const db=new DB(tables);const route=load(generatorPath,['generateTrackerFromActivities'],dependencies(db));
 const result=await route.generateTrackerFromActivities({admin:db,user:{id:U},isAdmin:true},P);assert.ok(result.error);assert.equal(writes(db).length,0);
}
{
 const tables=prepared();tables.project_budget_sources=[original,{...original,id:uuid(12),source_type:'variation'}];const db=new DB(tables);const route=load(generatorPath,['generateTrackerFromActivities'],dependencies(db));
 const result=await route.generateTrackerFromActivities({admin:db,user:{id:U},isAdmin:true},P);assert.equal(result.success,true);assert.equal(db.tables.project_budget_allocations[0].budget_source_id,original.id);
}
{
 const tables=prepared();tables.project_budget_sources=[original];let reads=0;const db=new DB(tables,q=>{if(q.table==='project_budget_sources'&&q.op==='read'&&++reads===2) db.tables.project_budget_sources[0].approval_status='draft';return null;});
 const route=load(generatorPath,['generateTrackerFromActivities'],dependencies(db));const result=await route.generateTrackerFromActivities({admin:db,user:{id:U},isAdmin:true},P);assert.ok(result.error);assert.equal(writes(db).length,0);
}
console.log('PASS PRJ-INT-04: permuted monthly, ambiguous/draft/missing originals, original+variation and late eligibility recheck.');
for (const [isAdmin,audience] of [[false,''],[true,'staff'],[true,'']]) {
 const tables=base();tables.projects[0].status='active';tables.project_allocations.push({id:uuid(12),project_id:P,staff_user_id:V,active:true,hourly_rate:220,allocated_hours:8});
 const db=new DB(tables);const route=load(projectPath,['GET'],dependencies(db,isAdmin));const response=await route.GET(req(null,'GET',`https://example.invalid/api/projects/${P}?audience=${audience}`),ctx);assert.equal(response.status,200);
 const body=await response.json();assert.equal(body.project.budget_dollars,2000);assert.equal(body.allocations.find(row=>row.staff_user_id===V).allocated_hours,8);
 if(!isAdmin||audience==='staff') assert.doesNotMatch(JSON.stringify(body),/hourly_rate|hourlyRate/);else {assert.equal(body.project.default_hourly_rate,100);assert.equal(body.allocations.find(row=>row.staff_user_id===V).hourly_rate,220);}
}
console.log('PASS PRJ-INT-05: complete staff and staff-mode admin JSON excludes rates, retains aggregate budgets; administrator view unchanged.');
{
 const tables=prepared();tables.projects[0].status='active';tables.projects[0].activities_approval_status='approved';const db=new DB(tables);
 const activityRoute=load(activityPath,['PUT','reconcileAssignmentDelivery'],dependencies(db));const response=await activityRoute.PUT(req({activities:[{...input,loadedUpdatedAt:activity.updated_at}]}),ctx);assert.equal(response.status,200);const saved=await response.json();assert.equal(saved.notified,0);assert.match(saved.event_warning,/migration/);
 const approval=load(approvalPath,['POST'],{...dependencies(db),reconcileAssignmentDelivery:activityRoute.reconcileAssignmentDelivery,generateTrackerFromActivities:async()=>({success:true})});
 const before=writes(db).length;const retry=await approval.POST(req({action:'retry_notifications'},'POST'),ctx);assert.equal(retry.status,200);assert.match((await retry.json()).event_warning,/migration/);assert.equal(writes(db).length,before);
 assert.equal((await approval.POST(req({action:'approve'},'POST'),ctx)).status,409);
 db.rpcResult=()=>({data:{success:true,notified:1,reconciled:1},error:null});const delivered=await approval.POST(req({action:'retry_notifications'},'POST'),ctx);assert.equal((await delivered.json()).notified,1);assert.equal(writes(db).length,before);
 db.rpcResult=()=>{throw new Error('Synthetic transport failure');};const thrown=await approval.POST(req({action:'retry_notifications'},'POST'),ctx);assert.equal(thrown.status,200);assert.match((await thrown.json()).event_warning,/transport failure/);assert.equal(writes(db).length,before);
}
{
 const tables=prepared();tables.projects[0].activities_approval_status='pending_se_review';const db=new DB(tables);const activityRoute=load(activityPath,['reconcileAssignmentDelivery'],dependencies(db));
 const approval=load(approvalPath,['POST'],{...dependencies(db),reconcileAssignmentDelivery:activityRoute.reconcileAssignmentDelivery,generateTrackerFromActivities:async()=>({success:true})});
 const response=await approval.POST(req({action:'approve'},'POST'),ctx);assert.equal(response.status,200);const result=await response.json();assert.equal(result.notified,0);assert.match(result.event_warning,/migration/);assert.equal(db.tables.projects[0].status,'active');
}
console.log('PASS PRJ-INT-06: saved and activated outcomes survive delivery failure; confirmed count and independent authorised retry.');
{
 const db=new DB(prepared());const route=load(projectPath,['PUT'],dependencies(db));const response=await route.PUT(req({schedule:[{id:S,title:'Retimed',startDate:'2026-12-20',endDate:'2026-12-21'}]}),ctx);assert.equal(response.status,409);assert.equal(writes(db).length,0);assert.ok(db.calls.some(c=>c.rpc==='ec_save_project_schedule'));
 const qa=load(projectPath,['PUT'],{...dependencies(db),saveQASchedule:async()=>Response.json({success:true,protectedQa:true})});const before=db.calls.length;const result=await qa.PUT(req({schedule:[]}),ctx);assert.equal((await result.json()).protectedQa,true);assert.equal(db.calls.slice(before).filter(c=>c.rpc).length,0);
}
console.log('PASS PRJ-INT-07: unavailable non-QA transaction fails before writes; existing QA protected path retained.');
console.log('Projects real-handler regressions passed; all services isolated, no network/live writes.');
