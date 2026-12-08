"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import styles from "./GeneralEcologicalSwmsForm.module.css";
import brandStyles from "./GeneralEcologicalSwmsBrand.module.css";
import SignaturePad from "./SignaturePad";
import {
  GENERAL_ECOLOGICAL_SWMS_TREE, GENERAL_ECOLOGICAL_SWMS_MANIFEST,
  GENERAL_ECOLOGICAL_SWMS_LOGO_DATA_URL, GENERAL_ECOLOGICAL_SWMS_HIGH_RISK,
  GENERAL_ECOLOGICAL_SWMS_HEADER_HTML, GENERAL_ECOLOGICAL_SWMS_FOOTER_HTML,
  createBlankGeneralEcologicalSwmsDetails, normaliseGeneralEcologicalSwmsDetails,
  buildGeneralEcologicalSwmsHtml, escapeGeneralEcologicalSwmsHtml, isGeneralEcologicalSwmsDate,
  FLORA_SWMS_ACTIVITY_ID, FLORA_SWMS_ACTIVITY_TITLE, FLORA_SWMS_ACTIVITY_ROWS,
} from "../lib/generalEcologicalSwmsTemplate";

const corporateIdentity = "Ecology Consulting Pty Ltd | ecologyconsulting.au | ABN 68 647 633 163";
const corporateOffices = "34 Atchison St, Wollongong NSW 2500 | 42 Goulburn St, Crookwell NSW 2583 | 473 Townsend St, Albury NSW 2640";
const headerStyle = {display:'flex',alignItems:'center',justifyContent:'space-between',gap:'12px',borderBottom:'2px solid #2f7d3f',background:'#f4f7f2',padding:'7px 10px',marginBottom:'2px'};
const footerStyle = {display:'flex',flexWrap:'wrap',justifyContent:'space-between',gap:'3px 12px',borderTop:'1px solid #aebeb2',paddingTop:'5px',fontSize:'8.5px',color:'#385723'};

// The exporter already supplies an offline, validated logo and escapes record data.
// Decorate only its known, static branding fragments; leave the document body intact.
const brandGeneralSwmsHtml = (details, options) => {
  const logo = GENERAL_ECOLOGICAL_SWMS_LOGO_DATA_URL;
  const header = GENERAL_ECOLOGICAL_SWMS_HEADER_HTML.replaceAll('__GENERAL_SWMS_LOGO__', logo);
  const footer = GENERAL_ECOLOGICAL_SWMS_FOOTER_HTML.replaceAll('__GENERAL_SWMS_LOGO__', logo);
  const identity = escapeGeneralEcologicalSwmsHtml(corporateIdentity);
  const offices = escapeGeneralEcologicalSwmsHtml(corporateOffices);
  const brandedHeader = header
    .replace('display:flex;align-items:center;justify-content:space-between;border-bottom:2px solid #2f7d3f;padding:4px 0 6px;margin-bottom:2px', 'display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:2px solid #2f7d3f;background:#f4f7f2;padding:7px 10px;margin-bottom:2px')
    .replace('style="height:26px"', 'style="height:30px;max-width:40%;object-fit:contain"')
    .replace('<div style="text-align:right;font-size:8.5px;color:#5b6b76;line-height:1.3">', `<div style="text-align:right;font-size:8.5px;color:#5b6b76;line-height:1.3"><div style="font-weight:700;color:#385723;margin-bottom:2px">${identity}</div>`);
  const brandedFooter = footer
    .replace('display:flex;justify-content:space-between;border-top:1px solid #cdd5db;padding-top:5px;font-size:8px;color:#82909b', 'display:flex;flex-wrap:wrap;justify-content:space-between;gap:3px 12px;border-top:1px solid #aebeb2;padding-top:5px;font-size:8.5px;color:#385723')
    .replace('<span>Ecology Consulting Pty Ltd', `<span style="flex-basis:100%;font-weight:700">${offices}</span>\n<span>Ecology Consulting Pty Ltd`);
  const coverLogo = `<img alt="Ecology Consulting" src="${logo}" style="height:64px;display:block;margin:0 auto 10px"/>`;
  return buildGeneralEcologicalSwmsHtml(details, options)
    .replace(header, brandedHeader)
    .replace(footer, brandedFooter)
    .replace(coverLogo, '')
    .replace('<div style="text-align:center;padding:52px 0 6px">', '<div style="text-align:center;padding:18px 0 6px">');
};

