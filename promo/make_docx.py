#!/usr/bin/env python3
"""把 promo/演讲稿.md 排成两页以内的 Word。

用法：uv run --with python-docx python promo/make_docx.py
产物：promo/演讲稿.docx（A4，正文 10.5pt，标题用宋体，舞台指示用灰斜体）
"""
import re
from pathlib import Path

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

HERE = Path(__file__).resolve().parent
MD = HERE / "演讲稿.md"
OUT = HERE / "演讲稿.docx"

SERIF = "宋体"
LATIN = "Georgia"
BODY_PT = 10.5
HEAD_PT = 11
TITLE_PT = 15
GRAY = RGBColor(0x6E, 0x64, 0x58)
ACCENT = RGBColor(0x9A, 0x5B, 0x2E)


def set_font(run, name=SERIF, size=BODY_PT, bold=False, italic=False, color=None):
    run.font.name = name
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.italic = italic
    if color is not None:
        run.font.color.rgb = color
    rpr = run._element.get_or_add_rPr()
    rf = rpr.find(qn("w:rFonts"))
    if rf is None:
        rf = rpr.makeelement(qn("w:rFonts"), {})
        rpr.append(rf)
    rf.set(qn("w:ascii"), LATIN)
    rf.set(qn("w:hAnsi"), LATIN)
    rf.set(qn("w:eastAsia"), name)


def add_rich(par, text, size=BODY_PT, color=None):
    """处理 **粗体** 标记，其余按常规字。"""
    for i, chunk in enumerate(re.split(r"\*\*", text)):
        if not chunk:
            continue
        run = par.add_run(chunk)
        set_font(run, size=size, bold=(i % 2 == 1), color=color)


def tight(par, before=0, after=2, line=1.0):
    pf = par.paragraph_format
    pf.space_before = Pt(before)
    pf.space_after = Pt(after)
    pf.line_spacing = line
    pf.first_line_indent = Cm(0)
    return par


def main():
    doc = Document()
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Cm(21), Cm(29.7)
    sec.top_margin, sec.bottom_margin = Cm(1.3), Cm(1.1)
    sec.left_margin, sec.right_margin = Cm(1.8), Cm(1.8)

    normal = doc.styles["Normal"]
    normal.font.name = SERIF
    normal.font.size = Pt(BODY_PT)
    normal.element.rPr.rFonts.set(qn("w:eastAsia"), SERIF)

    lines = MD.read_text(encoding="utf-8").splitlines()
    pending_sub = None
    first_heading = True

    for raw in lines:
        line = raw.rstrip()
        if not line.strip():
            continue

        if line.startswith("# "):
            p = tight(doc.add_paragraph(), before=0, after=6, line=1.0)
            run = p.add_run(line[2:].strip())
            set_font(run, size=TITLE_PT, bold=True)
            continue

        if line.startswith("#### "):
            pending_sub = line[5:].strip()
            continue

        if line.startswith("## "):
            p = tight(doc.add_paragraph(), before=(3 if first_heading else 5), after=1, line=1.0)
            first_heading = False
            run = p.add_run(line[3:].strip())
            set_font(run, size=HEAD_PT, bold=True, color=ACCENT)
            continue

        # 舞台指示：不念的句子
        if re.fullmatch(r"（?回到\s*PPT）?|to html", line.strip()):
            p = tight(doc.add_paragraph(), before=2, after=2, line=1.0)
            run = p.add_run("［" + line.strip().strip("（）") + "］")
            set_font(run, size=9, italic=True, color=GRAY)
            continue

        p = tight(doc.add_paragraph())
        if pending_sub:
            run = p.add_run(pending_sub + "　")
            set_font(run, size=BODY_PT, bold=True)
            pending_sub = None
        add_rich(p, line.strip())

    doc.save(OUT)
    print("saved", OUT)


if __name__ == "__main__":
    main()
