import assert from 'node:assert/strict';
import { inferTimesheetColumnMap, mapRawTimesheetRows, normaliseWorkDate, timesheetCanonicalTaskKey } from '../lib/projectTimesheetImport.js';
import { reconcileTimesheetRows, timesheetWeekStart, timesheetWeekEnd } from '../lib/projectTimesheetReconciliation.js';
const headers=['Date','Employee','Client','Job#','Client job','Hours','Expenses','Kms','Vehicle','Task','Notes'];
const mapping=inferTimesheetColumnMap(headers);
assert.deepEqual(mapping,{workDate:0,staffName:1,clientName:2,projectName:4,projectNumber:3,hours:5,expenses:6,km:7,vehicle:8,activityCategory:9,comments:10});
const mapped=mapRawTimesheetRows([{rowNumber:2,values:['5/11/2026','Gerard Dwyer','IQon Pty Ltd','1597','Wastewater Pond Upgrade ACT',0.25,25,35,'EC01','External consultation','Visit timing']}],mapping);
assert.equal(mapped[0].projectNumber,'1597'); assert.equal(normaliseWorkDate(mapped[0].workDate),'2026-11-05'); assert.equal(mapped[0].expenses,25); assert.equal(mapped[0].sourceTask,'External consultation');
assert.equal(timesheetWeekStart('2026-11-05'),'2026-11-02'); assert.equal(timesheetWeekEnd('2026-11-05'),'2026-11-08');
for(const [source,target] of [['Travel','Fieldwork & Travel'],['External consultation','General Project Management'],['Review','QA Review'],['Desktop / Field plan','Desktop Assessment'],['Internal consultation','Internal Meeting'],['Quotes and tenders','Other']]) assert.equal(timesheetCanonicalTaskKey(source),timesheetCanonicalTaskKey(target));
const base={sourceRow:2,workDate:'2026-11-05',projectId:'p',staffUserId:'s',staffLabel:'Gerard Dwyer',projectLabel:'Pond',activityCategory:'External consultation',hours:1,km:null,comments:'Visit timing',chargeAmount:220,duplicateDecision:'',issues:[],warnings:[]};
const row=(patch={})=>({...base,...patch,issues:[],warnings:[]});
const existing=(patch={})=>({id:'entry1',work_date:base.workDate,project_id:'p',staff_user_id:'s',activity_category:'General Project Management',hours:1,activity_information:'Earlier notes',custom_data:{km:22},updated_at:'2026-11-06T00:00:00Z',...patch});
let result=reconcileTimesheetRows([row()],[existing()]);
assert.equal(result.rows[0].issues[0].code,'duplicate_existing'); assert.equal(result.rows[0].isSkipped,true); assert.equal(result.rows[0].isImportable,false); assert.equal(result.rows[0].matchingDuplicates.length,1); assert.equal(result.reconciliation[0].resultingHours,1);
result=reconcileTimesheetRows([row({duplicateDecision:'separate',duplicateReason:'Trying to override'})],[existing()]); assert.equal(result.rows[0].isImportable,false);
for(const patch of [{hours:2},{projectId:'another'},{staffUserId:'another'},{workDate:'2026-11-06'},{activityCategory:'Review'}]) { result=reconcileTimesheetRows([row(patch)],[existing()]); assert.equal(result.rows[0].isImportable,true,JSON.stringify(patch)); }
result=reconcileTimesheetRows([row(),row({sourceRow:3,comments:'Different notes',km:88})],[]); assert.equal(result.rows[0].isImportable,true); assert.equal(result.rows[1].isSkipped,true); assert.deepEqual(result.rows[1].matchingFileDuplicates,[2]); assert.equal(result.reconciliation[0].newHours,1);
result=reconcileTimesheetRows([row({duplicateDecision:'skip'}),row({sourceRow:3})],[]); assert.equal(result.rows[1].isImportable,true,'Excluded earlier row must not block later row');
result=reconcileTimesheetRows([row({issues:[{code:'missing_rate'}]}),row({sourceRow:3})],[]); // Missing unrelated validation must still show the second file copy.
// The API supplies validation issues, unlike the row fixture factory above.
const invalid={...row(),issues:[{code:'missing_rate'}]}; result=reconcileTimesheetRows([invalid,row({sourceRow:3})],[]); assert.equal(result.rows[1].isSkipped,true);
result=reconcileTimesheetRows([row({workDate:'2026-11-06'})],[existing()]); assert.equal(result.reconciliation[0].existingHours,1); assert.equal(result.reconciliation[0].resultingHours,2);
console.log('Four-field reconciliation passed: source format, task aliases, existing and file duplicates, notes/km ignored, distinct work, exclusions and weekly totals.');
