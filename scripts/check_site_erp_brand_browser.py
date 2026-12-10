#!/usr/bin/env python3
"""Synthetic offline ERP UI / PDF regression; writes inspection artefacts under /tmp only."""
import base64, io, json, os, shutil, socket, subprocess, tempfile, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image, ImageDraw

REPO = Path(__file__).resolve().parents[1]
OUT = Path(os.environ.get('ERP_TEST_OUTPUT', '/tmp/ec-erp-verification'))
OUT.mkdir(parents=True, exist_ok=True)
canvas = Image.new('RGB', (240, 90), 'white')
draw = ImageDraw.Draw(canvas); draw.line([(8,70),(50,12),(95,65),(155,16),(230,70)], fill='black', width=5)
buf = io.BytesIO(); canvas.save(buf, format='PNG'); PNG = 'data:image/png;base64,'+base64.b64encode(buf.getvalue()).decode()
with tempfile.TemporaryDirectory(prefix='ec-erp-brand-fixture-') as temp:
    root=Path(temp)
    for dirname in ('components','lib'): shutil.copytree(REPO/dirname,root/dirname)
    (root/'node_modules').symlink_to(REPO/'node_modules',target_is_directory=True)
    (root/'public'/'fonts').mkdir(parents=True);shutil.copytree(REPO/'public'/'fonts'/'site-erp',root/'public'/'fonts'/'site-erp')
    shutil.copy(REPO/'public'/'logo.png',root/'public'/'logo.png')
    shutil.copytree(REPO/'public'/'assets',root/'public'/'assets')
    (root/'lib'/'AuthProvider.js').write_text('export function useAuth(){return {session:{access_token:"fixture",user:{id:"fixture-user"}}};}')
    (root/'app').mkdir();shutil.copy(REPO/'app'/'globals.css',root/'app'/'globals.css')
    (root/'package.json').write_text('{"private":true,"scripts":{"dev":"next dev"},"dependencies":{"next":"14.2.35","react":"18.3.1","react-dom":"18.3.1"}}')
    (root/'app'/'layout.js').write_text('import "./globals.css";export default function Layout({children}){return <html lang="en"><body>{children}</body></html>}')
    (root/'app'/'page.js').write_text('''"use client";
import StaffForms from "../components/StaffForms";
import CompletedWhsPrintButton from "../components/CompletedWhsPrintButton";
import {FORM_SCHEMAS} from "../lib/formSchemas";
const png=PNG_REPLACE;
const details=Object.fromEntries(FORM_SCHEMAS.site_erp.sections.flatMap(s=>s.fields.map(([k,,t])=>[k,t==="checkbox"?false:(t==="signature"||t==="image")?png:`SYNTHETIC_${k}`])));
Object.assign(details,{project:"SYNTHETIC PROJECT",hospitalDirections:"<script>unsafe()</script> & TURN LEFT\\nNEXT LINE",datePrepared:"2026-12-10",legacy:{rows:[{note:"FIRST LEGACY ROW"},{note:"SECOND LEGACY ROW"}],flag:true,zero:0}, externalRef:"https://example.invalid/not-fetched.png"});
const record={form_type:"site_erp",id:"fixture-record",status:"submitted",created_at:"2026-12-10T10:00:00Z",title:"Synthetic ERP",details};
const bad={form_type:"site_erp",details:{hospitalRouteEvidence:"data:image/png;base64,AAAA"}};
const longRecord={form_type:"site_erp",details:{hospitalDirections:"LONG VALUE ".repeat(350)+"LAST_LONG_VALUE_SENTINEL"}};
export default function Page(){return <><div id="fixture-staff"><StaffForms/></div><div id="saved"><CompletedWhsPrintButton record={record}/></div><div id="bad"><CompletedWhsPrintButton record={bad}/></div><div id="long"><CompletedWhsPrintButton record={longRecord}/></div></>}
'''.replace('PNG_REPLACE',json.dumps(PNG)))
    sock=socket.socket();sock.bind(('127.0.0.1',0));port=sock.getsockname()[1];sock.close();url=f'http://127.0.0.1:{port}/'
    log=open(root/'server.log','w+')
    proc=subprocess.Popen([str(root/'node_modules/.bin/next'),'dev','-p',str(port)],cwd=root,stdout=log,stderr=subprocess.STDOUT,env={**os.environ,'NEXT_TELEMETRY_DISABLED':'1'})
    try:
        for _ in range(150):
            if proc.poll() is not None: raise RuntimeError('fixture stopped')
            try: urllib.request.urlopen(url,timeout=2).read();break
            except Exception: time.sleep(.5)
        else: raise RuntimeError('fixture did not start')
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
            ctx=browser.new_context(viewport={'width':1360,'height':1000})
            ctx.add_init_script('''window.print=()=>{window.__printed=true}; if (location.protocol.startsWith('http') && !localStorage.getItem('erp-fixture-seeded')) { localStorage.setItem('erp-fixture-seeded','yes'); localStorage.setItem('ec-whs-forms-theme','dark'); localStorage.setItem('ecology-consulting:whs-form:fixture-user:site_erp',JSON.stringify({savedAt:Date.now(),form:{project:'SECRET_DRAFT_PROJECT',client:'SECRET_USER'}})); }''')
            requests=[]
            def route_request(route):
                req=route.request;requests.append((req.method,req.url))
                if not req.url.startswith(url): return route.abort()
                if '/api/' not in req.url: return route.continue_()
                if req.method!='GET': return route.fulfill(status=500,body='unexpected write')
                if '/api/whs-forms' in req.url: return route.fulfill(status=200,content_type='application/json',body='{"forms":[]}')
                if '/api/first-aid-kit-checks' in req.url: return route.fulfill(status=200,content_type='application/json',body='{"checks":[]}')
                return route.fulfill(status=404,body='{}')
            ctx.route('**/*',route_request);page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
            page.goto(url,wait_until='domcontentloaded',timeout=90000)
            page.locator('.sf-card').filter(has_text='Site-specific emergency response plan (ERP)').click()
            erp=page.locator('.sf-erp-form');erp.wait_for()
            assert 'sf-theme-light' in erp.get_attribute('class')
            assert erp.get_by_label('Project',exact=True).input_value()=='SECRET_DRAFT_PROJECT'
            assert erp.evaluate("e=>getComputedStyle(e).backgroundColor")=='rgb(255, 255, 255)'
            assert erp.locator(':scope > header').first.evaluate("e=>getComputedStyle(e).backgroundColor")=='rgb(244, 247, 242)'
            assert erp.locator('.sf-hero').evaluate("e=>getComputedStyle(e).backgroundColor")=='rgb(255, 255, 255)'
            assert erp.locator('.sf-hero h1').evaluate("e=>getComputedStyle(e).color")=='rgb(46, 120, 62)'
            assert erp.locator('.sf-hero h1').evaluate("e=>getComputedStyle(e).textAlign")=='center'
            assert erp.locator('.sf-hero p').evaluate("e=>getComputedStyle(e).color")=='rgb(40, 109, 156)'
            assert erp.get_by_label('Project',exact=True).evaluate("e=>getComputedStyle(e).fontFamily").startswith('SiteERPQuicksand')
            erp.get_by_label('Project',exact=True).focus();page.keyboard.press('Tab')
            assert erp.get_by_label('Client',exact=True).evaluate('e=>document.activeElement===e')
            assert erp.get_by_label('Route image: project site to nearest hospital').count()==1
            assert erp.get_by_label('Or upload an image for drafted by signature').count()==1
            erp.get_by_label('Or upload an image for drafted by signature').set_input_files({'name':'signature.png','mimeType':'image/png','buffer':buf.getvalue()})
            page.wait_for_function("JSON.parse(localStorage.getItem('ecology-consulting:whs-form:fixture-user:site_erp')).form.draftedBySig?.startsWith('data:image/jpeg;base64,')")
            erp.get_by_role('button',name='Use dark theme').click(); assert 'sf-theme-dark' in erp.get_attribute('class')
            assert erp.get_by_label('Project',exact=True).input_value()=='SECRET_DRAFT_PROJECT'
            erp.get_by_role('button',name='Use light theme').click()
            page.set_viewport_size({'width':360,'height':900});page.wait_for_timeout(300)
            assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'),page.evaluate('[document.documentElement.scrollWidth,window.innerWidth]')
            assert erp.locator('.sf-grid').first.evaluate('e=>getComputedStyle(e).gridTemplateColumns.split(" ").length')==1
            page.screenshot(path=str(OUT/'online-mobile.png'),full_page=True)
            page.set_viewport_size({'width':1360,'height':1000});page.screenshot(path=str(OUT/'online-desktop.png'),full_page=True)
            before=page.evaluate("localStorage.getItem('ecology-consulting:whs-form:fixture-user:site_erp')")
            def opened(button):
                with page.expect_popup(timeout=15000) as event: button.click()
                popup=event.value;popup.wait_for_function('window.__printed===true',timeout=30000);popup.emulate_media(media='print');return popup
            blank=opened(erp.get_by_role('button',name='Print / Save blank PDF'))
            assert 'SECRET_DRAFT_PROJECT' not in blank.content() and 'SECRET_USER' not in blank.content()
            assert blank.locator('meta[http-equiv="Content-Security-Policy"]').count()==1
            assert blank.locator('tr[data-field]').count()==44
            blank.pdf(path=str(OUT/'blank.pdf'),format='A4',print_background=True,prefer_css_page_size=True)
            assert page.evaluate("localStorage.getItem('ecology-consulting:whs-form:fixture-user:site_erp')")==before
            blank.close()
            saved=opened(page.locator('#saved').get_by_role('button',name='Print / Save PDF'))
            txt=saved.locator('body').inner_text()
            for value in ('SYNTHETIC PROJECT','TURN LEFT','NEXT LINE','FIRST LEGACY ROW','SECOND LEGACY ROW','No (false)','submitted','fixture-record','https://example.invalid/not-fetched.png'): assert value in txt,value
            assert saved.locator('tr[data-field]').count()==44
            assert saved.locator('img[alt="Stored image or signature"]').count()==4
            assert saved.locator('script').count()==0
            saved.pdf(path=str(OUT/'completed.pdf'),format='A4',print_background=True,prefer_css_page_size=True);saved.close()
            long_pdf=opened(page.locator('#long').get_by_role('button',name='Print / Save PDF'))
            long_pdf.pdf(path=str(OUT/'completed-long.pdf'),format='A4',print_background=True,prefer_css_page_size=True);long_pdf.close()
            assert 'LAST_LONG_VALUE_SENTINEL' in subprocess.check_output(['pdftotext','-layout',str(OUT/'completed-long.pdf'),'-'],text=True)
            with page.expect_popup(timeout=15000) as event: page.locator('#bad').get_by_role('button',name='Print / Save PDF').click()
            bad=event.value;page.locator('#bad [role=alert]').wait_for();assert 'could not be loaded' in page.locator('#bad [role=alert]').inner_text();assert bad.is_closed()
            erp.get_by_role('button',name='Clear saved draft').click()
            page.wait_for_function("!JSON.parse(localStorage.getItem('ecology-consulting:whs-form:fixture-user:site_erp')).form.draftedBySig")
            assert erp.locator('.sig-canvas').first.evaluate("c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.every((v,i)=>i%4!==3 || v===0)")
            for name in ('blank','completed'):
                path=OUT/f'{name}.pdf'; txt=subprocess.check_output(['pdftotext','-layout',str(path),'-'],text=True)
                for label in ('Site details','Emergency contacts & communications','Medical & evacuation','Muster & response','Sign-off','Written directions and access details'): assert label in txt,(name,label)
                if name=='blank': assert 'unsubmitted' in txt.lower() and 'SECRET_' not in txt
                else:
                    for value in ('SYNTHETIC PROJECT','TURN LEFT','FIRST LEGACY ROW','SECOND LEGACY ROW','fixture-record'): assert value in txt,(name,value)
                subprocess.run(['pdftoppm','-png','-r','90',str(path),str(OUT/name)],check=True,stdout=subprocess.DEVNULL)
                print(name,subprocess.check_output(['pdfinfo',str(path)],text=True).split('Pages:')[1].splitlines()[0].strip(),'pages',flush=True)
                print(subprocess.check_output(['pdffonts',str(path)],text=True),flush=True)
            assert not [x for x in requests if x[0] not in ('GET','HEAD')],requests
            assert not errors,errors
            browser.close();print('PASS ERP browser: default light despite dark portal, dark toggle, responsive 360px, keyboard-labelled image upload, draft isolation, completed/blank PDFs, corrupt image refusal and no writes',flush=True)
    except Exception:
        log.flush();print((root/'server.log').read_text()[-10000:],flush=True);raise
    finally:
        proc.terminate()
        try:proc.wait(timeout=10)
        except subprocess.TimeoutExpired:proc.kill();proc.wait()
        log.close()
