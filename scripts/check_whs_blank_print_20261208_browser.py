#!/usr/bin/env python3
"""Offline browser/PDF smoke test. Uses a temporary Next fixture and no production credentials."""
import os, shutil, socket, subprocess, tempfile, time
from pathlib import Path
from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
PAGES = {
    'daily_risk_assessment': ['Daily Risk Assessment', 'H15', 'Risk rating after controls'],
    'psychosocial_self_risk_assessment': ['Worker self assessment', 'Work activities and risk assessment', 'Activity 3'],
    'journey_plan': ['Journey details', 'Monitoring & escalation', 'Signature'],
    'pre_mobilisation': ['Pre-Mobilisation Checklist', 'B15', 'P8', 'Corrective action'],
    'site_erp': ['Site details', 'Medical & evacuation', 'Route image'],
    'injury_incident': ['Incident details', 'Notifiable check', 'Reporter signature'],
    'office_risk_assessment': ['Office safety check', 'Could this issue injure someone?', 'A1'],
    'job_safety_analysis': ['JSA details', 'Crew sign-on'],
    'first_aid_kit': ['First Aid Kit Checks', 'Kit A', 'Kit B', 'Kit C', 'C5'],
    'ecological_field_swms': ['Safe Work Method Statement', 'High risk construction work'],
    'biological_hazard_register': ['Biological Hazard', 'Observation and hotspot', 'Potential exposure', 'Exposure details', 'Near miss or control failure', 'Follow-up'],
}

