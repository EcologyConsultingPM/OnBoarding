import assert from 'node:assert/strict';
import { createQAWorkspace, applyQAAction, gateBlockers, deliverableQALibrary as library, deliverableSourceMatches } from '../lib/qa/engine.mjs';
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const [PM, SE, AP, ADMIN, PROJECT, D1, D2] = [1,2,3,4,100,201,202].map(id);
const now = '2026-12-10T06:00:00.000Z';
const service = library.services.find(s => !s.requiresScopeConfirmation);
const rows = [D1,D2].map((id,i) => ({id,deliverable_type:service.id,title:`Synthetic output ${i+1}`,due_date:'2026-12-20'}));
const actor = (id, isAdmin=false) => ({id,isAdmin,projectMemberIds:[PM,SE,AP,ADMIN],activeUserIds:[PM,SE,AP,ADMIN],deliverables:rows});
let state=createQAWorkspace(PROJECT);
const run = (action,user=PM,admin=false) => { const before=structuredClone(state); const result=applyQAAction(state,action,actor(user,admin),now); assert.deepEqual(state,before); assert.equal(result.audit.version,state.version+1); assert.deepEqual(result.audit.after,result.newState); state=result.newState; return result; };
const denied=(action,user,code)=>assert.throws(()=>applyQAAction(state,action,actor(user),now),e=>e.code===code);
run({type:'set_governance',projectManagerId:PM,seniorEcologistId:SE,delegatingAuthorityIds:[ADMIN]},ADMIN,true);
const triggers=Object.fromEntries(library.triggers.map(t=>[t.id,{decision:'applicable',reason:'Synthetic applicability and scope evidence'}]));
const generate = overrides => ({type:'generate_deliverable_qa',mappings:rows.map(r=>({id:r.id,type:service.id})),triggerDecisions:triggers,...overrides});
run(generate());
assert.equal(Object.keys(state.tasks).length,251); assert.equal(state.deliverableQA.deliverables.length,2); assert.equal(Object.keys(state.deliverableQA.outputs).length,2);
assert.ok(deliverableSourceMatches(state.deliverableQA,rows)); assert.ok(!deliverableSourceMatches(state.deliverableQA,[{...rows[0],title:'Changed'},rows[1]]));
const p=state.deliverableQA;
assert.ok(Object.values(p.components).some(i=>i.deliverableIds.length===2 && i.definition.category!=='deliverable'));
assert.ok(Object.values(p.components).filter(i=>i.definition.category==='deliverable').every(i=>i.deliverableIds.length===1));
assert.ok(gateBlockers(state,'G0',now,null,actor(PM)).some(b=>b.includes('authorisation')));
run(generate({reason:'Reviewed revision',triggerDecisions:{}}));
denied({type:'submit_deliverable_qa',qaPlanVersion:state.deliverableQA.version,declaration:'Scope reviewed'},PM,'QA_TRIGGER_PENDING');
run(generate({reason:'Confirm scope'}));
denied({type:'authorise_deliverable_qa',qaPlanVersion:state.deliverableQA.version,decision:'authorised',findings:'Checked',declaration:'Authorise'},SE,'QA_REVIEW_REQUIRED');
run({type:'submit_deliverable_qa',qaPlanVersion:state.deliverableQA.version,declaration:'Scope and all trigger decisions reviewed'});
denied({type:'authorise_deliverable_qa',qaPlanVersion:state.deliverableQA.version,decision:'authorised',findings:'Checked',declaration:'Authorise'},PM,'QA_ROLE_DENIED');
denied({type:'authorise_deliverable_qa',qaPlanVersion:state.deliverableQA.version,decision:'authorised',findings:'Checked',declaration:'Authorise'},SE,'QA_DELEGATION_REQUIRED');
run({type:'grant_delegation',delegateId:SE,scopes:['qa-plan'],effectiveFrom:'2026-12-01T00:00:00Z',expiresAt:'2027-01-01T00:00:00Z',competenceEvidence:'Synthetic expertise',reason:'Named technical oversight'},ADMIN);
let delegation=Object.values(state.delegations).find(d=>d.delegateId===SE);run({type:'accept_delegation',delegationId:delegation.id,declaration:'Personal acceptance'},SE);
run({type:'authorise_deliverable_qa',qaPlanVersion:state.deliverableQA.version,decision:'authorised',findings:'Checked scope and reasoned triggers',declaration:'Personally authorised'},SE);
const component=Object.values(state.deliverableQA.components).find(i=>i.definition.category!=='deliverable');
run({type:'assign_qa_component',componentId:component.id,itemVersion:component.version,ownerId:PM,reviewerId:SE,approverId:AP,dueDate:'2026-12-20'});
let c=state.deliverableQA.components[component.id];
run({type:'add_qa_component_evidence',componentId:c.id,itemVersion:c.version,evidence:{url:'https://example.org/evidence',title:'Synthetic controlled evidence',documentVersion:'1',type:'QA evidence'}});
c=state.deliverableQA.components[c.id];
run({type:'submit_qa_component',componentId:c.id,itemVersion:c.version,evidenceIds:c.evidence.map(e=>e.id),acceptanceConfirmed:true,declaration:'Completed exact criterion'});
c=state.deliverableQA.components[c.id];run({type:'review_qa_component',componentId:c.id,itemVersion:c.version,decision:'accepted',findings:'Independently verified complete criterion'},SE);
c=state.deliverableQA.components[c.id];denied({type:'approve_qa_component',componentId:c.id,itemVersion:c.version,declaration:'Approval'},AP,'QA_DELEGATION_REQUIRED');
run({type:'grant_delegation',delegateId:AP,scopes:[`qa-component:${c.id}`,`qa-output:${D1}`,`qa-output:${D2}`],effectiveFrom:'2026-12-01T00:00:00Z',expiresAt:'2027-01-01T00:00:00Z',competenceEvidence:'Synthetic expertise',reason:'Explicit component and output scopes'},ADMIN);
delegation=Object.values(state.delegations).find(d=>d.delegateId===AP);run({type:'accept_delegation',delegationId:delegation.id,declaration:'Personal acceptance'},AP);
c=state.deliverableQA.components[c.id];run({type:'approve_qa_component',componentId:c.id,itemVersion:c.version,declaration:'Exact current evidence approved'},AP);
assert.equal(state.deliverableQA.components[c.id].status,'approved');
let out=state.deliverableQA.outputs[D1];run({type:'assign_qa_output',outputId:D1,itemVersion:out.version,ownerId:PM,reviewerId:SE,approverId:AP});
out=state.deliverableQA.outputs[D1];run({type:'add_qa_output_evidence',outputId:D1,itemVersion:out.version,evidence:{url:'https://example.org/output',title:'Synthetic output',documentVersion:'1',type:'Report'}});
out=state.deliverableQA.outputs[D1];denied({type:'submit_qa_output',outputId:D1,itemVersion:out.version,evidenceIds:out.evidence.map(e=>e.id),acceptanceConfirmed:true,declaration:'Complete'},PM,'QA_COMPONENTS_OUTSTANDING');
// Synthetic accepted prerequisites isolate the separate output workflow. No live writes.
for (const item of Object.values(state.deliverableQA.components)) {
  item.ownerId=PM;item.reviewerId=SE;item.approverId=AP;item.status='approved';
  const d={id:`fixture:${item.id}`,projectId:PROJECT,delegateId:AP,scopes:[`qa-component:${item.id}`],effectiveFrom:'2026-12-01T00:00:00Z',expiresAt:'2027-01-01T00:00:00Z',acceptedAt:now,revokedAt:null};
  state.delegations[d.id]=d;item.approval={version:item.version,actorId:AP,delegation:structuredClone(d)};
}
run({type:'submit_qa_output',outputId:D1,itemVersion:out.version,evidenceIds:out.evidence.map(e=>e.id),acceptanceConfirmed:true,declaration:'Exact complete output'});
out=state.deliverableQA.outputs[D1];run({type:'review_qa_output',outputId:D1,itemVersion:out.version,decision:'accepted',findings:'Independent exact output review'},SE);
out=state.deliverableQA.outputs[D1];run({type:'approve_qa_output',outputId:D1,itemVersion:out.version,declaration:'Personally approved output'},AP);
assert.equal(state.deliverableQA.outputs[D1].status,'approved');assert.notEqual(state.deliverableQA.outputs[D2].status,'approved');
assert.ok(gateBlockers(state,'GF',now,null,actor(PM)).some(b=>b.includes('Synthetic output 2')));
out=state.deliverableQA.outputs[D1];run({type:'revise_qa_output',outputId:D1,itemVersion:out.version,reason:'Material client change'});
assert.notEqual(state.deliverableQA.outputs[D1].status,'approved');assert.ok(state.deliverableQA.outputs[D1].history.length);assert.ok(state.deliverableQA.outputs[D1].evidence.length);assert.equal(state.gates.GF.status,'not_started');
const originalPlanVersion=state.deliverableQA.version;run(generate({reason:'Reviewed change in scope'}));assert.equal(state.deliverableQA.version,originalPlanVersion+1);assert.ok(state.deliverableQA.history.some(h=>h.snapshot));assert.equal(state.deliverableQA.authorisation,null);
console.log(`Deliverable QA engine passed: ${library.services.length} services; ${library.components.length} source components; multiple instances/shared records; pending triggers; exact plan authorisation; current delegated independent components/outputs; revisions, snapshots, gate invalidation and immutable audit.`);

