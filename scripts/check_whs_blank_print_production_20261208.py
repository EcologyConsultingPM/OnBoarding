#!/usr/bin/env python3
"""Offline production-Next blank print regression with real global/module CSS.

The temporary test app uses the release's components, lib, public assets and
app/globals.css, compiled by next build and served by next start. No API calls
or credentials are used. Set WHS_PRINT_OUTPUT to retain all PDFs/previews.
"""
import os, shutil, socket, subprocess, tempfile, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
OUT = Path(os.environ.get('WHS_PRINT_OUTPUT', str(REPO / '.blank-print-output')))
OUT.mkdir(parents=True, exist_ok=True)
FORMS = {
    'pre_mobilisation': ['Pre-Mobilisation Checklist', 'B15', 'P8', 'Corrective action'],
    'biological_hazard_register': ['Biological Hazard', 'Observation and hotspot', 'Potential exposure'],
    'injury_incident': ['Incident details', 'Notifiable check', 'Reporter signature'],
    'psychosocial_self_risk_assessment': ['Worker self assessment', 'Work activities and risk assessment', 'Activity 3'],
    'site_erp': ['Site details', 'Medical & evacuation', 'Route image'],
    'job_safety_analysis': ['JSA details', 'Crew sign-on'],
    'daily_risk_assessment': ['Daily Risk Assessment', 'H15', 'Risk rating after controls'],
    'first_aid_kit': ['First Aid Kit Checks', 'Kit A', 'Kit B', 'Kit C'],
    'office_risk_assessment': ['Office safety check', 'A1'],
    'journey_plan': ['Journey details', 'Signature'],
    'ecological_field_swms': ['Safe Work Method Statement', 'High risk construction work'],
}

