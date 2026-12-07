#!/usr/bin/env python3
"""Offline regression for the real confidential card and isolated blank print UI."""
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


def normalized(value):
    return " ".join(value.split()).lower()


with tempfile.TemporaryDirectory(prefix="ec-psychosocial-print-test-") as temp:
    root = Path(temp)
    shutil.copytree(REPO / "components", root / "components")
    shutil.copytree(REPO / "lib", root / "lib")
    (root / "node_modules").symlink_to(REPO / "node_modules", target_is_directory=True)
    (root / "app").mkdir()
    # Use the real application CSS, but no external font requests are allowed.
    shutil.copy(REPO / "app" / "globals.css", root / "app" / "globals.css")
    (root / "package.json").write_text('{"private":true,"scripts":{"dev":"next dev"},"dependencies":{"next":"14.2.35","react":"18.3.1","react-dom":"18.3.1"}}')
    (root / "lib" / "AuthProvider.js").write_text('''"use client";
export function useAuth() { return { session: {access_token: "PRIVATE_TOKEN_SENTINEL", user: {id: "PRIVATE_USER_SENTINEL", email: "PRIVATE_EMAIL_SENTINEL", user_metadata: {full_name: "PRIVATE_NAME_SENTINEL"}}} }; }
''')
    (root / "app" / "layout.js").write_text('import "./globals.css"; export default function Layout({children}) { return <html lang="en"><body>{children}</body></html>; }')
    (root / "app" / "page.js").write_text('''"use client";
import BlankWhsFormPrint from "../components/BlankWhsFormPrint";
import PsychosocialSupportCard from "../components/PsychosocialSupportCard";
export default function Page() { return <><div id="blank-hub"><BlankWhsFormPrint /></div><div id="working-card"><PsychosocialSupportCard /></div></>; }
''')
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    url = f"http://127.0.0.1:{port}/"
    log = open(root / "server.log", "w+")
    process = subprocess.Popen([str(root / "node_modules/.bin/next"), "dev", "-p", str(port)], cwd=root, stdout=log, stderr=subprocess.STDOUT, env={**os.environ, "NEXT_TELEMETRY_DISABLED": "1"})
    try:
        for _ in range(120):
            if process.poll() is not None:
                raise RuntimeError("Fixture server stopped")
            try:
                urllib.request.urlopen(url, timeout=1).read()
                break
            except Exception:
                time.sleep(.5)
        else:
            raise RuntimeError("Fixture server did not start")
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path="/usr/bin/chromium", args=["--no-sandbox"])
            context = browser.new_context(viewport={"width": 1440, "height": 950})
            context.add_init_script('''
window.print = () => { window.__printed = true; };
window.__storageWrites = [];
for (const method of ['setItem', 'removeItem', 'clear']) {
  const original = Storage.prototype[method];
  Storage.prototype[method] = function(...args) {
    window.__storageWrites.push([method, ...args]);
    return original.apply(this, args);
  };
}
''')
            api_calls = []
            writes = []
            def handle(route):
                req = route.request
                if req.method not in ("GET", "HEAD", "OPTIONS"):
                    writes.append((req.method, req.url))
                if req.url.startswith(url + "api/"):
                    api_calls.append((req.method, req.url))
                    fixture = {"cases": [{"id": "PRIVATE_CASE_SENTINEL", "created_at": "2025-01-01T00:00:00Z", "status": "PRIVATE_HISTORY_SENTINEL", "urgency": "PRIVATE_URGENCY_SENTINEL"}]}
                    route.fulfill(status=200, content_type="application/json", body=json.dumps(fixture))
                elif req.url.startswith(url):
                    route.continue_()
                else:
                    route.abort()
            context.route("**/*", handle)
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(url, wait_until="networkidle", timeout=60000)
            card = page.locator("#working-card .psy-support")
            hub = page.locator("#blank-hub")
            card.get_by_text("PRIVATE HISTORY SENTINEL").wait_for()
            controls = card.locator(".psy-support__form input, .psy-support__form select, .psy-support__form textarea")
            assert controls.count() == 3
            select = card.get_by_label("Urgency")
            options = select.locator("option").all_inner_texts()
            assert options == ["Standard", "Priority", "Urgent"]
            assert select.input_value() == "standard"
            contact = card.locator(".psy-support__form input")
            summary = card.locator(".psy-support__form textarea")
            prompts = [contact.get_attribute("placeholder"), summary.get_attribute("placeholder")]
            assert prompts == ["Preferred contact method (optional)", "Describe the support or review you are requesting. Include only details necessary for a restricted reviewer to respond."]
            privacy = card.locator("header p").inner_text()
            emergency = card.locator(".psy-support__notice").inner_text()
            select.select_option("urgent")
            contact.fill("PRIVATE_CONTACT_SENTINEL")
            summary.fill("PRIVATE_SUMMARY_SENTINEL")
            page.evaluate('''() => {
  localStorage.setItem('unrelated-draft', 'PRIVATE_STORED_DRAFT_SENTINEL');
  sessionStorage.setItem('unrelated-session', 'PRIVATE_STORED_SESSION_SENTINEL');
  window.__storageWrites = [];
}''')
            values = controls.evaluate_all("nodes => nodes.map(node => node.value)")
            initial_calls = list(api_calls)
            # React development mode may run the initial loading effect twice.
            assert initial_calls and all(method == "GET" for method, _ in initial_calls)
            assert hub.locator("button").is_disabled()
            assert hub.locator('optgroup[label="Confidential support"] option').get_attribute("value") == "psychosocial_support_request"
            hub.locator("select").select_option("psychosocial_support_request")
            for source, button in [
                ("card", card.get_by_role("button", name="Print / Save blank psychosocial support PDF", exact=True)),
                ("hub", hub.get_by_role("button", name="Print / Save blank PDF", exact=True)),
            ]:
                with page.expect_popup(timeout=15000) as event:
                    button.click()
                popup = event.value
                popup.wait_for_function("window.__printed === true", timeout=15000)
                popup.emulate_media(media="print")
                text = normalized(popup.locator("body").inner_text())
                html = popup.content()
                assert "sentinel" not in normalized(html), (source, "private content leaked")
                assert popup.locator(".blank-psychosocial .blank-request-field").count() == 3
                assert popup.locator(".blank-psychosocial .blank-request-options span").all_inner_texts() == ["☐ " + option for option in options]
                assert popup.locator("input, select, textarea, button").count() == 0
                assert popup.locator(".blank-request-header img").evaluate("img => img.complete && img.naturalWidth > 0")
                for item in ["Psychosocial support request", "Urgency", *options, *prompts, privacy, emergency,
                             "not a submission or approval", "restricted access protections do not apply", "Required in the online request"]:
                    assert normalized(item) in text, (source, "missing popup text", item)
                assert "request title" not in text and "reason (optional)" not in text
                assert controls.evaluate_all("nodes => nodes.map(node => node.value)") == values
                assert page.evaluate("localStorage.getItem('unrelated-draft')") == "PRIVATE_STORED_DRAFT_SENTINEL"
                assert page.evaluate("sessionStorage.getItem('unrelated-session')") == "PRIVATE_STORED_SESSION_SENTINEL"
                assert page.evaluate("window.__storageWrites") == []
                assert api_calls == initial_calls and not writes
                pdf = root / f"psychosocial-{source}.pdf"
                popup.pdf(path=str(pdf), format="A4", print_background=True)
                pdftext = normalized(subprocess.check_output(["pdftotext", "-layout", str(pdf), "-"], text=True))
                for item in ["Psychosocial support request", "Urgency", *options, *prompts, privacy, emergency,
                             "not a submission or approval", "restricted access protections do not apply"]:
                    assert normalized(item) in pdftext, (source, "missing PDF text", item)
                assert "sentinel" not in pdftext
                pages = subprocess.check_output(["pdfinfo", str(pdf)], text=True)
                assert "Pages:           1" in pages, pages
                print("PASS", source, "three real fields, all unselected options, privacy, emergency notice, one-page PDF", flush=True)
                popup.close()
            page.evaluate("window.open = () => null")
            card.get_by_role("button", name="Print / Save blank psychosocial support PDF", exact=True).click()
            assert "Allow pop-ups" in card.get_by_role("alert").inner_text()
            assert controls.evaluate_all("nodes => nodes.map(node => node.value)") == values
            assert page.evaluate("window.__storageWrites") == []
            assert api_calls == initial_calls and not writes, (api_calls, writes)
            assert not errors, errors
            context.close()
            browser.close()
            print("PASS popup-blocked recovery; no writes, extra API calls or submission; live draft retained", flush=True)
    except Exception:
        log.flush()
        print("\n--- fixture server log ---\n" + (root / "server.log").read_text()[-12000:], flush=True)
        raise
    finally:
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        log.close()
