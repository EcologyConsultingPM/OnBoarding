# WHS blank printing and flora SWMS activity

## Blank copies

In **WHS & EC Forms**, choose a form in the hub's **Blank form** selector and use **Print / Save blank PDF**, or use the matching control on the open form. The browser opens a separate, fresh blank document; choose **Save as PDF** in the print dialog. No submission, approval or draft clearing is involved. The current form and its saved draft are left unchanged. A printed copy is uncontrolled; follow current WHS procedures and the organisation's record-filing process.

The hub covers all 11 form entries: Daily Risk Assessment & Toolbox Talk, Psychosocial Self Risk Assessment, Journey Management Plan, Pre-Mobilisation Checklist, Site-specific Emergency Response Plan, Incident Report, Office Risk Assessment, Job Safety Analysis, First Aid Kit Checks, Generic SWMS, and Biological Hazard and Hotspot Register. The blank first-aid copy includes all three kit inventories; complete only kits actually inspected. The biological form includes every event-category section; complete those relevant to the event. The psychosocial copy covers the worker's initial self-assessment, not the later interactive WHS review, consultation or close-out stages. A paper copy does not reproduce server-side workflow gates, record ownership, evidence uploading, review, notifications or electronic submission.

The same selector and the Service Requests page also offer blank leave, training, equipment, task, other and remote/delivery request forms. Their fields and choices follow the online request definitions; a paper copy is not a request submission or approval.

The confidential psychosocial support request also has a separate blank copy in the selector and on its card. Keep any completed paper copy secure and use the online confidential request workflow to submit it.

## Completed records

In Admin Portal → WHS Monitoring, use **Print / Save PDF** on an available saved form or listed first-aid check. The corporate-styled document includes the stored fields, conditional data, signatures and supported embedded images. Verified current Generic SWMS records include their controlled layout and a stored-data appendix; other records are a transcription, not a facsimile. External attachments are identified as references and are not fetched. An unsupported or unreadable embedded image stops printing rather than silently omitting it.

The monitor lists the most recent 200 first-aid checks. Older checks need their existing records workflow. First-aid inventory descriptions are not stored with the saved item references, so the printout does not invent descriptions. The separate legacy toolbox-talk queue has no available full-record reader; toolbox talks saved in the submitted-forms register can be printed. The biological register keeps its separate existing print workflow and warns if private photos have not been loaded. Incident and controlled WHS draft queue records are available only while awaiting review.

## Generic SWMS

The Generic SWMS has its own **Print / Save blank PDF** control. It produces the base SWMS with empty project, worker, date, signature and tick fields. Select **Flora, vegetation and weed assessments** first to include its activity/hazard/risk/control addendum in the blank copy. The base and selected versions use the existing isolated A4 landscape print exporter. Choose Landscape and enable background graphics in the browser print settings. The separate completed-print and HTML export controls still validate the completed form.

The 15 supplied rows are a separately identified immutable activity addendum (`flora-vegetation-weed-assessments-v1`), not edits to the pinned EC-SWMS00 source. The selection is retained with new signed records and used when exporting them. Records without this identifier continue to render the original base template. Controls from the base SWMS and any applicable task-specific SWMS continue to apply; where requirements differ, use the stricter applicable control. Changing the selected activity after signing asks for confirmation and invalidates the existing crew signatures and their signing dates; other draft values are retained.

## Local verification

Run `node scripts/check_swms_flora_blank_20261208.mjs` and `node scripts/check_swms_flora_api_20261208.mjs` for the activity and mocked API contracts. Run `python3 scripts/check_whs_blank_print_20261208_browser.py` for an offline Chromium/Playwright test using a temporary local fixture; it prints all 11 forms to PDF, checks content and blankness, checks draft preservation and exercises generic, selected and completed SWMS exports. No production data, services or credentials are used.
