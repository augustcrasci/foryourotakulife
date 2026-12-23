"""Parse bounded public imas-db pages. No network or user-data writes."""
import hashlib
import json
import re
import sys
from datetime import date
from urllib.parse import urljoin
from bs4 import BeautifulSoup

def text(node):
    return node.get_text(' ', strip=True) if node else ''

def identity(kind, value):
    return 'imasdb:history:' + kind + ':' + hashlib.sha256(value.encode()).hexdigest()[:32]

def dates(raw):
    result = []
    for m in re.finditer(r'(\d{4})/(\d{1,2})/(\d{1,2})(?:\([^)]*\))?(?:[・、]\s*(\d{1,2})(?:\([^)]*\))?)?', raw):
        for day in [m[3], m[4]]:
            if day:
                try:
                    result.append(date(int(m[1]), int(m[2]), int(day)).isoformat())
                except ValueError:
                    pass
    return sorted(set(result))

def people(node):
    return list({s['data-person-id']: {'sourceId': s['data-person-id'], 'name': text(s), 'credit': s.get('title', '')} for s in node.select('[data-person-id]')}.values())

def parse(data):
    soup = BeautifulSoup(data['html'], 'html.parser')
    url, kind = data['url'], data['kind']
    title = text(soup.find('h1')).removeprefix('番組: ')
    items = []
    if kind == 'programs':
        table = soup.select_one('table#ipgTitleList')
        if not table:
            raise ValueError('프로그램 목록 표를 찾지 못했습니다.')
        category_match = re.search(r'/category/(\d+)$', url)
        headers = [text(h) for h in table.select('thead th')]
        if not all(label in headers for label in ['番組', '放送局', '次回放送']):
            raise ValueError('프로그램 목록의 제목 행을 확인할 수 없습니다.')
        for row in table.select('tbody > tr'):
            cells = row.find_all('td', recursive=False)
            if len(cells) != len(headers):
                raise ValueError('프로그램 목록의 열 구성이 변경되었습니다.')
            link = cells[0].find('a', href=re.compile(r'^/(?:bangumi/)?title/\d+$'))
            if not link:
                continue
            title_id = link['href'].rsplit('/', 1)[1]
            columns = dict(zip(headers, cells))
            # data-order is the display sort position, not the category URL ID.
            category_names = {'アイマス公式': '1', '個人(765AS)': '2', '個人(DS)': '3', '個人(シンデレラ)': '5', '個人(ミリオン)': '6', '個人(SideM)': '4', '個人(舞台俳優)': '8', '個人(シャニ)': '7', '個人(学園)': '9', 'その他': '0'}
            category = category_match[1] if category_match else category_names.get(text(columns.get('カテゴリ')), '')
            personality = cells[0].select_one('.additional')
            next_cell = columns.get('次回放送')
            items.append({'id': identity('program', title_id), 'kind': kind, 'titleId': title_id, 'title': text(link), 'categoryId': category, 'categoryLabel': title.removeprefix('番組一覧: ') if category_match else text(columns.get('カテゴリ')), 'personalities': people(personality) if personality else [], 'personalityText': text(personality).removeprefix('(パーソナリティ: ').removesuffix(')') if personality else '', 'station': text(columns.get('放送局')), 'firstStart': text(columns.get('初回開始')), 'firstEnd': text(columns.get('初回終了')), 'nextBroadcast': text(next_cell), 'sourceUrl': urljoin(url, link['href']), 'catalogUrl': url})
    elif kind == 'profile':
        title_id = re.search(r'/title/(\d+)$', url)[1]
        sections = {text(h): h.parent for h in soup.select('div.section > h2')}
        def section_body(label):
            section = sections.get(label)
            return '\n'.join(text(n) for n in section.find_all(['p', 'ul'], recursive=False)) if section else ''
        personality = sections.get('パーソナリティ')
        category = soup.find('a', href=re.compile(r'^/(?:bangumi/)?title/category/\d+$'))
        official = soup.find('a', string=re.compile('番組の公式サイト'))
        if not official:
            official = next((a for a in soup.select('a[href]') if text(a) == '番組の公式サイト'), None)
        if not soup.find('h1') or not category:
            raise ValueError('프로그램 기본 정보를 찾지 못했습니다.')
        links_section = sections.get('リンク')
        links = [{'label': text(a), 'url': urljoin(url, a['href'])} for a in links_section.select('a[href]') if '配信ページ' in text(a)] if links_section else []
        items.append({'id': identity('profile', title_id), 'kind': kind, 'titleId': title_id, 'title': title, 'categoryId': category['href'].rsplit('/', 1)[1], 'categoryLabel': text(category), 'personalities': people(personality) if personality else [], 'personalityText': section_body('パーソナリティ'), 'notes': section_body('その他補足情報'), 'officialUrl': urljoin(url, official['href']) if official else None, 'listenLinks': links, 'sourceUrl': url, 'episodeUrl': url + '/program'})
    elif kind == 'episodes':
        title_id = re.search(r'/title/(\d+)/program$', url)[1]
        table = soup.select_one('table.imas-ipg-onAirList')
        if not table:
            raise ValueError('방송 회차 표를 찾지 못했습니다. 기존 자료를 유지합니다.')
        for row in table.select('tbody > tr'):
            cells = row.find_all('td', recursive=False)
            if len(cells) != 3:
                raise ValueError('방송 회차 표의 열 구성이 변경되었습니다.')
            number, notes, raw = map(text, cells)
            first_line = next(cells[1].stripped_strings, '')
            category = 'main' if number else 'bonus' if re.search(r'おまけ|オマケ', first_line) else 'special'
            bonus_number = re.search(r'[#＃]\s*(\d+)', first_line) if category == 'bonus' else None
            source_number = number or (str(int(bonus_number[1])) if bonus_number else '')
            found = dates(raw)
            time = re.search(r'\b(\d{1,2}:\d{2})\b', raw)
            # Numbered episodes keep their ID even when broadcast notes/dates are corrected.
            locator = f'{title_id}|{category}|{source_number}' if source_number else f'{title_id}|{category}|{raw}'
            items.append({'id': identity('episode', locator), 'kind': 'episodes', 'titleId': title_id, 'title': f'{title} #{number}' if number else f'{title} · {first_line or "特別放送"}', 'programTitle': title, 'episodeNumber': number or None, 'category': category, 'date': found[0] if found else None, 'time': time[1] if time else None, 'rawDate': raw, 'notes': notes or None, 'mentionedPeople': people(cells[1]), 'sourceUrl': url})
    elif kind == 'catalog':
        for a in soup.select('li a[href]'):
            target = urljoin(url, a['href']).split('#')[0]
            if not re.fullmatch(r'https://imas-db\.jp/song/event/[A-Za-z0-9_-]+\.html', target):
                continue
            li = a.find_parent('li')
            raw = text(li.find(class_='date', recursive=False))
            if not raw:
                continue
            parent = li.find_parent('li', attrs={'data-brand-ids': True}) or li
            items.append({'id': identity('catalog', target), 'kind': 'catalog', 'title': a.get('title') or text(a), 'date': None, 'dateCandidates': dates(raw), 'rawDate': raw, 'brandIds': parent.get('data-brand-ids', ''), 'sourceUrl': target, 'catalogUrl': url})
        items = list({x['id']: x for x in items}.values())
    elif kind == 'setlist':
        main = soup.find('main') or soup
        prologue = next((text(p) for p in main.find_all('p', recursive=False) if re.search(r'\d{4}/\d{2}/\d{2}', text(p))), '')
        detail_dates = dates(prologue)
        catalog = data.get('catalog') or {}
        index_dates = catalog.get('dateCandidates', [])
        conflict = bool(index_dates and detail_dates and index_dates != detail_dates)
        for table in main.select('table.tracklist'):
            section = table.find_parent(class_='section')
            heading = section.find(['h2', 'h3']) if section else table.find_previous(['h2', 'h3'])
            label = text(heading) or 'セットリスト'
            tracks = []
            for row in table.select('tbody > tr'):
                cells = row.find_all('td', recursive=False)
                if len(cells) != 3:
                    raise ValueError('세트리스트의 열 구성이 변경되었습니다.')
                annotations = [text(n) for n in cells[1].select('small.notes')]
                song = BeautifulSoup(str(cells[1]), 'html.parser')
                for n in song.select('small.notes'):
                    n.decompose()
                tracks.append({'order': len(tracks) + 1, 'number': text(cells[0]), 'title': text(song), 'notes': annotations, 'performers': people(cells[2]), 'performerText': text(cells[2])})
            section_notes = [text(n) for n in section.find_all('p', class_='notes', recursive=False)] if section else []
            items.append({'id': identity('setlist', url + '|' + label), 'kind': 'setlist', 'title': title + ' · ' + label, 'performanceTitle': title, 'section': label, 'date': None, 'dateConflict': conflict, 'dateProvenance': [{'sourceUrl': url, 'raw': prologue, 'dates': detail_dates}, *([{'sourceUrl': catalog.get('catalogUrl'), 'raw': catalog.get('rawDate'), 'dates': index_dates}] if catalog else [])], 'tracks': tracks, 'trackCount': len(tracks), 'notes': section_notes, 'sourceUrl': url})
    else:
        raise ValueError('지원하지 않는 자료 종류입니다.')
    if (not items and kind != 'programs') or len({x['id'] for x in items}) != len(items):
        raise ValueError('항목이 없거나 식별자가 중복됩니다. 기존 자료를 유지합니다.')
    return {'kind': kind, 'url': url, 'title': title, 'items': items}

if __name__ == '__main__':
    sys.stdin.reconfigure(encoding='utf-8')
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
    print(json.dumps(parse(json.load(sys.stdin)), ensure_ascii=False))
