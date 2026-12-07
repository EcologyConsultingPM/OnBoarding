import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../lib/generalEcologicalSwmsTemplate.js',import.meta.url),'utf8');
const m=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const expected=[
 ['Travel to and from site','Vehicle accident','High','Drivers must be licensed and fit for work. Follow road rules. Complete journey management planning where required. Do not operate vehicles while fatigued.'],
 ['Site access','Uneven ground, slips, trips and falls','Medium','Wear suitable footwear. Walk carefully. Maintain situational awareness. Avoid rushing.'],
 ['Working in bushland','Hidden obstacles, holes, rocks, fallen timber','Medium','Scan terrain before walking. Use established access tracks where available. Maintain three points of contact on steep terrain.'],
 ['Heat exposure','Heat stress, dehydration, sunburn','High','Schedule work to avoid hottest part of the day where practicable. Carry sufficient drinking water. Take regular rest breaks. Wear sun-safe PPE and apply sunscreen.'],
 ['Severe weather','Storms, lightning, strong winds','High','Monitor weather forecasts. Cease work during thunderstorms or extreme weather conditions. Seek shelter immediately if lightning occurs nearby.'],
 ['Working around vegetation','Cuts, scratches and eye injuries','Medium','Wear long sleeves, gloves and eye protection where required. Avoid pushing through dense vegetation unnecessarily.'],
 ['Weed assessments','Contact with irritant or toxic plants','Medium','Avoid direct contact with plants where possible. Wear gloves. Wash hands before eating or drinking.'],
 ['Flora survey activities','Exposure to allergens and pollens','Medium','Personnel with known allergies must carry prescribed medication. Report any reactions immediately.'],
 ['Wildlife encounters','Snakes, spiders, insects, ticks','High','Maintain awareness. Do not handle wildlife. Wear appropriate PPE including boots and gaiters where required. Check for ticks regularly. Seek medical assistance following bites or stings.'],
 ['Working near roads','Vehicle strike','High','Wear high visibility clothing. Maintain exclusion from traffic where possible. Follow Traffic Control Plans if working within road reserves.'],
 ['Working near watercourses','Slips, drowning risk','High','Assess conditions prior to entry. Avoid unstable banks. Do not enter waterways unless specifically authorised and risk assessed.'],
 ['Manual handling','Strains and sprains','Medium','Minimise carrying heavy equipment. Use correct lifting techniques. Share loads where possible.'],
 ['Biological hazards','Bacterial contamination, mould, faecal matter','Medium','Wear gloves when necessary. Maintain hygiene practices. Wash hands before eating.'],
 ['Working alone','Delayed emergency response','High','Follow lone worker procedures. Maintain communication with supervisor. Use scheduled check-ins and site sign-on/sign-off processes.'],
 ['Data collection using devices','Distraction from surroundings','Medium','Stop walking while recording data. Remain aware of surroundings and site hazards.'],
];
assert.equal(m.FLORA_SWMS_ACTIVITY_TITLE,'Flora, vegetation and weed assessments');
assert.deepEqual(m.FLORA_SWMS_ACTIVITY_ROWS,expected);
const blank=m.createBlankGeneralEcologicalSwmsDetails();
blank.team=blank.team.map(()=>({name:'',role:'',signature:'',date:''}));
const base=m.buildGeneralEcologicalSwmsHtml(blank);
assert(!base.includes(m.FLORA_SWMS_ACTIVITY_TITLE));
assert(!base.includes('is-checked'));
const selected={...blank,activityId:m.FLORA_SWMS_ACTIVITY_ID};
const html=m.buildGeneralEcologicalSwmsHtml(selected);
assert(html.includes(m.FLORA_SWMS_ACTIVITY_TITLE));
for(const row of expected) for(const cell of row) assert(html.includes(m.escapeGeneralEcologicalSwmsHtml(cell)),cell);
assert(!html.includes('is-checked'));
assert.equal(m.normaliseGeneralEcologicalSwmsDetails(selected).details.activityId,m.FLORA_SWMS_ACTIVITY_ID);
assert(m.normaliseGeneralEcologicalSwmsDetails({...selected,activityId:'unapproved'}).errors.some(error=>error.includes('not recognised')));
assert.equal(m.normaliseGeneralEcologicalSwmsDetails({...selected,activityId:'<script>x</script>'}).details.activityId,undefined);
const historic=m.createBlankGeneralEcologicalSwmsDetails('Historical Worker','2026-10-10');
Object.assign(historic,{project:'Historic project',site:'Historic site',fieldDuration:'one day'});
historic.team[0].signature=m.GENERAL_ECOLOGICAL_SWMS_LOGO_DATA_URL; historic.team[0].date=historic.date;
for(const h of m.GENERAL_ECOLOGICAL_SWMS_HIGH_RISK) historic.highRiskAssessed[h.id]=true;
const before=structuredClone(historic);
assert.deepEqual(m.normaliseGeneralEcologicalSwmsDetails(historic).errors,[]);
assert(!m.buildGeneralEcologicalSwmsHtml(historic).includes(m.FLORA_SWMS_ACTIVITY_TITLE));
assert.deepEqual(historic,before,'historic record not mutated');
const complete={...historic,activityId:m.FLORA_SWMS_ACTIVITY_ID,controlsHtml:'<script>bad</script>'};
const norm=m.normaliseGeneralEcologicalSwmsDetails(complete);
assert.deepEqual(norm.errors,[]); assert.equal(norm.details.activityId,m.FLORA_SWMS_ACTIVITY_ID); assert.equal(norm.details.controlsHtml,undefined);
const completeHtml=m.buildGeneralEcologicalSwmsHtml(norm.details);
assert(completeHtml.includes('Historic project')); assert(completeHtml.includes(m.FLORA_SWMS_ACTIVITY_TITLE)); assert(!completeHtml.includes('<script'));
console.log('PASS: all 15 exact flora rows, blank and selected HTML, unknown ID rejection, historical record isolation, immutable controlled fields and completed export.');
