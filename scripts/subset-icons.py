"""Regenerate the local icon subset with fonttools[woff]."""
from pathlib import Path
import re
from fontTools import subset
from fontTools.ttLib import TTFont

root = Path(__file__).resolve().parents[1] / 'public'
vendor = root / 'vendor/fontawesome'
css = (vendor/'css/all.min.css').read_text(encoding='utf8')
used = {'fa-mobile-alt', 'fa-desktop'}
for pattern in ('*.html', 'js/*.js', 'css/*.css'):
    for path in root.glob(pattern):
        if not path.name.startswith(('icon_test','google')):
            used.update(re.findall(r'\bfa-[a-z0-9-]+', path.read_text(encoding='utf8')))

points = set()
def filter_rule(m):
    if not used.intersection(re.findall(r'fa-[a-z0-9-]+', m[1])):
        return ''
    points.add(int(m[2],16))
    return m[0]

css = re.sub(r'((?:\.fa-[\w-]+:before,?)+)\{content:"\\([a-f0-9]+)"\}',filter_rule,css)
assert len(points) > 40
for name in ('solid-900','brands-400','regular-400'):
    src = vendor/f'webfonts/fa-{name}.ttf'
    font = TTFont(src)
    opts = subset.Options()
    opts.name_IDs = ['*']
    sub = subset.Subsetter(options=opts)
    sub.populate(unicodes=points)
    sub.subset(font)
    font.flavor = 'woff2'
    font.save(vendor/f'webfonts/site-{name}.woff2')
    css = css.replace('webfonts/fa-'+name+'.woff2','webfonts/site-'+name+'.woff2')

(vendor/'css/site.css').write_text(css, encoding='utf8')
print(len(points), 'icon code points')
