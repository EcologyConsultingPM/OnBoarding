#!/usr/bin/env python3
"""Generate the blank induction *draft* from the portal's draft content.

The shared onboarding source had headings but no items when authored. This
script intentionally produces a review draft, not an approved checklist.
"""
import json
import subprocess
from pathlib import Path
from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Mm, Pt, RGBColor

ROOT = Path(__file__).resolve().parents[1]
OUT = Path('/home/ubuntu/deliverables/induction-blank')
OUT.mkdir(parents=True, exist_ok=True)
raw = subprocess.check_output(['node', '--input-type=module', '-e', 'import {DRAFT_INDUCTION_PHASES as d} from "./lib/blankInductionDraft.mjs";console.log(JSON.stringify(d))'], cwd=ROOT, text=True)
phases = json.loads(raw)
assert [len(p['sections']) for p in phases] == [2, 6, 1, 2, 3], 'Review pagination when checklist structure changes.'

def shade(cell, fill):
    tcpr = cell._tc.get_or_add_tcPr()
    shd = tcpr.find(qn('w:shd'))
    if shd is None:
        shd = OxmlElement('w:shd'); tcpr.append(shd)
    shd.set(qn('w:fill'), fill)

def border_table(table, color='CDD5DB'):
    pr = table._tbl.tblPr
    borders = pr.first_child_found_in('w:tblBorders')
    if borders is None:
        borders = OxmlElement('w:tblBorders'); pr.append(borders)
    for edge in ('top', 'left', 'bottom', 'right', 'insideH', 'insideV'):
        el = OxmlElement('w:' + edge); el.set(qn('w:val'), 'single'); el.set(qn('w:sz'), '5'); el.set(qn('w:color'), color); borders.append(el)
    margins = OxmlElement('w:tblCellMar')
    for edge, val in [('top',35),('bottom',35),('left',75),('right',75)]:
        el = OxmlElement('w:' + edge); el.set(qn('w:w'), str(val)); el.set(qn('w:type'), 'dxa'); margins.append(el)
    pr.append(margins)

def no_split(row):
    trpr = row._tr.get_or_add_trPr()
    trpr.append(OxmlElement('w:cantSplit'))

def para(text='', size=9, bold=False, color='243038', after=0, before=0):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(before); p.paragraph_format.space_after = Pt(after)
    p.paragraph_format.line_spacing = 1.05
    r = p.add_run(text); r.bold = bold; r.font.size = Pt(size); r.font.color.rgb = RGBColor.from_string(color)
    return p

def set_text(cell, text, bold=False, color='243038', size=9):
    cell.text = ''
    p = cell.paragraphs[0]; p.paragraph_format.space_before = Pt(0); p.paragraph_format.space_after = Pt(0); p.paragraph_format.line_spacing = 1.0
    r = p.add_run(text); r.bold = bold; r.font.size = Pt(size); r.font.color.rgb = RGBColor.from_string(color)
    cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
    return p

def phase_heading(phase, continued=False):
    table = doc.add_table(rows=1, cols=1)
    table.autofit = False; table.columns[0].width = Inches(10.62)
    c = table.cell(0,0); shade(c,'2F7D3F')
    text = phase['label'] + (' (continued)' if continued else '') + ('   |   ' + phase['subtitle'] if phase.get('subtitle') else '')
    set_text(c, text, True, 'FFFFFF', 11)
    no_split(table.rows[0])

def section_table(section):
    p = para(section['title'], 9.5, True, '244C32', before=3, after=1)
    p.paragraph_format.keep_with_next = True
    table = doc.add_table(rows=1, cols=4)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER; table.autofit = False
    widths = [0.55, 5.37, 1.25, 3.45]
    for col,w in zip(table.columns,widths): col.width = Inches(w)
    for i, title in enumerate(['Done', 'Item', 'Date', 'Notes']):
        cell = table.rows[0].cells[i]; cell.width = Inches(widths[i]); shade(cell,'E9F0E9'); set_text(cell,title,True,'44574C',8)
    trpr = table.rows[0]._tr.get_or_add_trPr(); trpr.append(OxmlElement('w:tblHeader'))
    no_split(table.rows[0]); border_table(table)
    for item in section['items']:
        row = table.add_row(); no_split(row)
        for cell,w in zip(row.cells,widths): cell.width = Inches(w)
        p = set_text(row.cells[0], '☐', size=11); p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.runs[0].font.name = 'DejaVu Sans'
        set_text(row.cells[1], item, size=9)
        set_text(row.cells[2], '', size=9); set_text(row.cells[3], '', size=9)

