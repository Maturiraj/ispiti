"""Trajanje i bodovi hrvatskog ispita po roku, očitani iz javnih knjižica NCVVO-a.

    python3 scripts/qa/hrv-rokovi-iz-knjizica.py <paketi.csv> <mapa za preuzimanje> [--zapisi]

Popis paketa je Maturiraj/podaci, rokovi/HRV.csv. Potreban je `pdftotext`.
U data/rokovi.json upisuje samo ono što knjižica izričito navodi i to briše s popisa
`nepotvrdeno`; `izvor` čuva poveznice paketa, a `stranice` stranicu PDF-a na kojoj piše trajanje.
Rok bez jednoznačnog podatka ostaje nepotvrđen.
"""
import csv, json, os, re, subprocess, sys, zipfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

DATA = Path(__file__).resolve().parents[2] / 'app/discere/hrvatski/simulator/data/rokovi.json'
SEASON = {'I': 'ljeto', 'II': 'jesen', 'zimski': 'zima'}
MINUTES = re.compile(r'(?:traje|predviđeno je)\s+(\d{2,3})\s+minut')
SKIP = re.compile(r'list|klju|odluk|ocjenj|koncept|obrazl', re.I)


def rok_key(row):
    level = '' if int(row[1]) >= 2023 else '_A' if 'viša' in row[3] else '_B'
    return f'{row[1]}_{SEASON[row[2]]}{level}'


def read(row, folder):
    """Vraća (rok, poveznica, [(cjelina, polje, vrijednost, stranica)])."""
    file = folder / f'{row[6]}.zip'
    if not file.exists():
        subprocess.run(['curl', '-sSL', '-m', '90', '--fail', '-o', file, row[8]], check=True)
    found = []
    with zipfile.ZipFile(file) as package:
        for name in package.namelist():
            if not name.lower().endswith('.pdf') or SKIP.search(os.path.basename(name)):
                continue
            text = subprocess.run(['pdftotext', '-layout', '-', '-'], input=package.read(name),
                                  capture_output=True).stdout.decode('utf8', 'replace')
            for number, page in enumerate(text.split('\f'), 1):
                flat = re.sub(r'\s+', ' ', page)
                match = MINUTES.search(flat)
                if not match:
                    continue
                part = 'esej' if re.search(r'školsk\w+ esej', flat[:900], re.I) else 'sazetak' if re.search(r'sažet', flat[:900], re.I) else 'test'
                found.append((part, 'minutes', int(match[1]), number))
                # Knjižice od 2023. uz svaki zadatak navode „(1 bod)”.
                points = len(re.findall(r'\(1 bod\)', text))
                if part == 'test' and points:
                    found.append((part, 'points', points, None))
                break
    return rok_key(row), row[8], found


def main():
    packages, folder = Path(sys.argv[1]), Path(sys.argv[2])
    folder.mkdir(parents=True, exist_ok=True)
    data = json.loads(DATA.read_text(encoding='utf8'))
    with open(packages, encoding='utf-8-sig') as source:
        rows = [row for row in csv.reader(source) if len(row) > 8 and row[4] == 'ZIP' and row[2] in SEASON]
    rows = [row for row in rows if rok_key(row) in data]
    values, sources, pages = defaultdict(set), defaultdict(set), defaultdict(dict)
    with ThreadPoolExecutor(6) as pool:
        for key, url, found in pool.map(lambda row: read(row, folder), rows):
            for part, field, value, page in found:
                values[key, part, field].add(value)
                sources[key].add(url)
                if page:
                    pages[key][part] = page
    changed = 0
    for key, rok in data.items():
        for block in rok['blocks']:
            for field in ('minutes', 'points'):
                name, found = f"{block['id']}.{field}", values[key, block['id'], field]
                if len(found) != 1:
                    if field == 'minutes':
                        print(f'{key} {name}: {sorted(found) or "nije navedeno"}')
                    continue
                value = next(iter(found))
                changed += value != block[field]
                block[field] = value
                rok['nepotvrdeno'] = [item for item in rok['nepotvrdeno'] if item != name]
        if sources[key]:
            rok['izvor'] = sorted(sources[key])
            rok['stranice'] = {block['id']: pages[key][block['id']] for block in rok['blocks'] if block['id'] in pages[key]}
    print(f'Promijenjenih vrijednosti: {changed}')
    if '--zapisi' in sys.argv:
        lines = (f' {json.dumps(key)}: {json.dumps(rok, ensure_ascii=False, separators=(",", ":"))}' for key, rok in data.items())
        DATA.write_text('{\n' + ',\n'.join(lines) + '\n}\n', encoding='utf8')


if __name__ == '__main__':
    main()