const styleObject = value => Object.fromEntries(String(value || "").split(";").filter(Boolean).map(part => {
  const index = part.indexOf(":");
  return [part.slice(0,index).trim().replace(/-([a-z])/g,(_,c) => c.toUpperCase()), part.slice(index+1).trim()];
}));
const attrsToProps = attrs => Object.fromEntries(Object.entries(attrs).filter(([k]) => !k.startsWith("on")).map(([k,v]) => [
  ({class:"className",colspan:"colSpan",rowspan:"rowSpan"})[k] || k,
  k === "style" ? styleObject(v) : Array.isArray(v) ? v.join(" ") : v,
]));

const DRAFT_TTL_MS = 8 * 60 * 60 * 1000;
const draftKey = userId => userId ? `ecology-consulting:general-swms:v2:${encodeURIComponent(userId)}` : null;

export default function GeneralEcologicalSwmsForm({
  authFetch, defaultName = "", userId = "", initialDetails, controlledDates = {}, onBack,
  onSubmitted, onToast,
  onSubmitDetails, onOpenControlledSource,
}) {
  const [form,setForm] = useState(() => initialDetails
    ? normaliseGeneralEcologicalSwmsDetails(initialDetails).details
    : createBlankGeneralEcologicalSwmsDetails(defaultName));
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [submitted,setSubmitted] = useState(false);
  const [loadedUser,setLoadedUser] = useState(null);
  const [draftEpoch,setDraftEpoch] = useState(0);
  const createdAt = useRef(Date.now());
  const submissionLock = useRef(false);
  const pendingPayload = useRef(null);
  const signatureRevision = useRef(0);
  const activeUser = useRef(userId);
  useEffect(() => {
    activeUser.current=userId;
    const key=draftKey(userId);
    let restored=initialDetails ? normaliseGeneralEcologicalSwmsDetails(initialDetails).details : createBlankGeneralEcologicalSwmsDetails(defaultName);
    createdAt.current=Date.now();
    if(key && !initialDetails) {
      try {
        const saved=JSON.parse(window.sessionStorage.getItem(key) || 'null');
        if(saved && Number.isFinite(saved.createdAt) && saved.createdAt<=Date.now() && Date.now()-saved.createdAt<DRAFT_TTL_MS && saved.details?.templateVersion===2 && saved.details?.documentCode==='EC-SWMS00') {
          restored=normaliseGeneralEcologicalSwmsDetails(saved.details).details;
          createdAt.current=saved.createdAt;
        } else window.sessionStorage.removeItem(key);
      } catch { try { window.sessionStorage.removeItem(key); } catch {} }
    }
    pendingPayload.current=null; submissionLock.current=false; signatureRevision.current++;
    setForm(restored); setSubmitted(false); setBusy(false); setError(''); setMessage(''); setLoadedUser(userId); setDraftEpoch(n=>n+1);
  }, [userId]); // One draft identity per authenticated user, never shared localStorage.
  useEffect(() => {
    const key=draftKey(userId);
    if(!key || loadedUser!==userId || submitted) return;
    try {
      if(Date.now()-createdAt.current>=DRAFT_TTL_MS) window.sessionStorage.removeItem(key);
      else window.sessionStorage.setItem(key,JSON.stringify({createdAt:createdAt.current,details:form}));
    } catch {}
  }, [form,userId,loadedUser,submitted]);
  useEffect(() => {
    const key=draftKey(userId); if(!key || loadedUser!==userId) return;
    const timer=window.setTimeout(()=>{try { window.sessionStorage.removeItem(key); } catch {}},Math.max(0,DRAFT_TTL_MS-(Date.now()-createdAt.current)));
    return ()=>window.clearTimeout(timer);
  }, [userId,loadedUser]);
  const openSource = async code => {
    if(onOpenControlledSource) return onOpenControlledSource(code);
    if(!authFetch) return;
    try {
      const response=await authFetch('GET',`/api/governance-source?key=${encodeURIComponent(code)}`);
      if(!response.ok) throw new Error('The controlled SWMS could not be opened.');
      const url=URL.createObjectURL(await response.blob());
      window.open(url,'_blank','noopener,noreferrer');
      window.setTimeout(()=>URL.revokeObjectURL(url),60000);
    } catch(e) { setError(e.message || 'The controlled SWMS could not be opened.'); }
  };
  const checked = useMemo(() => normaliseGeneralEcologicalSwmsDetails(form,{controlledDates}),[form,controlledDates]);
  const edit = change => {
    if(submissionLock.current || submitted) return;
    pendingPayload.current=null;
    setForm(current=>({...change(current),signedAt:''}));
  };
  const set = (key,value) => edit(current => ({...current,[key]:value}));
  const setTeam = (index,key,value) => edit(current => ({...current,team:current.team.map((member,i) => i === index ? {...member,[key]:value}:member)}));
  const captureSignature = (index,value) => {
    if(!value) { setTeam(index,'signature',''); return; }
    // Existing SignaturePad can emit a transparent PNG after a tap without a
    // stroke. Require visible dark pixels instead of treating that as a signature.
    const image=new Image();
    const signatureUser=userId;
    const revision=signatureRevision.current;
    image.onload=()=>{
      if(activeUser.current!==signatureUser || signatureRevision.current!==revision) return;
      const canvas=document.createElement('canvas'); canvas.width=image.width; canvas.height=image.height;
      const ctx=canvas.getContext('2d'); ctx.drawImage(image,0,0);
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
      let ink=0;
      for(let i=0;i<pixels.length;i+=4) if(pixels[i+3]>40 && pixels[i]+pixels[i+1]+pixels[i+2]<600) ink++;
      setTeam(index,'signature',ink>=12 ? value:'');
      if(ink<12) setError(`Draw a visible signature in crew row ${index+1}; an empty tap is not a signature.`);
    };
    image.onerror=()=>{ if(activeUser.current===signatureUser && signatureRevision.current===revision) setTeam(index,'signature',''); }; image.src=value;
  };
  const setFlag = (group,id,value) => edit(current => ({...current,[group]:{...current[group],[id]:value}}));
  const setRisk = (id,answer,isChecked) => edit(current => ({
    ...current, highRisk:{...current.highRisk,[id]:isChecked ? answer === "yes":false},
    highRiskAssessed:{...current.highRiskAssessed,[id]:isChecked},
  }));
  const field = (key,path) => {
    if(key === "documentReleaseDate" || key === "nextReview") return <span key={path} aria-label={`${key}: controlled by administration`}>
      {isGeneralEcologicalSwmsDate(controlledDates[key]) ? controlledDates[key]:"\u00a0"}
    </span>;
    if(key === "workplace") return <div className="gswms__identity" key={path}>
      {[['project','Project','text'],['site','Site / work area','text'],['jobNumber','Job number','text'],['date','Work date','date']].map(([id,label,type]) => <label key={id}>{label}<input type={type} value={form[id]} onChange={e=>set(id,e.target.value)} maxLength={id==='site'?1000:id==='project'?240:id==='jobNumber'?120:10} /></label>)}
    </div>;
    const parts=key.split('.');
    if(parts[0] === 'team') {
      const i=Number(parts[1]), prop=parts[2], member=form.team[i];
      if(prop === 'signature' && submitted) return member.signature ? <img key={path} src={member.signature} alt={`Crew row ${i+1} recorded signature`} style={{maxWidth:'100%',height:80,objectFit:'contain'}} /> : <span key={path} />;
      if(prop === 'signature') return <SignaturePad key={`${path}.${draftEpoch}`} label={`Crew row ${i+1} signature`} value={member.signature} onChange={value=>captureSignature(i,value)} />;
      return <input key={path} aria-label={`Crew row ${i+1} ${prop}`} type={prop==='date'?'date':'text'} value={member[prop]} onChange={e=>setTeam(i,prop,e.target.value)} maxLength={prop==='date'?10:120} />;
    }
    return <input key={path} aria-label={key==='client'?'Client / Principal Contractor':'Field work duration'} value={form[key]} onChange={e=>set(key,e.target.value)} maxLength={240} />;
  };
  function render(node,path='root') {
    if(typeof node === 'string') return node;
    if(node.attrs['data-field']) return field(node.attrs['data-field'],path);
    if(node.attrs['data-check']) {
      const [group,id]=node.attrs['data-check'].split('.');
      const sourceLabel=GENERAL_ECOLOGICAL_SWMS_MANIFEST.checkboxes.find(x=>x.group===group && x.id===id)?.label || id;
      return <input key={path} type="checkbox" aria-label={sourceLabel} checked={form[group][id]===true} onChange={e=>setFlag(group,id,e.target.checked)} />;
    }
    if(node.attrs['data-risk']) {
      const [id,answer]=node.attrs['data-risk'].split('.');
      const category=GENERAL_ECOLOGICAL_SWMS_HIGH_RISK.find(x=>x.id===id);
      return <input key={path} type="checkbox" aria-label={`${category.label}: ${answer}`} checked={form.highRiskAssessed[id] && (answer==='yes'?form.highRisk[id]:!form.highRisk[id])} onChange={e=>setRisk(id,answer,e.target.checked)} />;
    }
    const props={...attrsToProps(node.attrs),key:path};
    if(node.tag === 'img') {
      // The existing top-left masthead logo replaces the redundant cover logo.
      if(node.attrs.style === 'height:64px;display:block;margin:0 auto 10px') return null;
      props.src=GENERAL_ECOLOGICAL_SWMS_LOGO_DATA_URL;
      if(node.attrs.style === 'height:26px') props.style={height:30,maxWidth:'40%',objectFit:'contain'};
      return React.createElement('img',props);
    }
    if(node.attrs.style === 'text-align:center;padding:52px 0 6px') props.style={textAlign:'center',padding:'18px 0 6px'};
    const isPaper=node.tag === 'article' && node.attrs.class === 'gswms__paper';
    const footer=isPaper && node.children.find(child=>typeof child === 'object' && child.attrs.class === 'gswms__document-footer');
    const nodes=footer ? [...node.children.filter(child=>child!==footer),footer] : node.children;
    const children=nodes.map((child,i)=>render(child,`${path}.${i}`));
    if(node.attrs.class === 'gswms__document-header') {
      const logoIndex=node.children.findIndex(child=>typeof child === 'object' && child.tag === 'img');
      const titleIndex=node.children.findIndex(child=>typeof child === 'object' && child.tag === 'div');
      return <div {...props} style={headerStyle}>{children[logoIndex]}<div style={{textAlign:'right'}}><div style={{fontSize:'8.5px',fontWeight:700,color:'#385723',marginBottom:2}}>{corporateIdentity}</div>{children[titleIndex]}</div></div>;
    }
    if(node.attrs.class === 'gswms__document-footer') return <div {...props} style={footerStyle}><span style={{flexBasis:'100%',fontWeight:700}}>{corporateOffices}</span>{children}</div>;
    // Source table 10 is the exact five-column 19-category register. Add source
    // opening actions only in its existing EC SWMS cell, never editable controls text.
    if(node.tag==='tr' && node.children.some(child=>typeof child==='object' && child.tag==='td' && child.children.some(x=>typeof x==='string' && /^\d{2}$/.test(x)))) {
      const tds=node.children.filter(x=>typeof x==='object' && x.tag==='td');
      if(tds.length===5) {
        const ident='hrcw'+tds[0].children.find(x=>typeof x==='string');
        const category=GENERAL_ECOLOGICAL_SWMS_HIGH_RISK.find(x=>x.id===ident);
        if(category && form.highRiskAssessed[ident] && form.highRisk[ident]) {
          const sourceIndex=node.children.indexOf(tds[3]);
          const sourceNode=tds[3];
          children[sourceIndex]=React.createElement('td',{...attrsToProps(sourceNode.attrs),key:`${path}.source`},
            sourceNode.children.map((child,i)=>render(child,`${path}.source.${i}`)),
            <div className="gswms__source-links" key="links">{category.documentCodes.length
              ? category.documentCodes.map(code=><button type="button" key={code} disabled={!onOpenControlledSource && !authFetch} onClick={()=>openSource(code)}>Open controlled {code}</button>)
              : <span>Stop: follow the source instruction for categories without an EC SWMS.</span>}</div>);
        }
      }
    }
    return React.createElement(node.tag,props,...children);
  }
  const complete = () => {
    const result=normaliseGeneralEcologicalSwmsDetails(form,{controlledDates});
    if(result.errors.length) { setError(result.errors.join(' ')); return null; }
    setError(''); return result.details;
  };
  const openPrint = async details => {
    const popup=window.open('', '_blank');
    if(!popup) { setError('Allow pop-ups to open the isolated landscape print document.'); return; }
    popup.opener=null;
    popup.document.open(); popup.document.write(brandGeneralSwmsHtml(details,{controlledDates})); popup.document.close();
    await Promise.all(Array.from(popup.document.images).map(img => img.complete ? Promise.resolve() : new Promise(resolve=>{img.onload=resolve;img.onerror=resolve;})));
    if(popup.document.fonts?.ready) await popup.document.fonts.ready;
    popup.focus(); popup.print();
  };
  const printLandscape = () => {
    const details=complete(); if(details) openPrint(details);
  };
  const printBlank = () => {
    const blank=createBlankGeneralEcologicalSwmsDetails();
    blank.team=blank.team.map(() => ({name:'',role:'',signature:'',date:''}));
    if(form.activityId === FLORA_SWMS_ACTIVITY_ID) blank.activityId=FLORA_SWMS_ACTIVITY_ID;
    setError('');
    openPrint(blank);
  };
  const selectActivity = value => {
    if(form.team.some(member => member.signature) && !window.confirm('Changing the activity invalidates existing crew signatures. Continue and ask the crew to sign again?')) return;
    signatureRevision.current++;
    edit(current => ({...current, activityId:value || undefined, team:current.team.map(member => member.signature ? {...member,signature:'',date:''} : member)}));
    setDraftEpoch(epoch => epoch + 1);
  };
  const downloadHtml = () => {
    const details=complete(); if(!details) return;
    const url=URL.createObjectURL(new Blob([brandGeneralSwmsHtml(details,{controlledDates})],{type:'text/html;charset=utf-8'}));
    const link=document.createElement('a'); link.href=url; link.download='EC-SWMS00-completed.html'; link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),60000);
  };
  const submit = async () => {
    const details=complete(); if(!details || (!onSubmitDetails && !authFetch) || busy || submitted || submissionLock.current) return;
    submissionLock.current=true; setBusy(true);
    const candidate={...details,signedAt:''};
    const unchanged=pendingPayload.current && JSON.stringify({...pendingPayload.current,signedAt:''})===JSON.stringify(candidate);
    const payload=unchanged ? pendingPayload.current : {...details,signedAt:details.signedAt || new Date().toISOString()};
    const submittingUser=userId;
    pendingPayload.current=payload;
    // Persist the timestamp before the network request so a lost response or
    // browser refresh retries the exact same signed record, not a duplicate.
    setForm(payload);
    try { const key=draftKey(userId); if(key) window.sessionStorage.setItem(key,JSON.stringify({createdAt:createdAt.current,details:payload})); } catch {}
    try {
      let data;
      if(onSubmitDetails) data=await onSubmitDetails(payload);
      else {
        const response=await authFetch('POST','/api/whs-forms',{
          form_type:'ecological_field_swms',title:`General ecological survey work — ${payload.project}`,
          site:payload.site,form_date:payload.date,details:payload,
        });
        data=await response.json();
        if(!response.ok) throw new Error(data.error || 'The SWMS could not be submitted.');
      }
      if(activeUser.current!==submittingUser) return;
      setForm(payload); setSubmitted(true);
      try { const key=draftKey(userId); if(key) window.sessionStorage.removeItem(key); } catch {}
      const notice=data?.duplicate ? 'This SWMS was already submitted. The existing record has been retained. You can still print or export this report.' : 'SWMS submitted. Your completed report remains here for printing or export.';
      setMessage(notice); onToast?.(notice);
      try { await onSubmitted?.(); } catch { setMessage(notice+' History refresh failed; please refresh history separately.'); }
    } catch(e) { if(activeUser.current===submittingUser) setError(e?.message || 'Submission failed.'); }
    finally { if(activeUser.current===submittingUser) { submissionLock.current=false; setBusy(false); } }
  };
  return <section className={`${styles.root} ${brandStyles.root} gswms`}>
    {/* @page must not affect the app's other forms; it is emitted only by the isolated exporter. */}
    <div className="gswms__toolbar"><button type="button" onClick={onBack}>Back to forms</button><button type="button" onClick={printBlank}>Print / Save blank PDF</button><button type="button" onClick={printLandscape}>Print / Save completed PDF</button><button type="button" onClick={downloadHtml}>Download completed HTML</button><button type="button" disabled={(!onSubmitDetails && !authFetch) || busy || submitted} onClick={submit}>{busy?'Submitting…':submitted?'Submitted':'Submit completed SWMS'}</button></div>
    <label className="gswms__activity-select">Activity addendum <select value={form.activityId || ''} disabled={busy || submitted} onChange={event => selectActivity(event.target.value)}><option value="">General ecological survey work only</option><option value={FLORA_SWMS_ACTIVITY_ID}>{FLORA_SWMS_ACTIVITY_TITLE}</option></select></label>
    <p className="gswms__notice">The blank copy excludes your entries and signatures; it includes the selected activity addendum. Changing the activity invalidates existing crew signatures and their signing dates. Drawn signatures are required for every listed worker, including a Field Lead. Select Yes or No in all 19 applicability rows. A tick is not authorisation to undertake high risk work. For PDF: choose Save as PDF, A4, Landscape, background graphics on, and browser headers/footers off.</p>
    <p className={brandStyles.scrollHint}>On smaller screens, scroll horizontally to see the full SWMS table.</p>
    {error ? <p className="gswms__error" role="alert">{error}</p>:null}
    {message ? <p className="gswms__notice" role="status">{message}</p>:null}
    <div className="gswms__viewport"><fieldset className={styles.sheetFieldset} disabled={submitted || busy} style={busy?{pointerEvents:'none'}:undefined}>{render(GENERAL_ECOLOGICAL_SWMS_TREE)}{form.activityId === FLORA_SWMS_ACTIVITY_ID && <section className="gswms__paper gswms__activity"><h2>Activity addendum — {FLORA_SWMS_ACTIVITY_TITLE}</h2><p>Apply these measures alongside the base SWMS and all applicable task-specific controls. Where requirements differ, follow the stricter applicable control. Assess and brief the site-specific risks before work.</p><table><thead><tr><th>Activity</th><th>Hazard</th><th>Risk</th><th>Control Measures</th></tr></thead><tbody>{FLORA_SWMS_ACTIVITY_ROWS.map(row=><tr key={row[0]}>{row.map((cell,index)=><td key={index}>{cell}</td>)}</tr>)}</tbody></table></section>}</fieldset></div>
    {checked.warnings.length ? <div className="gswms__notice">{checked.warnings.map(w=><p key={w}>{w}</p>)}</div>:null}
  </section>;
}
