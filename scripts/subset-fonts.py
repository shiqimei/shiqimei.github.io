#!/usr/bin/env python3
"""Small "core" copies of the Latin web fonts every page loads first (BLO-36).

    python3 scripts/subset-fonts.py        (needs fontTools: pip install fonttools brotli)

Lighthouse on phones counts every font that finishes before a post's hero image paints, so the
three Latin files cost post pages about 1 s of simulated LCP (221 KB). This writes, for
source-serif-4-latin, source-serif-4-latin-italic and inter-latin, fonts/<name>-core.woff2:
  - only the characters the built site uses (pages, js, search files; not CJK), within the
    original face's unicode-range;
  - without the outline variations for weights lighter than 400 (the gvar entries whose
    region lies below the default weight). Every @font-face of these families names one weight
    (400, 500 or 600), and those entries add exactly zero at 400 and above, so nothing rendered
    changes. Nothing else is touched (no instancing: that re-rounds deltas and moved glyphs by
    up to 1 unit, which screenshots caught);
  - the OpenType features browsers apply by default (the CSS asks for no others).
Glyphs, spacing and kerning are the same as in the original file.

css/style.css gets one "core" @font-face per file, right after the original one, with the core
file's unicode-range. When ranges overlap the browser tries the face declared last first, so
it uses the core file, and downloads the original (unchanged Google file) only for a character
the core file does not have. `node scripts/check-perf.js --report` lists such characters;
run this script again after a post adds some, then `npm run build`.
"""
import html
import pathlib
import re
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
FACES = ['source-serif-4-latin', 'source-serif-4-latin-italic', 'inter-latin']
SKIP_DIRS = {'node_modules', '.git', '.lighthouseci', 'src', 'templates', 'scripts', 'fonts', 'images'}
CORE_MARK = '/* core: characters the site uses, made by scripts/subset-fonts.py */'


def site_chars():
    chars = set()
    for p in ROOT.rglob('*'):
        rel = p.relative_to(ROOT).parts
        if SKIP_DIRS & set(rel[:-1]) or not p.is_file():
            continue
        if p.suffix in ('.html', '.js') or (p.suffix == '.json' and p.name.startswith('search')):
            chars |= set(html.unescape(p.read_text(errors='ignore')))
    return {ord(c) for c in chars if 0x20 <= ord(c) < 0x2E80}


def parse_range(text):
    out = set()
    for part in text.split(','):
        a, _, b = part.strip()[2:].partition('-')
        out |= set(range(int(a, 16), int(b or a, 16) + 1))
    return out


def format_range(cps):
    cps = sorted(cps)
    out, i = [], 0
    while i < len(cps):
        j = i
        while j + 1 < len(cps) and cps[j + 1] == cps[j] + 1:
            j += 1
        out.append('U+%04X' % cps[i] if i == j else 'U+%04X-%04X' % (cps[i], cps[j]))
        i = j + 1
    return ', '.join(out)


def main():
    css_path = ROOT / 'css/style.css'
    css = css_path.read_text()
    # Drop core faces from an earlier run
    css = re.sub(r'\n' + re.escape(CORE_MARK) + r'\n@font-face \{[^}]*\}', '', css)
    used = site_chars()
    for name in FACES:
        src = ROOT / 'fonts' / f'{name}.woff2'
        faces = re.findall(r'@font-face \{[^}]*url\(\.\./fonts/%s\.woff2\)[^}]*\}' % re.escape(name), css)
        rng = re.search(r'unicode-range:\s*([^;]+);', faces[0]).group(1)
        keep = used & parse_range(rng)

        font = TTFont(src)
        if 'gvar' in font and any(a.axisTag == 'wght' for a in font['fvar'].axes):
            gvar = font['gvar']
            for glyph, tvs in gvar.variations.items():
                # (start, peak, end) in normalized coordinates; peak < 0: only weights below the default
                gvar.variations[glyph] = [tv for tv in tvs if tv.axes.get('wght', (0, 0, 0))[1] >= 0]
        options = subset.Options()
        options.flavor = 'woff2'
        # Keep the .notdef box: the core face is the page's primary font, so Chrome draws a
        # character no font has (U+0D9E in the ralph post) with this file's .notdef
        options.notdef_outline = True
        sub = subset.Subsetter(options)
        sub.populate(unicodes=keep)
        sub.subset(font)
        out = ROOT / 'fonts' / f'{name}-core.woff2'
        font.flavor = 'woff2'
        font.save(out)

        # One core face after each face of this file (one per weight: 400, 500, 600)
        for face in faces:
            core_face = face.replace(f'{name}.woff2', f'{name}-core.woff2').replace(rng, format_range(keep))
            css = css.replace(face, face + '\n' + CORE_MARK + '\n' + core_face, 1)
        print(f'fonts/{name}-core.woff2: {out.stat().st_size} bytes, {len(keep)} characters (original {src.stat().st_size} bytes)')
    css_path.write_text(css)


if __name__ == '__main__':
    sys.exit(main())
