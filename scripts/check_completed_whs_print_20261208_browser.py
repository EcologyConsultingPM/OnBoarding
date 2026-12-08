#!/usr/bin/env python3
"""Offline real-component test; isolated Next fixture, fake APIs, no credentials or writes."""
import base64, io, json, os, shutil, socket, subprocess, tempfile, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image, ImageDraw

REPO = Path(__file__).resolve().parents[1]
canvas=Image.new('RGB',(160,60),'white'); ImageDraw.Draw(canvas).line([(5,50),(35,8),(60,46),(100,10),(150,45)],fill='black',width=3)
buffer=io.BytesIO();canvas.save(buffer,format='PNG'); PNG='data:image/png;base64,'+base64.b64encode(buffer.getvalue()).decode()
TYPES = ['daily_risk_assessment','office_risk_assessment','injury_incident','near_miss','site_erp','journey_plan','pre_mobilisation','toolbox_talk','hazard_report','job_safety_analysis','first_aid_kit','ecological_field_swms','legacy_unknown']
forms=[]
for i,t in enumerate(TYPES):
    details={'comment':f'COMMENT_SENTINEL_{i}', 'conditional':{'notApplicable':False,'zero':0,'multi':'FIRST_LINE\nSECOND_LINE'}, 'rows':[{'check':'FIRST_CHECK','answer':'no','comment':'FIRST_ACTION'}, {'check':'SECOND_CHECK','answer':'yes','extraLater':'LATER_ROW_FIELD','nested':{'note':'DEEP_NESTED_VALUE'}}], 'signature':PNG}
    if t=='office_risk_assessment': details.update({'version':2,'checks':{'A1':{'injuryRisk':'yes','actionRequired':'no','notes':'OFFICE_NOTE'}}})
    if t=='pre_mobilisation': details.update({'documentRevision':4,'checks':[{'id':'V1','outcome':'fail','action':'VEHICLE_ACTION'}], 'biologicalChecks':[{'id':'B1','outcome':'no','action':'BIO_ACTION'}], 'approval':{'failedItemsAction':'OFFICE_ACTION','signature':PNG}})
    if t=='site_erp': details.update({'hospitalDirectionsImage':PNG,'hospitalDirections':'TURN LEFT'})
    if t=='daily_risk_assessment': details['longNarrative']='Long recorded sentence. '*700+'LAST_LONG_NARRATIVE_SENTINEL'
    forms.append({'id':f'form-{i}','form_type':t,'title':f'Fixture {t}','author':'author@example.test','site':'FIXTURE_SITE','form_date':'2026-12-08','created_at':'2026-12-08T00:00:00Z','updated_at':'2026-12-08T00:00:00Z','status':'submitted','notifiable_flag':False,'review_note':'REVIEW_NOTE','details':details})
monitor={'summary':{'totalDrafts':1,'totalTalks':1,'totalIncidents':1,'totalFirstAid':1,'awaitingReview':4},'byStatus':{'drafts':{},'talks':{},'incidents':{}},'people':[],'firstAid':[{'id':'00000000-0000-0000-0000-000000000001','checked_by_name':'Kit Checker','check_date':'2026-12-08'}],'firstAidUnavailable':False,'awaiting':[{'id':'00000000-0000-0000-0000-000000000001','kind':'First aid kit check','title':'Restock','author':'Kit Checker','updated_at':'2026-12-08'}, {'id':'00000000-0000-0000-0000-000000000002','kind':'Incident report','title':'Incident queue','author':'Worker','updated_at':'2026-12-08'}, {'id':'00000000-0000-0000-0000-000000000003','kind':'SWMS draft','title':'Draft queue','author':'Worker','updated_at':'2026-12-08'}, {'id':'00000000-0000-0000-0000-000000000004','kind':'Toolbox talk','title':'Talk queue','author':'Worker','updated_at':'2026-12-08'}]}
compliance={'byForm':{},'reviewStatus':{},'failedByCat':{},'openActions':[],'auditByForm':{'form-0':{'outcome':'pass','corrective_status':'closed'}},'overall':None,'passed':1,'failed':0,'totals':{'audited':1,'submitted':len(forms),'awaiting':len(forms)-1,'failedChecks':0},'medianReviewHours':None}

