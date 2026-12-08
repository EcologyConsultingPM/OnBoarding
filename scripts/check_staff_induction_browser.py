#!/usr/bin/env python3
"""Offline UI regression: synthetic data and mocked APIs only; no production calls."""
import json, os, shutil, socket, subprocess, tempfile, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

source = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='ec-induction-browser-') as tmp:
    root = Path(tmp)
    for directory in ['app', 'components', 'lib', 'public']:
        (root / directory).mkdir()
    os.symlink(source / 'node_modules', root / 'node_modules')
    for name in ['AdminStaffInduction.js', 'AdminStaffInduction.module.css']:
        shutil.copy(source / 'components' / name, root / 'components' / name)
    for name in ['staffInductionTemplate.mjs', 'staffInductionPrint.mjs', 'useUnsavedGuard.js', 'generalEcologicalSwmsTemplate.js']:
        shutil.copy(source / 'lib' / name, root / 'lib' / name)
    shutil.copy(source / 'public/logo.png', root / 'public/logo.png')
    (root / 'lib/AuthProvider.js').write_text('export function useAuth(){ return {session:{access_token:"fixture"}, loading:false}; }\n')
    (root / 'app/layout.js').write_text('export default function Layout({children}) {return <html lang="en"><body>{children}</body></html>}\n')
    (root / 'app/page.js').write_text('import AdminStaffInduction from "../components/AdminStaffInduction"; export default function Page(){return <AdminStaffInduction />;}\n')
    (root / 'package.json').write_text('{"private":true,"name":"induction-browser-fixture","version":"1.0.0"}\n')
    sock = socket.socket(); sock.bind(('127.0.0.1', 0)); port = sock.getsockname()[1]; sock.close()
    url = f'http://127.0.0.1:{port}'
    log = open(root / 'server.log', 'w+')
    proc = subprocess.Popen([str(root / 'node_modules/.bin/next'), 'dev', '-p', str(port)], cwd=root, stdout=log, stderr=subprocess.STDOUT, env={**os.environ, 'NEXT_TELEMETRY_DISABLED':'1'})
    try:
        for _ in range(120):
            if proc.poll() is not None: raise RuntimeError('Fixture server stopped')
            try: urllib.request.urlopen(url,timeout=1).read(); break
            except Exception: time.sleep(.5)
        else: raise RuntimeError('Fixture server did not start')
        records = []
        saved_requests = []
        def handle(route):
            request = route.request
            if request.url.endswith('/api/admin/staff'):
                return route.fulfill(status=200, content_type='application/json', body=json.dumps({'staff': []}))
            if '/api/admin/induction-checklists' not in request.url:
                return route.continue_() if request.url.startswith(url) else route.abort()
            if request.method == 'GET':
                from urllib.parse import urlsplit, parse_qs
                query = parse_qs(urlsplit(request.url).query)
                if 'id' in query:
                    found = next((r for r in records if r['id']==query['id'][0]), None)
                    return route.fulfill(status=200 if found else 404, content_type='application/json', body=json.dumps({'record':found} if found else {'error':'Not found'}))
                return route.fulfill(status=200, content_type='application/json', body=json.dumps({'records':records[::-1], 'hasMore':False}))
            body = request.post_data_json
            if body['action'] == 'create':
                i = len(records)+1
                item={'id':f'00000000-0000-4000-8000-{i:012d}','version':1,'employee_name':body['employee_name'],'position':body['position'] or None,'commencement_date':body['commencement_date'],'staff_user_id':body['staff_user_id'],'answers':{},'template_version':'staff-induction-2026-12-v1'}
                records.append(item)
                return route.fulfill(status=201, content_type='application/json', body=json.dumps({'record':item}))
            item = next(r for r in records if r['id']==body['id'])
            if item['version'] != body['version']:
                return route.fulfill(status=409, content_type='application/json', body=json.dumps({'code':'VERSION_CONFLICT'}))
            saved_requests.append(body)
            item.update({k:body[k] for k in ['employee_name','position','commencement_date','answers']})
            item['version'] += 1
            return route.fulfill(status=200, content_type='application/json', body=json.dumps({'record':item}))
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            context=browser.new_context(viewport={'width':1280,'height':900})
            context.route('**/*',handle)
            page=context.new_page(); errors=[]
            page.on('pageerror',lambda exc: errors.append(str(exc)))
            page.goto(url, wait_until='networkidle')
            page.get_by_role('button',name='New checklist').click()
            page.get_by_label('Employee name',exact=False).first.fill('Synthetic Person')
            page.get_by_label('Position',exact=False).first.fill('Ecologist')
            page.get_by_role('button',name='Create checklist').click()
            page.get_by_text('Checklist created.', exact=False).wait_for()
            assert page.locator('input[type=checkbox]').count()==54
            assert page.get_by_text('0 of 54 checks recorded').count()==1
            box=page.get_by_role('checkbox', name='Record check for Employee name, Employee Details, Getting Started')
            box.check()
            page.get_by_label('Date for Employee name, Employee Details, Getting Started').fill('2026-12-01')
            page.get_by_label('Notes for Employee name, Employee Details, Getting Started').fill('Synthetic note')
            page.get_by_label('HTTPS link for Employee name, Employee Details, Getting Started').fill('https://example.invalid/reference')
            assert page.get_by_text('1 of 54 checks recorded').count()==1
            assert page.get_by_role('button',name='Print saved').is_disabled()
            page.get_by_role('button',name='Save changes').click()
            page.get_by_text('Checklist saved.').wait_for()
            assert len(saved_requests)==1 and len(records[0]['answers'])==54
            with page.expect_popup() as event:
                page.get_by_role('button',name='Print saved').click()
            saved=event.value; saved.wait_for_load_state('domcontentloaded')
            assert 'Synthetic Person' in saved.content() and 'Synthetic note' in saved.content()
            assert saved.locator('.checkbox.checked').count()==1
            assert saved.locator('#print-button').count()==1
            try:
                saved.wait_for_function("document.querySelector('.brand img')?.naturalWidth > 0",timeout=5000)
            except Exception:
                print('LOGO DIAGNOSTIC:',saved.evaluate("JSON.stringify({base:document.baseURI, html:document.querySelector('.brand')?.innerHTML, src:document.querySelector('.brand img')?.currentSrc, complete:document.querySelector('.brand img')?.complete, width:document.querySelector('.brand img')?.naturalWidth})"),flush=True)
                raise
            saved.close()
            with page.expect_popup() as event:
                page.get_by_role('button',name='Print blank').click()
            blank=event.value; blank.wait_for_load_state('domcontentloaded')
            assert 'Synthetic Person' not in blank.content() and 'Synthetic note' not in blank.content()
            assert blank.locator('.checkbox.checked').count()==0 and blank.locator('.checkbox').count()==54
            blank.wait_for_function("document.querySelector('.brand img')?.naturalWidth > 0")
            blank.close()
            page.get_by_role('button',name='New checklist').click()
            page.get_by_label('Employee name',exact=False).first.fill('Another Synthetic Person')
            page.get_by_role('button',name='Create checklist').click()
            page.get_by_text('Checklist created.', exact=False).wait_for()
            assert page.get_by_text('0 of 54 checks recorded').count()==1
            page.get_by_role('checkbox', name='Record check for Employee name, Employee Details, Getting Started').check()
            records[1]['version']+=1
            page.get_by_role('button',name='Save changes').click()
            page.get_by_text('This checklist changed since you opened it.',exact=False).wait_for()
            assert page.get_by_text('1 of 54 checks recorded').count()==1
            page.once('dialog',lambda dialog: dialog.accept())
            page.get_by_role('button',name='Reload latest record').click()
            page.get_by_text('Latest saved checklist loaded.').wait_for()
            assert page.get_by_text('0 of 54 checks recorded').count()==1
            page.set_viewport_size({'width':390,'height':844})
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 2'), 'Mobile horizontal overflow'
            assert not errors, errors
            browser.close()
            print('PASS offline induction UI: create, 54 checks, save, record isolation, conflict protection, blank/saved print, mobile; no live data')
    finally:
        proc.terminate()
        try: proc.wait(timeout=10)
        except subprocess.TimeoutExpired: proc.kill(); proc.wait()
        log.close()
