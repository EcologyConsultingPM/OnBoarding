#!/usr/bin/env python3
"""Offline admin-tab smoke test using a temporary Next app and synthetic auth only."""
import json, os, shutil, socket, subprocess, tempfile, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
# All fixture writes stay in the worktree; TemporaryDirectory removes them.
with tempfile.TemporaryDirectory(prefix='.whs-master-fixture-', dir=REPO) as temp:
    root = Path(temp)
    shutil.copytree(REPO/'components', root/'components')
    shutil.copytree(REPO/'lib', root/'lib')
    (root/'node_modules').symlink_to(REPO/'node_modules', target_is_directory=True)
    (root/'app'/'api'/'admin'/'whs-master-catalogue').mkdir(parents=True)
    shutil.copy(REPO/'app'/'api'/'admin'/'whs-master-catalogue'/'route.js', root/'app'/'api'/'admin'/'whs-master-catalogue'/'route.js')
    (root/'package.json').write_text('{"private":true,"dependencies":{"next":"14.2.35","react":"18.3.1","react-dom":"18.3.1"}}')
    (root/'lib'/'AuthProvider.js').write_text('''"use client";
export function useAuth(){return {session:{access_token:"admin",user:{id:"fixture"}},user:{id:"fixture"},isAdmin:true};}
''')
    (root/'lib'/'serverAuth.js').write_text('''export async function requireSession(request) {
 const token=(request.headers.get("authorization")||"").replace(/^Bearer /,"");
 if (!token || token === "expired") return {error:Response.json({error:"Invalid session"},{status:401})};
 const isAdmin=token !== "staff";
 const user={id:"fixture",email:"fixture@example.test",user_metadata:{staff_directory_active:token!=="inactive"}};
 const admin={from(){return {select(){return this},eq(){return this},async in(){return {data: token==="hidden" ? [{resource_key:"admin.whs",is_visible:false}] : [],error:null}}}}};
 return {user,isAdmin,admin};
}
export function serverError(){return Response.json({error:"server error"},{status:500});}
''')
    for name, text in [('AdminWhsMonitor','Monitor fixture'), ('AdminStaffInduction','Induction checklist fixture'), ('InternalGovernance','Governance fixture'), ('BiologicalHazardRegister','Biological fixture')]:
        (root/'components'/f'{name}.js').write_text(f'export default function Fixture(){{return <div>{text}</div>;}}\n')
    (root/'app'/'layout.js').write_text('export default function Layout({children}){return <html lang="en"><body>{children}</body></html>;}')
    (root/'app'/'page.js').write_text('''"use client";
import AdminWhsGovernance from "../components/AdminWhsGovernance";
export default function Page(){return <AdminWhsGovernance/>;}
''')
    sock=socket.socket(); sock.bind(('127.0.0.1',0)); port=sock.getsockname()[1]; sock.close()
    url=f'http://127.0.0.1:{port}'
    with open(root/'server.log','w+') as log:
        process=subprocess.Popen([str(root/'node_modules/.bin/next'),'dev','-p',str(port)], cwd=root, stdout=log, stderr=subprocess.STDOUT, env={**os.environ,'NEXT_TELEMETRY_DISABLED':'1'})
        try:
            for _ in range(120):
                if process.poll() is not None: raise RuntimeError('Fixture server stopped')
                try: urllib.request.urlopen(url,timeout=1).read(); break
                except Exception: time.sleep(.5)
            else: raise RuntimeError('Fixture server did not start')
            with sync_playwright() as p:
                browser=p.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
                context=browser.new_context(viewport={'width':1280,'height':900})
                context.add_init_script('window.print = () => { window.__printed = true; };')
                page=context.new_page()
                errors=[]; page.on('pageerror',lambda error: errors.append(str(error)))
                for token, status in [('',401),('expired',401),('staff',403),('inactive',403),('hidden',403),('admin',200)]:
                    response=context.request.get(url+'/api/admin/whs-master-catalogue',headers={'Authorization':'Bearer '+token} if token else {})
                    assert response.status==status, (token,response.status)
                    assert 'no-store' in response.headers.get('cache-control','')
                    data=response.json()
                    if status==200: assert len(data['templates'])==11
                    else: assert 'templates' not in data
                post=context.request.post(url+'/api/admin/whs-master-catalogue',headers={'Authorization':'Bearer admin'})
                assert post.status==405
                page.goto(url,wait_until='networkidle')
                page.get_by_role('tab',name='EC WHS & Forms').click()
                section=page.get_by_role('region',name='Blank form master catalogue')
                section.get_by_text('Current staff form blanks (11)').wait_for()
                assert page.get_by_text('Induction checklist fixture').count()==1
                assert section.get_by_text('Read-only catalogue — editing and publishing are not available.').count()==1
                assert section.locator('article').count()==11
                assert section.get_by_role('button',name='Print / Save blank PDF').count()==11
                page.evaluate("localStorage.setItem('private-sentinel','PRIVATE_MASTER_TEST')")
                for title, fragment in [('Journey management plan','Journey details'),('First Aid Kit Checks','Kit A'),('Generic SWMS — Ecological Field Surveys','Safe Work Method Statement')]:
                    card=section.locator('article').filter(has=page.get_by_role('heading',name=title,exact=True))
                    with page.expect_popup() as popup_info: card.get_by_role('button',name='Print / Save blank PDF').click()
                    popup=popup_info.value; popup.wait_for_function('window.__printed === true',timeout=30000)
                    assert fragment.lower() in popup.locator('body').inner_text().lower()
                    assert 'PRIVATE_MASTER_TEST' not in popup.content()
                    assert popup.locator('input:checked').count()==0
                    popup.close()
                assert page.evaluate("localStorage.getItem('private-sentinel')")=='PRIVATE_MASTER_TEST'
                page.set_viewport_size({'width':390,'height':844})
                assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'), 'mobile overflow'
                assert not errors, errors
                context.close(); browser.close()
            print('PASS: real tab integration, mocked endpoint permissions, 11 cards, representative blank popups, induction preserved and mobile layout.')
        except Exception:
            log.flush(); print('\n--- fixture server log ---\n'+(root/'server.log').read_text()[-12000:],flush=True); raise
        finally:
            process.terminate()
            try: process.wait(timeout=8)
            except subprocess.TimeoutExpired: process.kill(); process.wait()
