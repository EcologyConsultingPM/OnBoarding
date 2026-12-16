import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { backupCoverageStatus, EXPECTED_SERVICES, projectServiceHealth } from '../lib/monitoring.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const [portal, visibilitySource, source, ui, job, backup, firstAidSchema, firstAidForward, trainingForward, registerUi] = await Promise.all([
  'components/OnboardingWorkbook.js','lib/portalVisibility.js','app/api/admin/system-health/route.js',
  'components/PortalSystemHealth.js','app/api/jobs/system-health/route.js','.github/workflows/private-daily-database-backup.yml','sql/2026-09-16-first-aid-kit-checks.sql','sql/2026-12-16-first-aid-kit-check-register.sql','sql/2026-12-16-training-register-incomplete-imports.sql','components/AdminInternalRegisters.js',
].map(read));
assert.match(portal, /title: "Internal Registers"/);
assert.match(portal, /mode: "internalregisters"/);
assert.match(portal, /isAdmin && mode === "internalregisters"/);
assert.match(portal, /<AdminInternalRegisters onToast=/);
const visContext = { normaliseStaffEmail: (value) => String(value || '').toLowerCase(), Response };
vm.createContext(visContext);
vm.runInContext(visibilitySource.replace(/^import .*;\n/gm, '').replace(/export /g, '') + '\nthis.def=resourceDefinition;this.allowed=canAccessPortalResource;',visContext);
assert.equal(visContext.def('admin.internal_registers').portal, 'admin');
assert.equal(visContext.def('admin.internal_registers.training').parent, 'admin.internal_registers');
function access(isAdmin, rows=[], email='test.admin@ecologyconsulting.au') {
  return {isAdmin,user:{id:'test-account',email},admin:{from(){return{select(){return this;},eq(){return this;},in(){return Promise.resolve({data:rows,error:null});}};}}};
}
assert.equal(await visContext.allowed(access(false), 'admin.internal_registers.training'), false);
assert.equal(await visContext.allowed(access(true), 'admin.internal_registers.training'), true);
assert.equal(await visContext.allowed(access(true,[{resource_key:'admin.internal_registers',is_visible:false}]), 'admin.internal_registers.training'), false);
assert.equal(await visContext.allowed(access(true,[{resource_key:'admin.internal_registers.training',is_visible:false}]), 'admin.internal_registers.training'), false);
assert.equal(await visContext.allowed(access(true,[{resource_key:'admin.internal_registers',is_visible:false}],'aaron.dooley@ecologyconsulting.au'), 'admin.internal_registers.training'), true);

