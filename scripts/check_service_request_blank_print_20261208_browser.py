#!/usr/bin/env python3
"""Offline request-print regression: real UI, temporary auth/API fixtures, no production access."""
import json
import os
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
TYPES = {
    'leave': 'Leave',
    'training': 'Training',
    'equipment': 'Equipment',
    'task': 'Task',
    'other': 'Other',
    'remote_issue': 'Remote / delivery issue',
}

def normalized(s):
    return ' '.join(s.split()).lower()

with tempfile.TemporaryDirectory(prefix='ec-request-print-test-') as temp:
    root = Path(temp)
    shutil.copytree(REPO/'components', root/'components')
    shutil.copytree(REPO/'lib', root/'lib')
    (root/'node_modules').symlink_to(REPO/'node_modules', target_is_directory=True)
    (root/'public').mkdir()
    shutil.copy(REPO/'public'/'logo.png', root/'public'/'logo.png')
    (root/'app').mkdir()
    (root/'package.json').write_text('{"private":true,"scripts":{"dev":"next dev"},"dependencies":{"next":"14.2.35","react":"18.3.1","react-dom":"18.3.1"}}')
    (root/'lib'/'AuthProvider.js').write_text('''"use client";
export function useAuth() { return { session: {access_token: "PRIVATE_TOKEN_SENTINEL", user: {id: "fixture-user", email: "PRIVATE_EMAIL_SENTINEL", user_metadata: {full_name: "PRIVATE_NAME_SENTINEL"}}} }; }
''')
    (root/'app'/'layout.js').write_text('export default function Layout({children}) { return <html lang="en"><body>{children}</body></html>; }')
    (root/'app'/'page.js').write_text('''"use client";
import BlankWhsFormPrint from "../components/BlankWhsFormPrint";
import StaffServiceRequests from "../components/StaffServiceRequests";
export default function Page() { return <><div id="blank-hub"><BlankWhsFormPrint /></div><div id="working-requests"><StaffServiceRequests /></div></>; }
''')
    sock = socket.socket(); sock.bind(('127.0.0.1', 0)); port = sock.getsockname()[1]; sock.close()
    url = f'http://127.0.0.1:{port}/'
    log = open(root/'server.log', 'w+')
    process = subprocess.Popen([str(root/'node_modules/.bin/next'), 'dev', '-p', str(port)], cwd=root, stdout=log, stderr=subprocess.STDOUT, env={**os.environ, 'NEXT_TELEMETRY_DISABLED': '1'})
    try:
        for _ in range(120):
            if process.poll() is not None:
                raise RuntimeError('Fixture server stopped')
            try:
                urllib.request.urlopen(url, timeout=1).read(); break
            except Exception:
                time.sleep(.5)
        else:
            raise RuntimeError('Fixture server did not start')
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
            context = browser.new_context(viewport={'width': 1440, 'height': 950})
            context.add_init_script('window.print = () => { window.__printed = true; };')
            posts = []
            def handle(route):
                request = route.request
                if request.url.startswith(url+'api/'):
                    if request.method != 'GET': posts.append((request.method, request.url))
                    route.fulfill(status=200, content_type='application/json', body='{"requests":[],"cases":[]}')
                else: route.abort()
            context.route('**/api/**', handle)
            page = context.new_page()
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(url, wait_until='networkidle', timeout=60000)
            working = page.locator('#working-requests')
            hub = page.locator('#blank-hub')
            assert hub.locator('button').is_disabled()
            for key, tab_name in TYPES.items():
                working.get_by_role('tab', name=tab_name, exact=True).click()
                working.locator('.ssr-form-grid input').first.fill('PRIVATE_TITLE_SENTINEL')
                working.locator('.ssr-form-grid textarea').first.fill('PRIVATE_REASON_SENTINEL')
                # Exercise a selected type-specific control as well as text and saved draft.
                select = working.locator('.ssr-form-grid select').first
                if select.count(): select.select_option(index=1)
                page.wait_for_timeout(700)
                fields = working.locator('.ssr-form-grid .ssr-field > span').all_inner_texts()
                labels = [normalized(x.replace('*', '')) for x in fields]
                options = []
                for box in working.locator('.ssr-form-grid select').all():
                    options += [x for x in box.locator('option').all_inner_texts() if x != 'Select…']
                stored = page.evaluate("localStorage.getItem('ec-service-request-draft:fixture-user')")
                assert 'PRIVATE_TITLE_SENTINEL' in stored
                values = working.locator('.ssr-form-grid input, .ssr-form-grid textarea, .ssr-form-grid select').evaluate_all('(nodes) => nodes.map(n => n.value)')
                hub.locator('select').select_option(key)
                for source, button in [('hub', hub.locator('button')), ('workflow', working.get_by_role('button', name='Print / Save blank PDF'))]:
                    with page.expect_popup(timeout=15000) as event: button.click()
                    popup = event.value
                    try:
                        popup.wait_for_function('window.__printed === true', timeout=12000)
                    except Exception:
                        print('PRINT DEBUG', key, source, 'popup closed:', popup.is_closed(), 'URL:', popup.url, flush=True)
                        if not popup.is_closed():
                            print('POPUP STATE', popup.evaluate('''() => ({body: document.body?.innerText?.slice(0,1000), images: Array.from(document.images).map(i => ({src:i.src, complete:i.complete, width:i.naturalWidth})), fonts: document.fonts?.status, printed: window.__printed})'''), flush=True)
                        print('PAGE ALERTS', page.locator('[role=alert]').all_inner_texts(), flush=True)
                        raise
                    popup.emulate_media(media='print')
                    text = normalized(popup.locator('body').inner_text())
                    assert 'private_' not in text and 'PRIVATE_' not in popup.content(), (key, source, 'private data leaked')
                    assert 'not a submission or approval' in text
                    assert popup.locator('.blank-request-header img').evaluate('(img) => img.complete && img.naturalWidth > 0')
                    for label in labels:
                        assert label in text, (key, source, 'missing UI label', label)
                    for option in options:
                        assert normalized(option) in text, (key, source, 'missing option', option)
                    assert popup.locator('input:checked').count() == 0
                    assert working.locator('.ssr-form-grid input, .ssr-form-grid textarea, .ssr-form-grid select').evaluate_all('(nodes) => nodes.map(n => n.value)') == values
                    assert page.evaluate("localStorage.getItem('ec-service-request-draft:fixture-user')") == stored
                    pdf = root/f'{key}-{source}.pdf'
                    popup.pdf(path=str(pdf), format='A4', print_background=True)
                    pdftext = normalized(subprocess.check_output(['pdftotext', '-layout', str(pdf), '-'], text=True))
                    for label in labels:
                        assert label in pdftext, (key, source, 'missing PDF field', label)
                    for option in options:
                        assert normalized(option) in pdftext, (key, source, 'missing PDF option', option)
                    assert 'private_' not in pdftext
                    assert 'not a submission or approval' in pdftext
                    print('PASS', key, source, 'fields', len(labels), 'options', len(options), 'PDF bytes', pdf.stat().st_size, flush=True)
                    popup.close()
            # Popup blocking offers a clear recovery message and leaves the draft intact.
            stored = page.evaluate("localStorage.getItem('ec-service-request-draft:fixture-user')")
            page.evaluate('window.open = () => null')
            working.get_by_role('button', name='Print / Save blank PDF').click()
            assert 'Allow pop-ups' in working.get_by_role('alert').inner_text()
            assert page.evaluate("localStorage.getItem('ec-service-request-draft:fixture-user')") == stored
            assert not posts, f'Unexpected state-changing request(s): {posts}'
            assert not errors, f'Page errors: {errors}'
            context.close(); browser.close()
            print('PASS six current request types, both entry points, real fields/options, popup print, PDFs, privacy, draft and no submission', flush=True)
    except Exception:
        log.flush(); print('\n--- fixture server log ---\n' + (root/'server.log').read_text()[-12000:], flush=True)
        raise
    finally:
        process.terminate()
        try: process.wait(timeout=10)
        except subprocess.TimeoutExpired: process.kill(); process.wait()
        log.close()