def fields(rows):
    table = doc.add_table(rows=len(rows),cols=2); table.autofit=False; border_table(table)
    for row, values in zip(table.rows,rows):
        no_split(row)
        for cell,value in zip(row.cells,values): set_text(cell,value,False,'243038',9)
    return table

def signoff():
    para('Induction sign-off',11,True,'244C32',before=8,after=4)
    para('Complete the fields below after the checklist has been reviewed and completed.',8.5,after=4)
    fields([('Employee name: __________________________________', 'Employee signature: ________________________   Date: __________'),('Facilitator name: _________________________________', 'Facilitator signature: _______________________   Date: __________')])

doc = Document()
sec = doc.sections[0]
sec.orientation = WD_ORIENT.LANDSCAPE; sec.page_width = Mm(297); sec.page_height = Mm(210)
sec.top_margin = Mm(19); sec.bottom_margin = Mm(16); sec.left_margin = Mm(13); sec.right_margin = Mm(13)
sec.header_distance = Mm(7); sec.footer_distance = Mm(7)
normal = doc.styles['Normal']; normal.font.name = 'Arial'; normal.font.size = Pt(9)
normal.paragraph_format.space_after = Pt(0)
# Header and footer are linked to the SWMS: company logo, green rule and grey document control.
header = sec.header
hp = header.paragraphs[0]
hp.paragraph_format.space_after = Pt(2)
hp.add_run().add_picture(str(ROOT/'public/logo.png'),width=Mm(37))
hp.add_run(' ' * 75 + 'STAFF INDUCTION  |  DRAFT FOR REVIEW').font.size = Pt(8)
ppr = hp._p.get_or_add_pPr(); pb = OxmlElement('w:pBdr'); bottom = OxmlElement('w:bottom')
for k,v in [('val','single'),('sz','14'),('space','3'),('color','2F7D3F')]: bottom.set(qn('w:'+k),v)
pb.append(bottom); ppr.append(pb)
footer = sec.footer.paragraphs[0]; footer.paragraph_format.space_before = Pt(2)
fr = footer.add_run('Ecology Consulting Pty Ltd · ABN 68 647 633 163 · ecologyconsulting.au' + ' '*16 + 'DRAFT FOR REVIEW · Uncontrolled when printed'); fr.font.size = Pt(8); fr.font.color.rgb=RGBColor.from_string('82909B')
ppr = footer._p.get_or_add_pPr(); pb = OxmlElement('w:pBdr'); top = OxmlElement('w:top')
for k,v in [('val','single'),('sz','5'),('space','3'),('color','CDD5DB')]: top.set(qn('w:'+k),v)
pb.append(top); ppr.append(pb)
para('Staff Induction Checklist',20,True,'244C32',after=2)
para('DRAFT FOR REVIEW  ·  BLANK COPY  ·  NO STAFF DATA',9,True,'A46F21',after=4)
notice = doc.add_table(rows=1,cols=1); notice.autofit=False; shade(notice.cell(0,0),'FFF6DF'); border_table(notice,'E6D5AA')
set_text(notice.cell(0,0),'The portal’s shared checklist currently has no configured steps. The headings reflect its structure; the steps below are proposed wording for review, not an approved checklist or evidence of completion.',False,'634C27',9)
para('',size=3,after=0)
fields([('Employee name: __________________________________', 'Position / role: ___________________________________'),('Commencement date: ______________________________', 'Induction facilitator: ______________________________')])
para('',size=3,after=1)
# Fixed page groups retain the exact phase/section/item ordering and keep the
# current snapshot readable in landscape A4.
phase_heading(phases[0])
for section in phases[0]['sections']: section_table(section)
phase_heading(phases[1])
for section in phases[1]['sections'][:2]: section_table(section)
doc.add_page_break()
phase_heading(phases[1], continued=True)
for section in phases[1]['sections'][2:]: section_table(section)
phase_heading(phases[2])
for section in phases[2]['sections']: section_table(section)
doc.add_page_break()
for phase in phases[3:]:
    phase_heading(phase)
    for section in phase['sections']: section_table(section)
signoff()
doc.core_properties.title = 'Staff Induction Checklist — Blank draft for review'
doc.core_properties.subject = 'Proposed checklist wording; no staff data'
doc.core_properties.author = 'Draft for review'
doc.save(OUT/'Staff_Induction_Checklist_DRAFT.docx')
print(OUT/'Staff_Induction_Checklist_DRAFT.docx')