let failed=false, admin=true, unauth=false, portalDenied=false;
const calls=[];
const queryStore={backup_runs:[],system_health_runs:[]};
function from(table) {
  assert(Object.hasOwn(queryStore, table), `Unexpected health query table: ${table}`);
  const q={
    table, columns:'', filters:[], orders:[], count:null,
    select(columns) {
      this.columns=columns;
      assert(!columns.split(',').map(s=>s.trim()).includes('*'));
      if(table==='backup_runs') assert(!columns.split(',').map(s=>s.trim()).includes('id'), 'Production backup_runs has no id.');
      return this;
    },
    eq(column,value) { this.filters.push([column,value]); return this; },
    order(column,{ascending=true}={}) { this.orders.push([column,ascending]); return this; },
    limit(n) {
      assert(Number.isInteger(n) && n>0 && n<=30);
      assert.equal(n,table==='backup_runs'?12:1);
      this.count=n;
      return this;
    },
    execute(single=false) {
      assert.notEqual(this.count,null,'Health queries must be bounded.');
      if(table==='system_health_runs') {
        assert(this.filters.some(([column,value])=>column==='service_key' && EXPECTED_SERVICES.some(service=>service.key===value)));
        assert.equal(single,true,'Per-service health queries must use maybeSingle().');
      }
      calls.push({table,columns:this.columns,filters:[...this.filters],orders:[...this.orders],limit:this.count,single});
      if(failed) return {data:null,error:{message:'secret-credential'}};
      const selected=queryStore[table].filter(row=>this.filters.every(([column,value])=>row[column]===value));
      selected.sort((a,b)=>{
        for(const [column,ascending] of this.orders) {
          const comparison=String(a[column]||'').localeCompare(String(b[column]||''));
          if(comparison) return ascending?comparison:-comparison;
        }
        return 0;
      });
      const data=selected.slice(0,this.count).map(row=>Object.fromEntries(this.columns.split(',').map(column=>column.trim()).filter(column=>Object.hasOwn(row,column)).map(column=>[column,row[column]])));
      return {data:single?(data[0]||null):data,error:null};
    },
    maybeSingle() { return Promise.resolve(this.execute(true)); },
    then(resolve,reject) { return Promise.resolve(this.execute()).then(resolve,reject); },
  };
  return q;
}
const ctx={
  Response,Date,backupCoverageStatus,EXPECTED_SERVICES,projectServiceHealth,
  requirePortalResource:async(_access,key)=>{
    assert.equal(key,'admin.portal_management');
    return portalDenied?Response.json({error:'hidden'},{status:403}):null;
  },
  requireSession:async()=>unauth?{error:Response.json({error:'auth'},{status:401})}:{isAdmin:admin,admin:{from}},
};
vm.createContext(ctx);
vm.runInContext(source.replace(/^import .*;\n/gm,'').replace(/export /g,'')+'\nthis.get=GET;this.coverage=coverageStatus;',ctx);
const request=()=>new Request('https://test.invalid/api/admin/system-health');
let res=await ctx.get(request());
assert.equal(res.status,200);
let body=await res.json();
assert.equal(body.backup_coverage.database,false);
assert.equal(body.backup_coverage.storage,false);
assert.equal(body.internal_registers_backup_scope.configured,true);
assert.deepEqual(body.internal_registers_backup_scope.tables,['internal_register_staff','internal_training_records']);
assert.match(body.internal_registers_backup_scope.note,/not proof of a successful retained archive/);
assert.match(res.headers.get('cache-control'),/private/);
assert.match(res.headers.get('cache-control'),/no-store/);
assert.equal(res.headers.get('vary'),'Authorization');
assert.equal(body.services.length,EXPECTED_SERVICES.length);
assert(body.services.every(service=>service.state==='never_run'));
assert.equal(body.health_runs.length,0);
assert.equal(body.recent_issues.length,EXPECTED_SERVICES.length);
assert.equal(calls.length,1+EXPECTED_SERVICES.length*2);
for(const service of EXPECTED_SERVICES) {
  const serviceCalls=calls.filter(call=>call.filters.some(([column,value])=>column==='service_key' && value===service.key));
  assert.equal(serviceCalls.length,2);
  assert.equal(serviceCalls.filter(call=>call.filters.some(([column,value])=>column==='status' && value==='healthy')).length,1);
}

const now=Date.now();
const iso=offset=>new Date(now-offset).toISOString();
const archive={
  run_id:'test',status:'failed',workflow_name:'private-daily-database-backup',
  started_at:iso(120000),finished_at:iso(60000),archive_bytes:1024,archive_sha256:'a'.repeat(64),
  coverage:{database_data:true,database_roles:true,database_schema:true,storage_objects:true},retention_days:7,error_summary:null,
};
queryStore.backup_runs=[{...archive}];
res=await ctx.get(request());body=await res.json();
assert.equal(res.status,200);
assert.equal(body.backup_coverage.database,false);
assert.equal(body.backup_coverage.storage,false);
queryStore.backup_runs[0].status='succeeded';
res=await ctx.get(request());body=await res.json();
assert.equal(body.backup_coverage.database,true);
assert.equal(body.backup_coverage.storage,true);
assert.equal(body.backup_coverage.fresh,true);
assert.equal(body.backup_coverage.metadata_verified,true);
assert.equal(body.backup_coverage.expired,false);
assert.deepEqual(body.backup_coverage.metadata_errors,[]);

// A success label and coverage claims without an archive manifest remain unverified.
queryStore.backup_runs=[{run_id:'missing-manifest',status:'succeeded',started_at:archive.started_at,finished_at:archive.finished_at,coverage:archive.coverage}];
res=await ctx.get(request());body=await res.json();
assert.equal(res.status,200);
assert.equal(body.backup_coverage.database,false);
assert.equal(body.backup_coverage.storage,false);
assert.equal(body.backup_coverage.fresh,false);
assert.equal(body.backup_coverage.metadata_verified,false);
assert.deepEqual(body.backup_coverage.metadata_errors,['positive_archive_bytes','archive_sha256','explicit_retention_days']);
assert.match(body.backup_coverage.note,/coverage is unverified/);

