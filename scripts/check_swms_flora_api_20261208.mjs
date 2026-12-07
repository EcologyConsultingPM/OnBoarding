import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import crypto from 'node:crypto';
const root=new URL('../',import.meta.url);
const read=file=>readFile(new URL(file,root),'utf8');
const url=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
const general=await import(url(await read('lib/generalEcologicalSwmsTemplate.js')));
const legacy=(await read('lib/ecologicalFieldSwms.js')).replace(/import \{ normaliseGeneralEcologicalSwmsDetails \} from "[^"]+";/,'const normaliseGeneralEcologicalSwmsDetails = value => globalThis.__floraApi.general.normaliseGeneralEcologicalSwmsDetails(value);');
globalThis.__floraApi={general};
const model=await import(url(legacy));
const sharp=createRequire(new URL('package.json',root))('sharp');
let authenticated=true,denied=false;
const rows=[];
const access={user:{id:'00000000-0000-0000-0000-000000000001'},isAdmin:false,admin:{from(table){
 let data, operation='select';
 const query={select(){return query},eq(){return query},order(){return query},insert(value){operation='insert';data=value;return query},single(){return query},maybeSingle(){return query},then(resolve,reject){
  if(table==='whs_forms'&&operation==='insert'){const saved={...structuredClone(data),id:'fixture-id'};rows.push(saved);return Promise.resolve({data:saved,error:null}).then(resolve,reject)}
  if(table==='whs_forms') return Promise.resolve({data:rows,error:null}).then(resolve,reject);
  if(table==='admin_emails') return Promise.resolve({data:[],error:null}).then(resolve,reject);
  throw new Error(`Unexpected table ${table}`);
 }};return query;
},auth:{admin:{async listUsers(){return {data:{users:[]}}}}}}};
Object.assign(globalThis.__floraApi,{model,sharp,access:()=>authenticated?access:{error:Response.json({error:'Unauthenticated'},{status:401})},gate:()=>denied?Response.json({error:'Denied'},{status:403}):null,safeError:()=>Response.json({error:'Safe error'},{status:500})});
let source=await read('app/api/whs-forms/route.js');
source=source.replace(/import sharp from "sharp";/,'const sharp = globalThis.__floraApi.sharp;')
 .replace(/import \{ requireSession, serverError \} from "[^"]+";/,'const requireSession = async () => globalThis.__floraApi.access(); const serverError = globalThis.__floraApi.safeError;')
 .replace(/import \{ PRIMARY_ADMIN_EMAILS, requirePortalResource \} from "[^"]+";/,'const PRIMARY_ADMIN_EMAILS = []; const requirePortalResource = async () => globalThis.__floraApi.gate();')
 .replace(/import \{ normalisePreMobilisationDetails \} from "[^"]+";/,'const normalisePreMobilisationDetails = () => ({errors:[]});')
 .replace(/import \{ OFFICE_RISK_ITEM_IDS \} from "[^"]+";/,'const OFFICE_RISK_ITEM_IDS = [];')
 .replace(/import \{ normaliseEcologicalFieldSwmsDetails \} from "[^"]+";/,'const normaliseEcologicalFieldSwmsDetails = value => globalThis.__floraApi.model.normaliseEcologicalFieldSwmsDetails(value);');
const route=await import(url(source));
const signature=`data:image/png;base64,${(await sharp(Buffer.from('<svg width="240" height="80"><path d="M20 60 Q45 5 65 55 T110 30 L210 20" fill="none" stroke="black" stroke-width="3"/></svg>')).png().toBuffer()).toString('base64')}`;
const details=general.createBlankGeneralEcologicalSwmsDetails('Fixture Worker','2026-12-08');
Object.assign(details,{project:'Fixture project',site:'Fixture site',fieldDuration:'One day',signedAt:'2026-12-08T01:00:00Z',activityId:general.FLORA_SWMS_ACTIVITY_ID});
Object.assign(details.team[0],{signature,date:'2026-12-08'});
for(const item of general.GENERAL_ECOLOGICAL_SWMS_HIGH_RISK) details.highRiskAssessed[item.id]=true;
const request=details=>new Request('https://fixture.invalid/api/whs-forms',{method:'POST',body:JSON.stringify({form_type:'ecological_field_swms',title:'Fixture',details})});
authenticated=false;assert.equal((await route.POST(request(details))).status,401);assert.equal(rows.length,0);
authenticated=true;denied=true;assert.equal((await route.POST(request(details))).status,403);assert.equal(rows.length,0);
denied=false;const invalid={...details,activityId:'unapproved'};assert.equal((await route.POST(request(invalid))).status,400);assert.equal(rows.length,0);
const response=await route.POST(request({...details,activity:'spoofed',controlsHtml:'<script>bad</script>'}));assert.equal(response.status,201);
const record=rows[0];assert.equal(record.details.activityId,general.FLORA_SWMS_ACTIVITY_ID);assert.equal(record.details.activity,undefined);assert.equal(record.details.controlsHtml,undefined);
assert(record.title.endsWith('Flora, vegetation and weed assessments'));
const saved=structuredClone(record.details);const html=general.buildGeneralEcologicalSwmsHtml(saved);assert(html.includes(general.FLORA_SWMS_ACTIVITY_TITLE));for(const row of general.FLORA_SWMS_ACTIVITY_ROWS) for(const cell of row)assert(html.includes(general.escapeGeneralEcologicalSwmsHtml(cell)));
assert.deepEqual(record.details,saved);
delete globalThis.__floraApi;
console.log('PASS: unauthenticated and denied requests rejected, unknown activity rejected, selected activity stored and titled by server, spoofed controls discarded, history renders the exact addendum.');