with tempfile.TemporaryDirectory(prefix='ec-completed-whs-test-') as temp:
    root=Path(temp); shutil.copytree(REPO/'components',root/'components'); shutil.copytree(REPO/'lib',root/'lib')
    (root/'lib'/'AuthProvider.js').write_text('const session={access_token:"fixture-admin"}; export function useAuth(){return {session};}')
    (root/'node_modules').symlink_to(REPO/'node_modules',target_is_directory=True)
    (root/'app').mkdir(); (root/'package.json').write_text('{"private":true,"scripts":{"dev":"next dev"},"dependencies":{"next":"14.2.35","react":"18.3.1","react-dom":"18.3.1"}}')
    (root/'app'/'layout.js').write_text('export default function Layout({children}){return <html><body><div id="PORTAL_PRIVATE_SENTINEL">OTHER PORTAL CONTENT</div>{children}</body></html>}')
    (root/'app'/'page.js').write_text('''"use client";
import AdminWhsMonitor from "../components/AdminWhsMonitor";
import {createBlankGeneralEcologicalSwmsDetails} from "../lib/generalEcologicalSwmsTemplate";
if (typeof window !== "undefined") window.makeFixtureSWMS=(signature)=>{const d=createBlankGeneralEcologicalSwmsDetails("Fixture Lead","2026-12-08"); Object.assign(d,{project:"CANONICAL_PROJECT",site:"CANONICAL_SITE",fieldDuration:"One day",activityId:"flora-vegetation-weed-assessments-v1"}); Object.assign(d.team[0],{signature,date:"2026-12-08"}); Object.keys(d.highRiskAssessed).forEach(k=>d.highRiskAssessed[k]=true); d.legacyExtra={note:"SWMS_EXTRA_STORED_FIELD"}; return d;};
export default function Page(){return <AdminWhsMonitor/>}''')
    s=socket.socket();s.bind(('127.0.0.1',0));port=s.getsockname()[1];s.close();url=f'http://127.0.0.1:{port}/'
    log=open(root/'server.log','w+');process=subprocess.Popen([str(root/'node_modules/.bin/next'),'dev','-p',str(port)],cwd=root,stdout=log,stderr=subprocess.STDOUT,env={**os.environ,'NEXT_TELEMETRY_DISABLED':'1'})
    try:
        for _ in range(120):
            if process.poll() is not None: raise RuntimeError('fixture stopped')
            try: urllib.request.urlopen(url,timeout=1).read();break
            except Exception: time.sleep(.5)
        else: raise RuntimeError('fixture did not start')
        with sync_playwright() as p:
            # Playwright expressions need eval, which the print CSP rightly
            # forbids. Bypass it in this synthetic browser only and assert
            # that the rendered production HTML still contains the CSP.
            browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);ctx=browser.new_context(viewport={'width':1600,'height':1000},bypass_csp=True)
            ctx.add_init_script('window.print=()=>{window.__printed=true}')
            calls=[]
            def intercept(route):
                req=route.request; calls.append((req.method,req.url,req.post_data))
                if not req.url.startswith(url): return route.abort()
                if '/api/' not in req.url: return route.continue_()
                if req.method!='GET': return route.fulfill(status=500,body='unexpected write')
                if '/api/whs-monitor/record?' in req.url:
                    if 'kind=first_aid' in req.url: rec={'form_type':'first_aid_check','title':'First aid kit check','details':{'selected_kits':[{'kit':'A','items':[{'ref':'A1','ok':False,'qty_in_kit':'2'}]}],'restock_register':[{'item_ref':'A1','action':'restock ordered'}],'usage_notes':'KIT_NOTES','signature':PNG}}
                    elif 'kind=incident' in req.url: rec={'form_type':'incident_report','title':'Incident report','details':{'witnesses':[{'statement':'WITNESS_STATEMENT'}]}}
                    else: rec={'form_type':'whs_draft','title':'Draft awaiting review','details':{'risk_rows':[{'description':'DRAFT_RISK','proposed_controls':'DRAFT_CONTROL'}]}}
                    return route.fulfill(status=200,content_type='application/json',body=json.dumps({'record':rec}))
                if '/api/whs-monitor' in req.url: payload=monitor
                elif '/api/whs-compliance' in req.url: payload=compliance
                elif '/api/whs-forms' in req.url: payload={'forms':forms}
                else: return route.fulfill(status=404,body='unknown')
                return route.fulfill(status=200,content_type='application/json',body=json.dumps(payload))
            ctx.route('**/*',intercept);page=ctx.new_page();errors=[];page.on('pageerror',lambda e: errors.append(str(e)))
            page.goto(url,wait_until='networkidle',timeout=60000)
            page.get_by_text('Submitted forms register').wait_for()
            swms=page.evaluate('(signature)=>window.makeFixtureSWMS(signature)', PNG)
            forms.append({'id':'form-canonical','form_type':'ecological_field_swms','title':'Fixture canonical_swms','status':'submitted','created_at':'2026-12-08T00:00:00Z','details':swms})
            page.reload(wait_until='networkidle'); page.get_by_text('Submitted forms register').wait_for()
            assert page.locator('.wcd-reg-row').count()==len(TYPES)+1
            def open_print(button):
                with page.expect_popup(timeout=15000) as event: button.click()
                pop=event.value;pop.wait_for_function('window.__printed===true',timeout=30000);pop.emulate_media(media='print');return pop
            for i,t in enumerate(TYPES):
                row=page.locator('.wcd-reg-row').filter(has_text=f'Fixture {t}')
                assert row.count()==1,t
                pop=open_print(row.get_by_role('button',name='Print / Save PDF'))
                assert pop.locator('meta[http-equiv="Content-Security-Policy"]').count()==1
                txt=pop.locator('body').inner_text()
                for part in [f'COMMENT_SENTINEL_{i}','FIRST_ACTION','SECOND_CHECK','LATER_ROW_FIELD','DEEP_NESTED_VALUE','No (false)','SECOND_LINE','REVIEW_NOTE']:
                    assert part in txt,(t,part)
                assert 'OTHER PORTAL CONTENT' not in txt and 'Fixture journey_plan' not in txt if t!='journey_plan' else 'OTHER PORTAL CONTENT' not in txt
                assert pop.locator('img[alt="Stored image or signature"]').count()>=1
                if t=='office_risk_assessment': assert 'Monitors at correct height' in txt and 'OFFICE_NOTE' in txt
                if t=='pre_mobilisation': assert 'Sufficient fuel' in txt and 'BIO_ACTION' in txt and 'Site information and client hazard information reviewed' in txt
                if t=='site_erp': assert 'TURN LEFT' in txt and pop.locator('img[alt="Stored image or signature"]').count()>=2
                if t=='ecological_field_swms': assert 'Controlled source template unavailable' in txt
                if t in ['daily_risk_assessment','office_risk_assessment','pre_mobilisation','site_erp']:
                    out=root/f'{t}.pdf';pop.pdf(path=str(out),format='A4',print_background=True)
                    extracted=subprocess.check_output(['pdftotext','-layout',str(out),'-'],text=True)
                    for part in [f'COMMENT_SENTINEL_{i}','LATER_ROW_FIELD','DEEP_NESTED_VALUE']:
                        assert part in extracted,(t,part)
                    if t=='daily_risk_assessment': assert 'LAST_LONG_NARRATIVE_SENTINEL' in extracted
                pop.close()
            pop=open_print(page.locator('.wcd-reg-row').filter(has_text='Fixture canonical_swms').get_by_role('button',name='Print / Save PDF'))
            assert pop.locator('meta[name="ec-swms-template-hash"]').count()==1
            text=pop.locator('body').inner_text()
            for part in ['CANONICAL_PROJECT','Flora, vegetation and weed assessments','SWMS_EXTRA_STORED_FIELD']: assert part in text,part
            assert pop.locator('.gswms__signature-value').count()==1
            out=root/'canonical-swms.pdf';pop.pdf(path=str(out),format='A4',landscape=True,print_background=True)
            extracted=subprocess.check_output(['pdftotext',str(out),'-'],text=True)
            for part in ['CANONICAL_PROJECT','SWMS_EXTRA_STORED_FIELD']: assert part in extracted,part
            pop.close()
            assert page.locator('.wcd-reg-row').first.get_by_role('button',name='Audited').is_disabled()
            for title,needle in [('Restock','KIT_NOTES'),('Incident queue','WITNESS_STATEMENT'),('Draft queue','DRAFT_CONTROL')]:
                row=page.locator('.wm-queue-row').filter(has_text=title);pop=open_print(row.get_by_role('button',name='Print / Save PDF'));assert needle in pop.locator('body').inner_text();pop.close()
            assert 'Full print unavailable' in page.locator('.wm-queue-row').filter(has_text='Talk queue').inner_text()
            forms.extend([
                {'id':'bad-svg','form_type':'site_erp','title':'Unsupported image fixture','status':'submitted','created_at':'2026-12-08','details':{'image':'data:image/svg+xml;base64,PHN2Zz4='}},
                {'id':'bad-raster','form_type':'site_erp','title':'Broken image fixture','status':'submitted','created_at':'2026-12-08','details':{'image':'data:image/png;base64,AAAA'}},
            ])
            page.reload(wait_until='networkidle');page.get_by_text('Submitted forms register').wait_for()
            for title,message in [('Unsupported image fixture','unsupported or invalid format'),('Broken image fixture','could not be loaded')]:
                row=page.locator('.wcd-reg-row').filter(has_text=title)
                with page.expect_popup(timeout=15000) as event: row.get_by_role('button',name='Print / Save PDF').click()
                pop=event.value;row.get_by_role('alert').wait_for();assert message in row.get_by_role('alert').inner_text();assert pop.is_closed()
            assert not [x for x in calls if x[0] not in ('GET','HEAD')],calls
            assert not errors,errors
            browser.close();print('PASS: 13 form types and canonical SWMS, already-audited record, nested/legacy/conditional data, signatures, long PDF extraction, monitor queue and no writes')
    except Exception:
        log.flush();print((root/'server.log').read_text()[-9000:]);raise
    finally:
        process.terminate()
        try: process.wait(timeout=10)
        except subprocess.TimeoutExpired: process.kill();process.wait()
        log.close()
