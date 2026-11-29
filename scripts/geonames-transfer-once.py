import zipfile, re, unicodedata, hashlib, pathlib
p=pathlib.Path('/tmp/movaro-geonames.zip')
region_names='''88|Ярославская область
86|Воронежская область
85|Вологодская область
84|Волгоградская область
81|Ульяновская область
80|Удмуртская Республика
77|Тверская область
76|Тульская область
73|Республика Татарстан
72|Тамбовская область
70|Ставропольский край
69|Смоленская область
67|Саратовская область
65|Самарская область
62|Рязанская область
61|Ростовская область
60|Псковская область
90|Пермский край
57|Пензенская область
56|Орловская область
55|Оренбургская область
52|Новгородская область
68|Республика Северная Осетия — Алания
50|Ненецкий автономный округ
49|Мурманская область
48|Москва
47|Московская область
46|Республика Мордовия
45|Республика Марий Эл
43|Липецкая область
42|Ленинградская область
66|Санкт-Петербург
41|Курская область
38|Краснодарский край
37|Костромская область
34|Республика Коми
33|Кировская область
28|Республика Карелия
27|Карачаево-Черкесская Республика
25|Калужская область
24|Республика Калмыкия
23|Калининградская область
22|Кабардино-Балкарская Республика
21|Ивановская область
19|Республика Ингушетия
51|Нижегородская область
17|Республика Дагестан
16|Чувашская Республика
12|Чеченская Республика
10|Брянская область
09|Белгородская область
08|Республика Башкортостан
07|Астраханская область
06|Архангельская область
01|Республика Адыгея
83|Владимирская область
87|Ямало-Ненецкий автономный округ
78|Тюменская область
79|Республика Тыва
75|Томская область
71|Свердловская область
54|Омская область
53|Новосибирская область
40|Курганская область
91|Красноярский край
32|Ханты-Мансийский автономный округ — Югра
31|Республика Хакасия
29|Кемеровская область — Кузбасс
03|Республика Алтай
13|Челябинская область
04|Алтайский край
63|Республика Саха (Якутия)
59|Приморский край
30|Хабаровский край
20|Иркутская область
89|Еврейская автономная область
05|Амурская область
11|Республика Бурятия
64|Сахалинская область
44|Магаданская область
92|Камчатский край
15|Чукотский автономный округ
93|Забайкальский край'''
region_names=dict(x.split('|',1) for x in region_names.splitlines())
allowed={'PPL','PPLA','PPLA2','PPLA3','PPLA4','PPLC','PPLL','PPLF','PPLR','PPLW'}
with zipfile.ZipFile(p) as z:
    entry=z.getinfo('RU.txt')
    assert entry.file_size == 61890207
    raw=z.read(entry)
rawsha=hashlib.sha256(raw).hexdigest()
assert rawsha == '0b6ec2793bbf216a38c283372c849ae7e1affba56904bc8131d670892b27d45e', 'Source differs from supplied RU.txt'
rows=[l.decode('utf-8').rstrip('\r\n').split('\t') for l in raw.splitlines(keepends=True)]
assert all(len(r)==19 for r in rows)
assert len({r[0] for r in rows})==len(rows)==413139
regions={r[10]:r for r in rows if r[6:9]==['A','ADM1','RU']}
assert set(regions)==set(region_names)
letters=dict(zip('абвгдежзийклмнопрстуфхцчшщъыьэюяё', ['a','b','v','g','d','e','zh','z','i','y','k','l','m','n','o','p','r','s','t','u','f','kh','ts','ch','sh','shch','','y','','e','yu','ya','yo']))
ru_re=re.compile(r'^[А-Яа-яЁё\d\s\-‐‑–—.,()«»\'’]+$')
def ru(s): return bool(ru_re.fullmatch(s) and re.search('[А-Яа-яЁё]',s))
def latin_key(s):
    s=''.join(c for c in unicodedata.normalize('NFKD',s.lower()) if not unicodedata.combining(c))
    return re.sub('[^a-z0-9]','',s).replace('iy','y').replace('ii','y').replace('ij','y').replace('yj','y')