queryStore.backup_runs=[{...archive,status:'succeeded',started_at:iso(32*3600000),finished_at:iso(31*3600000)}];
res=await ctx.get(request());body=await res.json();
assert.equal(body.backup_coverage.database,false);
assert.equal(body.backup_coverage.storage,false);
assert.equal(body.backup_coverage.stale,true);
assert.equal(body.backup_coverage.metadata_verified,true);
queryStore.backup_runs=[{...archive,status:'succeeded',started_at:iso(25*3600000),finished_at:iso(3600000),retention_days:1}];
res=await ctx.get(request());body=await res.json();
assert.equal(body.backup_coverage.database,false);
assert.equal(body.backup_coverage.storage,false);
assert.equal(body.backup_coverage.fresh,false);
assert.equal(body.backup_coverage.expired,true);
assert.equal(body.backup_coverage.metadata_verified,true);

// Latest failure and last healthy run must be selected independently per service.
const serviceKey='database:internal_register_staff';
queryStore.system_health_runs=[
  {id:'healthy',service_key:serviceKey,status:'healthy',summary:'Previous success',details:{},checked_at:iso(120000),created_at:iso(120000)},
  {id:'failed',service_key:serviceKey,status:'failed',summary:'Latest failure',details:{error_code:'TABLE_QUERY_FAILED'},checked_at:iso(60000),created_at:iso(60000)},
];
res=await ctx.get(request());body=await res.json();
assert.equal(res.status,200);
const projected=body.services.find(service=>service.service_key===serviceKey);
assert.equal(projected.state,'failed');
assert.equal(projected.latest_run.id,'failed');
assert.equal(projected.latest_success.id,'healthy');
assert.equal(body.health_runs.length,1);
assert.equal(body.health_runs[0].id,'failed');
assert(body.recent_issues.some(service=>service.service_key===serviceKey));
assert.equal(body.services.find(service=>service.service_key==='database:internal_training_records').state,'never_run');

admin=false;let before=calls.length;
res=await ctx.get(request());assert.equal(res.status,403);assert.equal(calls.length,before);
unauth=true;
res=await ctx.get(request());assert.equal(res.status,401);assert.equal(calls.length,before);
unauth=false;admin=true;portalDenied=true;
res=await ctx.get(request());assert.equal(res.status,403);assert.equal(calls.length,before);
portalDenied=false;failed=true;
res=await ctx.get(request());assert.equal(res.status,500);body=await res.json();
assert.equal(body.code,'HEALTH_QUERY_FAILED');
assert(!JSON.stringify(body).includes('secret-credential'));
assert.match(res.headers.get('cache-control'),/private/);
assert.match(res.headers.get('cache-control'),/no-store/);
assert.equal(res.headers.get('vary'),'Authorization');
assert.match(ui,/Error code:/);assert.doesNotMatch(ui,/private archive is database-only/);
for(const table of ['internal_register_staff','internal_training_records'])assert(job.includes(`"${table}"`));
assert.match(job,/table === "backup_runs" \? "run_id" : "id"/);
assert.equal((backup.match(/- cron:/g)||[]).length,1);
assert.match(backup,/supabase db dump --remote=.*-f backup\/schema.sql/);
assert.match(backup,/--data-only --use-copy/);
assert.match(firstAidSchema, /create table if not exists public\.first_aid_kit_checks/);
assert.match(firstAidForward, /public\.first_aid_kit_check_register/);
assert.match(trainingForward, /training_organisation drop not null/);
assert.match(trainingForward, /completion_date drop not null/);
assert.match(trainingForward, /public\.internal_register_mutate/);
assert.match(trainingForward, /grant execute on function public\.internal_register_mutate/);
assert.doesNotMatch(trainingForward.split(/create or replace function/)[0], /insert into public\.internal_training_records/);
assert.match(registerUi, /styles\.tbc}>To be confirmed/);
assert.match(registerUi, /trainingExpiry\(row\.expiry_date,\s*today,\s*trainingCorrectionFields\(row\)\.length\s*>\s*0\)/);
assert.match(registerUi, /Training provider \(optional\)/);
assert.match(backup, /supabase db dump --remote=.*--data-only --use-copy/, "The full database backup includes the durable First Aid source table; the admin register view is derived from it.");

console.log('Internal Registers integration passed: admin card/render, inherited permissions, staff and resource denial, real backup schema, failed/stale/fresh/expired/unverified coverage, per-service latest and last success, private responses, sanitised errors and one existing daily full-database schedule. No live calls.');
