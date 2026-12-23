"""Read the public event tab with the same browser runtime as the IMAS collector."""
import json
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    try:
        page = browser.new_page()
        page.goto('https://www.onsen.ag/', wait_until='domcontentloaded', timeout=45000)
        page.locator('#tab4').wait_for(timeout=30000)
        with page.expect_response(lambda r: '/web_api/event_articles?' in r.url, timeout=30000) as pending:
            page.locator('#tab4').dispatch_event('click')
        response = pending.value
        if not response.ok:
            raise RuntimeError('온센 공개 행사 목록을 읽지 못했습니다.')
        data = response.json()
        if any(data.get('page', {}).get(key, 0) > 1 for key in ('total_future', 'total_current')):
            raise RuntimeError('온센 행사 목록 페이지가 늘었습니다. 기존 자료를 유지합니다.')
        print(json.dumps(data, ensure_ascii=False))
    finally:
        browser.close()