// Current authority is separate from the retained historical decision.
const current=structuredClone(state);
const target=Object.values(current.deliverableQA.components)[0];
target.status='approved';target.ownerId=PM;target.reviewerId=SE;target.approverId=AP;
const scoped={id:'current-fixture',projectId:PROJECT,delegateId:AP,scopes:[`qa-component:${target.id}`],effectiveFrom:'2026-12-01T00:00:00Z',expiresAt:'2027-01-01T00:00:00Z',acceptedAt:now};
current.delegations[scoped.id]=scoped;target.approval={version:target.version,actorId:AP,delegation:structuredClone(scoped)};
const {currentDeliverableApproval,deliverableQABlockers}=await import('../lib/qa/deliverables.mjs');
assert.ok(currentDeliverableApproval(current,target,`qa-component:${target.id}`,now,actor(PM)));
for (const patch of [{revokedAt:now},{expiresAt:now},{effectiveFrom:'2027-01-01T00:00:00Z'},{scopes:['qa-output:wrong']},{delegateId:SE},{acceptedAt:null}]) {
  current.delegations[scoped.id]={...scoped,...patch};
  assert.equal(currentDeliverableApproval(current,target,`qa-component:${target.id}`,now,actor(PM)),false);
  assert.ok(deliverableQABlockers(current,'GF',now,actor(PM)).some(b=>b.includes(target.definition.id)));
}
current.delegations[scoped.id]=scoped;
assert.equal(currentDeliverableApproval(current,target,`qa-component:${target.id}`,now,{...actor(PM),projectMemberIds:[PM,SE,ADMIN]}),false);
for (const type of ['MEMO','FFA','BDAR']) for (const decision of ['applicable','not_triggered']) {
  if(type==='BDAR' && decision==='not_triggered') continue;
  const fresh=createQAWorkspace(PROJECT);fresh.governance={...current.governance};
  const rows=[{id:D1,deliverable_type:type,title:'BAM scope fixture'}];
  const triggers=Object.fromEntries(library.triggers.map(t=>[t.id,{decision:'not_triggered',reason:'Reviewed scope fixture'}]));
  triggers.bam={decision,reason:'Documented standalone BAM-C scope'};
  if(type==='BDAR')triggers.accredited_assessor={decision:'applicable',reason:'Required BDAR accredited assessor'};
  const generated=applyQAAction(fresh,{type:'generate_deliverable_qa',mappings:[{id:D1,type}],triggerDecisions:triggers},{...actor(PM),deliverables:rows},now).newState;
  const family=Object.values(generated.deliverableQA.components).filter(c=>c.definition.sourceLines[0]>=677 && c.definition.sourceLines[0]<=716);
  assert.equal(family.length,decision==='applicable'?14:0,`${type} ${decision} BAM-C family`);
  assert.ok(family.every(c=>c.deliverableIds.includes(D1)));
}
console.log('Audit QA invariants passed: exact current authority, expired/revoked/future/wrong-scope/unaccepted decisions, active component members and cross-service BAM-C.');