with tempfile.TemporaryDirectory(prefix='ec-whs-print-test-') as temp:
    root=Path(temp)
    shutil.copytree(REPO/'components',root/'components')
    shutil.copytree(REPO/'lib',root/'lib')
    (root/'node_modules').symlink_to(REPO/'node_modules',target_is_directory=True)
    (root/'app').mkdir()
    (root/'package.json').write_text('{"private":true,"scripts":{"dev":"next dev"},"dependencies":{"next":"14.2.35","react":"18.3.1","react-dom":"18.3.1"}}')
    (root/'app'/'layout.js').write_text('export default function Layout({children}) { return <html lang="en"><body>{children}</body></html>; }')
    (root/'app'/'page.js').write_text('''"use client";
import BlankWhsFormPrint from "../components/BlankWhsFormPrint";
import GeneralEcologicalSwmsForm from "../components/GeneralEcologicalSwmsForm";
export default function Page(){return <><div id="blank-hub"><BlankWhsFormPrint /></div><div id="working-swms"><GeneralEcologicalSwmsForm defaultName="PRIVATE_WORKER_SENTINEL" userId="fixture-user" onBack={()=>{}} /></div></>}
''')
    sock=socket.socket();sock.bind(('127.0.0.1',0));port=sock.getsockname()[1];sock.close()
    log=open(root/'server.log','w+')
    process=subprocess.Popen([str(root/'node_modules/.bin/next'),'dev','-p',str(port)],cwd=root,stdout=log,stderr=subprocess.STDOUT,env={**os.environ,'NEXT_TELEMETRY_DISABLED':'1'})
    try:
        import urllib.request
        url=f'http://127.0.0.1:{port}/'
        for _ in range(120):
            if process.poll() is not None: raise RuntimeError('Fixture server stopped')
            try:
                urllib.request.urlopen(url,timeout=1).read();break
            except Exception: time.sleep(.5)
        else: raise RuntimeError('Fixture server did not start')
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
            context=browser.new_context(viewport={'width':1440,'height':950})
            context.add_init_script("window.print = () => { window.__printed = true; };")
            context.route('**/*',lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
            page=context.new_page()
            errors=[]
            page.on('pageerror',lambda e: errors.append(str(e)))
            page.goto(url,wait_until='networkidle',timeout=60000)
            page.locator('#working-swms input[aria-label="Client / Principal Contractor"]').fill('PRIVATE_CLIENT_SENTINEL')
            page.locator('#working-swms input[aria-label="Crew row 1 name"]').fill('PRIVATE_CREW_SENTINEL')
            page.locator('#working-swms input[aria-label="Crew row 1 date"]').fill('2026-12-08')
            page.locator('#working-swms .gswms__identity input').first.fill('PRIVATE_PROJECT_SENTINEL')
            # A selected control is another private working state and must never leak.
            page.locator('#working-swms input[type=checkbox]').first.check()
            initial=page.locator('#working-swms input[aria-label="Client / Principal Contractor"]').input_value()
            page.evaluate("localStorage.setItem('private-form-test','PRIVATE_SAVED_DRAFT_SENTINEL')")
            page.wait_for_timeout(300)
            stored=page.evaluate("JSON.stringify([localStorage.getItem('private-form-test'),sessionStorage.getItem('ecology-consulting:general-swms:v2:fixture-user')])")
            def opened(button):
                with page.expect_popup(timeout=15000) as event: button.click()
                popup=event.value
                popup.wait_for_function('window.__printed === true',timeout=30000)
                popup.emulate_media(media='print')
                return popup
            for key, fragments in PAGES.items():
                page.locator('#blank-hub select').select_option(key)
                popup=opened(page.locator('#blank-hub button'))
                text=popup.locator('body').inner_text()
                for fragment in fragments:
                    assert fragment.lower() in text.lower(), f'{key}: missing {fragment}'
                assert 'PRIVATE_' not in text and 'PRIVATE_' not in popup.content(), f'{key}: private data leaked'
                assert popup.locator('input:checked').count()==0, f'{key}: checked values on blank copy'
                assert page.locator('#working-swms input[aria-label="Client / Principal Contractor"]').input_value()==initial, 'printing modified active draft'
                assert page.evaluate("JSON.stringify([localStorage.getItem('private-form-test'),sessionStorage.getItem('ecology-consulting:general-swms:v2:fixture-user')])")==stored, f'{key}: print modified draft storage'
                pdf=root/f'{key}.pdf'; popup.pdf(path=str(pdf),format='A4',print_background=True)
                pdftext=subprocess.check_output(['pdftotext',str(pdf),'-'],text=True)
                for fragment in fragments:
                    assert fragment.lower() in pdftext.lower(), f'{key} PDF missing {fragment}'
                print('PASS',key,'PDF bytes',pdf.stat().st_size,flush=True)
                popup.close()
            # Current SWMS: base blank, then selected addendum; selection clears signature date.
            area=page.locator('#working-swms')
            popup=opened(area.get_by_role('button',name='Print / Save blank PDF'))
            assert 'Flora, vegetation and weed assessments' not in popup.content()
            assert 'PRIVATE_' not in popup.content()
            assert 'is-checked' not in popup.content()
            popup.close()
            canvas=area.locator('canvas').first
            canvas.scroll_into_view_if_needed()
            box=canvas.bounding_box()
            page.mouse.move(box['x']+12,box['y']+12);page.mouse.down()
            page.mouse.move(box['x']+85,box['y']+38,steps=8);page.mouse.up()
            page.wait_for_function("JSON.parse(sessionStorage.getItem('ecology-consulting:general-swms:v2:fixture-user')).details.team[0].signature.length > 100")
            page.once('dialog',lambda dialog: dialog.accept())
            area.locator('.gswms__activity-select select').select_option('flora-vegetation-weed-assessments-v1')
            assert area.locator('text=Flora, vegetation and weed assessments').count() >= 1
            assert area.locator('input[aria-label="Crew row 1 date"]').input_value()==''
            assert area.locator('input[aria-label="Crew row 1 name"]').input_value()=='PRIVATE_CREW_SENTINEL'
            popup=opened(area.get_by_role('button',name='Print / Save blank PDF'))
            assert 'PRIVATE_' not in popup.content()
            assert 'is-checked' not in popup.content()
            pdf=root/'swms-selected.pdf';popup.pdf(path=str(pdf),format='A4',landscape=True,print_background=True)
            pdftext=subprocess.check_output(['pdftotext','-layout',str(pdf),'-'],text=True)
            for fragment in ['Flora, vegetation and weed assessments','Travel to and from site','Data collection using devices','Manual handling','Vehicle accident','Delayed emergency response']:
                assert fragment in pdftext, f'selected SWMS PDF missing {fragment}'
            assert area.locator('input[aria-label="Client / Principal Contractor"]').input_value()==initial
            assert area.locator('input[type=checkbox]').first.is_checked()
            popup.close()
            # Complete the selected form locally and verify the existing completed
            # export still validates and includes the selected activity and entries.
            identity=area.locator('.gswms__identity input')
            identity.nth(1).fill('Fixture site')
            identity.nth(3).fill('2026-12-08')
            area.locator('input[aria-label="Field work duration"]').fill('One day')
            for tick in area.locator('input[aria-label$=": no"]').all(): tick.check()
            area.locator('input[aria-label="Crew row 1 date"]').fill('2026-12-08')
            canvas=area.locator('canvas').first;canvas.scroll_into_view_if_needed();box=canvas.bounding_box()
            page.mouse.move(box['x']+12,box['y']+12);page.mouse.down();page.mouse.move(box['x']+85,box['y']+38,steps=8);page.mouse.up()
            page.wait_for_function("JSON.parse(sessionStorage.getItem('ecology-consulting:general-swms:v2:fixture-user')).details.team[0].signature.length > 100")
            page.once('dialog',lambda dialog: dialog.dismiss())
            area.locator('.gswms__activity-select select').select_option('')
            assert area.locator('.gswms__activity-select select').input_value()=='flora-vegetation-weed-assessments-v1', 'cancel must retain the selected activity'
            popup=opened(area.get_by_role('button',name='Print / Save completed PDF'))
            assert 'PRIVATE_PROJECT_SENTINEL' in popup.content()
            assert 'Flora, vegetation and weed assessments' in popup.content()
            assert popup.locator('.is-checked').count()==20
            assert popup.locator('img.gswms__signature-value').count()==1
            popup.close()
            assert not errors, f'Page errors: {errors}'
            context.close();browser.close()
            print('PASS generic and selected SWMS blank print, all eleven hub forms, printable PDF text and preserved live draft',flush=True)
    except Exception:
        log.flush();print('\n--- fixture server log ---\n'+(root/'server.log').read_text()[-12000:],flush=True)
        raise
    finally:
        process.terminate()
        try: process.wait(timeout=10)
        except subprocess.TimeoutExpired: process.kill();process.wait()
        log.close()