def cy_key(s): return latin_key(''.join(letters.get(c,c) for c in s.lower()))
manual={'524901':'Москва','498817':'Санкт-Петербург','500096':'Рязань'}
loc=[]
for r in rows:
    if r[6]!='P' or r[8]!='RU' or r[7] not in allowed: continue
    if r[10] not in regions: continue
    primary=r[1].strip()
    variants=sorted({n.strip() for n in r[3].split(',') if ru(n.strip())})
    if r[0] in manual and manual[r[0]] in variants: name=manual[r[0]]
    elif ru(primary): name=primary
    else:
        key={latin_key(primary),latin_key(r[2])}
        matching=[n for n in variants if cy_key(n) in key]
        if len(matching)==1: name=matching[0]
        elif len(variants)==1: name=variants[0]
        else: name=primary
    assert name and len(name)<=300 and '\x00' not in name and not any(ord(c)<32 for c in name)
    loc.append((r[0],regions[r[10]][0],name))
assert len({x[0] for x in loc})==len(loc)==188925
assert len(regions)==83
sha='99b925fae3fbe9690cc792a4d79aff14991e32cf014c59e85d528371527ef248'
def q(s): return "'"+s.replace("'","''")+"'"
def batches(rows,n=500):
    for i in range(0,len(rows),n): yield rows[i:i+n]
folder=pathlib.Path('packages/database/prisma/migrations/20261129220000_geonames_seed')
folder.mkdir(exist_ok=True)
with (folder/'migration.sql').open('x',encoding='utf-8',newline='\n') as f:
    f.write(f'''-- GeoNames (https://www.geonames.org/), RU.zip, provided 2026-11-29.
-- CC BY 4.0: https://creativecommons.org/licenses/by/4.0/
-- Adapted: selected ADM1 and populated-place codes; mapped region names to Russian,
-- selected existing Cyrillic aliases where possible; retained source names otherwise.
-- Source data provided as-is, without guarantee of accuracy or completeness.
-- Archive SHA-256: {sha}
-- RU.txt SHA-256: {rawsha}
BEGIN;
SET LOCAL standard_conforming_strings = on;

''')
    f.write('INSERT INTO regions (id, country_code, source, source_id, name)\nSELECT gen_random_uuid(), \'RU\', \'geonames\', input.source_id, input.name\nFROM (VALUES\n')
    f.write(',\n'.join('  ('+q(r[0])+', '+q(region_names[k])+')' for k,r in sorted(regions.items())))
    f.write('\n) AS input(source_id, name)\nON CONFLICT (source, source_id) DO NOTHING;\n\n')
    for batch in batches(sorted(loc,key=lambda x:int(x[0]))):
        f.write("INSERT INTO localities (id, region_id, source, source_id, name)\nSELECT gen_random_uuid(), r.id, 'geonames', input.source_id, input.name\nFROM (VALUES\n")
        f.write(',\n'.join('  ('+', '.join(map(q,x))+')' for x in batch))
        f.write("\n) AS input(source_id, region_source_id, name)\nJOIN regions r ON r.source = 'geonames' AND r.country_code = 'RU'\n  AND r.source_id = input.region_source_id\nON CONFLICT (source, source_id) DO NOTHING;\n\n")
    f.write(f"DO $$\nBEGIN\n  IF (SELECT count(*) FROM regions WHERE source = 'geonames') <> {len(regions)}\n     OR (SELECT count(*) FROM localities WHERE source = 'geonames') <> {len(loc)} THEN\n    RAISE EXCEPTION 'GeoNames seed count mismatch';\n  END IF;\nEND;\n$$;\n\nCOMMIT;\n")
assert hashlib.sha256((folder/'migration.sql').read_bytes()).hexdigest() == 'd95a8a98d227b4ba0f3e1e6642ae93f5292d673607521ea945db483581b5eb04', 'Migration differs from locally prepared file'
print('Verified exact migration SHA-256 and source RU.txt SHA-256.')