with tempfile.TemporaryDirectory(prefix='.blank-next-production-', dir=REPO) as tmp:
    root = Path(tmp)
    for name in ('components', 'lib'):
        shutil.copytree(REPO / name, root / name)
    (root / 'node_modules').symlink_to(REPO / 'node_modules', target_is_directory=True)
    (root / 'public').symlink_to(REPO / 'public', target_is_directory=True)
    (root / 'app').mkdir()
    shutil.copy(REPO / 'app/globals.css', root / 'app/globals.css')
    (root / 'package.json').write_text('{"private":true,"dependencies":{"next":"14.2.35","react":"18.3.1","react-dom":"18.3.1"}}')
    (root / 'next.config.js').write_text('module.exports={experimental:{cpus:2}};')
    (root / 'app/layout.js').write_text('import "./globals.css"; export default function Layout({children}) { return <html lang="en-AU"><body>{children}</body></html>; }')
    (root / 'app/page.js').write_text('''"use client";
import BlankWhsFormPrint from "../components/BlankWhsFormPrint";
export default function Page(){return <main><BlankWhsFormPrint /></main>;}
''')
    env = {**os.environ, 'NEXT_TELEMETRY_DISABLED':'1', 'NEXT_PUBLIC_SUPABASE_URL':'http://127.0.0.1:9', 'NEXT_PUBLIC_SUPABASE_ANON_KEY':'offline-test-key'}
    log = open(root / 'build.log', 'w+')
    build = subprocess.run([str(root / 'node_modules/.bin/next'), 'build'], cwd=root, stdout=log, stderr=subprocess.STDOUT, env=env, timeout=240)
    if build.returncode:
        log.flush(); raise RuntimeError('Next production build failed:\n' + (root / 'build.log').read_text()[-12000:])
    print('PASS production Next build (actual globals and CSS modules)', flush=True)
    sock=socket.socket(); sock.bind(('127.0.0.1',0)); port=sock.getsockname()[1]; sock.close()
    url=f'http://127.0.0.1:{port}/'
    server = subprocess.Popen([str(root / 'node_modules/.bin/next'), 'start', '-p', str(port)], cwd=root, stdout=log, stderr=subprocess.STDOUT, env=env)
    try:
        for _ in range(100):
            if server.poll() is not None: raise RuntimeError('Next server stopped')
            try: urllib.request.urlopen(url,timeout=1).read(); break
            except Exception: time.sleep(.25)
        else: raise RuntimeError('Next server not ready')
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            context = browser.new_context(viewport={'width':1440,'height':950})
            context.add_init_script('window.print = () => { window.__printed = true; };')
            traffic = []
            def route_requests(route):
                req=route.request
                if req.url.startswith(url):
                    if '/api/' in req.url or req.method != 'GET': traffic.append((req.method, req.url)); route.abort()
                    else: route.continue_()
                else: route.abort()
            context.route('**/*', route_requests)
            page=context.new_page(); errors=[]; console=[]
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.on('console', lambda message: console.append(message.type + ': ' + message.text))
            page.goto(url, wait_until='networkidle', timeout=60000)
            links=page.locator('head link[rel="stylesheet"]').count()
            assert links > 0, 'No production stylesheet links on source page'
            print('Source styles:', page.locator('head link[rel="stylesheet"]').evaluate_all('(xs)=>xs.map(x=>({html:x.outerHTML,sheet:!!x.sheet}))'), flush=True)
            page.evaluate("localStorage.setItem('private-form-test','PRIVATE_DRAFT_SENTINEL')")
            for key, fragments in FORMS.items():
                page.locator('select').select_option(key)
                with page.expect_popup(timeout=15000) as event: page.get_by_role('button',name='Print / Save blank PDF').click()
                popup=event.value
                try: popup.wait_for_function('window.__printed === true',timeout=30000)
                except Exception:
                    print('Popup failed:', key, 'alerts:', page.locator('[role=alert]').all_inner_texts(), 'console:', console, flush=True)
                    raise
                popup.emulate_media(media='print')
                body=popup.locator('body').inner_text()
                for fragment in fragments: assert fragment.lower() in body.lower(), f'{key}: missing {fragment}'
                assert 'PRIVATE_DRAFT_SENTINEL' not in popup.content(), f'{key}: leaked draft'
                assert page.evaluate("localStorage.getItem('private-form-test')") == 'PRIVATE_DRAFT_SENTINEL'
                assert popup.locator('input:checked').count() == 0, f'{key}: blank should have no checked controls'
                if key != 'ecological_field_swms':
                    assert popup.locator('head style[data-blank-source-href], head link[rel="stylesheet"]').count()==links, f'{key}: production CSS missing'
                    assert popup.evaluate("!document.querySelector('main') || getComputedStyle(document.querySelector('main')).height !== '100%'")
                if key=='pre_mobilisation':
                    info=popup.evaluate('''() => { const x=document.querySelector('.pmc'); const table=document.querySelector('.pmc-table'); const r=document.querySelector('.pmc-outcome input'); const t=document.querySelector('.pmc-table textarea'); return {accent:getComputedStyle(x).getPropertyValue('--accent').trim(),table:getComputedStyle(table).display, width:table.getBoundingClientRect().width, parent:table.parentElement.getBoundingClientRect().width, radio:[getComputedStyle(r).width,getComputedStyle(r).height], text:getComputedStyle(t).display, quotedRule:[...document.querySelectorAll('head style')].some(x=>x.textContent.includes('input[type="radio"]'))}; }''')
                    print('DEBUG pmc styles:', popup.evaluate('''() => [...document.querySelectorAll('head style')].map(s=>({len:s.textContent.length, first:s.textContent.slice(0,120),rules:s.sheet?.cssRules.length})).concat({grid:getComputedStyle(document.querySelector('.pmc-grid')).display})'''), flush=True)
                    assert popup.locator('.pmc-grid').first.evaluate("n=>getComputedStyle(n).display") == 'grid', 'pre-mobilisation CSS not applied'
                    assert popup.locator('.blank-date-input[placeholder="dd/mm/yyyy"]').count() > 0, 'Australian date placeholder missing'
                    assert info['accent']=='#2f7d3f' and info['table']=='table' and info['width']<=info['parent']+1 and info['radio']==['12px','12px'] and info['text']!='none' and info['quotedRule'], str(info)
                    popup.screenshot(path=str(OUT/'pre-mobilisation-browser.png'),full_page=True)
                if key=='biological_hazard_register':
                    info=popup.evaluate('''() => { const n=document.querySelector('[class*="BiologicalHazardRegister_root"]'); return n && {font:getComputedStyle(n).fontSize,bg:getComputedStyle(n).backgroundColor, cls:n.className}; }''')
                    assert info and info['font'] in ('10px','12px') and info['bg']!='rgba(0, 0, 0, 0)', f'CSS module not applied: {info}'
                    assert popup.locator('head style').evaluate_all("xs=>xs.some(x=>x.textContent.includes('BiologicalHazardRegister_root'))"), 'module rules absent'
                if key=='first_aid_kit':
                    assert popup.locator('head style').evaluate_all("xs=>xs.some(x=>x.textContent.includes('.fak-field'))"), 'first aid CSS absent'
                pdf=OUT / (key+'.pdf'); popup.pdf(path=str(pdf),format='A4',print_background=True,prefer_css_page_size=True)
                text=subprocess.check_output(['pdftotext','-layout',str(pdf),'-'],text=True)
                for fragment in fragments: assert fragment.lower() in text.lower(), f'{key} PDF missing {fragment}'
                if key=='pre_mobilisation': assert 'dd/mm/yyyy' in text, 'Australian date placeholder missing from PDF'
                assert 'PRIVATE_DRAFT_SENTINEL' not in text
                print('PASS',key,'PDF',pdf.stat().st_size,'bytes',flush=True)
                popup.close()
            page.evaluate('''() => { const link = document.createElement('link'); link.rel='stylesheet'; link.href='/missing-print-test.css'; Object.defineProperty(link,'sheet',{get:()=>null}); document.head.appendChild(link); }''')
            page.locator('select').select_option('pre_mobilisation')
            with page.expect_popup(timeout=15000) as event: page.get_by_role('button',name='Print / Save blank PDF').click()
            failed=event.value
            page.get_by_text('The blank form could not be prepared for printing', exact=False).wait_for(timeout=30000)
            assert 'could not be prepared' in page.get_by_text('The blank form could not be prepared for printing', exact=False).inner_text().lower()
            assert failed.is_closed(), 'failed print popup should be closed without printing'
            assert not traffic, f'Unexpected API/write calls {traffic}'
            assert not errors, f'Page errors: {errors}'
            print('PASS failed CSS stops printing; no API/write calls; draft unchanged',flush=True)
            browser.close()
    finally:
        server.terminate()
        try: server.wait(timeout=10)
        except subprocess.TimeoutExpired: server.kill(); server.wait()
        log.close()
