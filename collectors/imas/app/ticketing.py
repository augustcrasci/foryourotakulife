from __future__ import annotations

import re
from collections import defaultdict
from typing import Any, Callable

from playwright.sync_api import sync_playwright

from app.calendar_common import find_matching_brand, load_json, save_json


TICKET_URL = "https://asobiticket2.asobistore.jp/booths"
DEADLINE_PATTERN = re.compile(r"(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D+(\d{1,2}:\d{2})")
LOAD_TIMEOUT_MS = 15_000
SELECTOR_TIMEOUT_MS = 10_000
ProgressCallback = Callable[[str, str], None]


def normalize_datetime_parts(matches: list[tuple[str, str, str, str]]) -> list[str]:
    normalized: list[str] = []
    for year, month, day, hour_minute in matches:
        normalized.append(f"{year}-{int(month):02d}-{int(day):02d} {hour_minute}")
    return normalized


def parse_reception_period(value: str) -> dict[str, str]:
    matches = DEADLINE_PATTERN.findall(value or "")
    normalized = normalize_datetime_parts(matches)
    raw_text = (value or "").strip()

    if not normalized:
        return {"start_at": "", "deadline": raw_text, "display_period": raw_text}

    if len(normalized) == 1:
        return {"start_at": "", "deadline": normalized[0], "display_period": normalized[0]}

    return {
        "start_at": normalized[0],
        "deadline": normalized[-1],
        "display_period": f"{normalized[0]} ~ {normalized[-1]}",
    }


def find_open_booth_indexes(page: Any) -> list[int]:
    indexes: list[int] = []
    for index, booth in enumerate(page.locator("tpl-booth-overview").all()):
        if "\u53d7\u4ed8\u4e2d" in booth.inner_text():
            indexes.append(index)
    return indexes


def load_ticket_list(page: Any) -> None:
    page.goto(TICKET_URL, wait_until="domcontentloaded", timeout=LOAD_TIMEOUT_MS)
    page.wait_for_selector("tpl-booth-overview", timeout=SELECTOR_TIMEOUT_MS)
    page.wait_for_timeout(500)


def extract_receptions(page: Any, current_url: str, detected_brand: str) -> list[dict[str, str]]:
    entries: list[dict[str, str]] = []

    for reception in page.locator("tpl-reception-item").all():
        title_element = reception.locator(".reception-info-title")
        time_element = reception.locator("div[slot='content']")
        if title_element.count() == 0 or time_element.count() == 0:
            continue

        description_element = reception.locator(".reception-info-description")
        main_title = title_element.first.inner_text().strip()
        sub_title = description_element.first.inner_text().strip() if description_element.count() else ""
        deadline_text = time_element.first.inner_text().strip()
        period = parse_reception_period(deadline_text)

        entries.append(
            {
                "main_title": main_title,
                "phase_title": f"{main_title} {sub_title}".strip(),
                "start_at": period["start_at"],
                "deadline": period["deadline"],
                "display_period": period["display_period"],
                "description": current_url,
                "brand": detected_brand,
            }
        )

    return entries


def crawl_ticket_deadlines(progress_callback: ProgressCallback | None = None) -> None:
    print("Collecting ticket application deadlines...")
    official_schedules = load_json("schedule_data.json", [])
    grouped: defaultdict[str, list[dict[str, str]]] = defaultdict(list)

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        try:
            page = browser.new_page(viewport={"width": 1920, "height": 1080})
            page.set_default_timeout(SELECTOR_TIMEOUT_MS)
            page.set_default_navigation_timeout(LOAD_TIMEOUT_MS)
            load_ticket_list(page)

            open_booth_indexes = find_open_booth_indexes(page)
            for position, booth_index in enumerate(open_booth_indexes, start=1):
                if progress_callback:
                    progress_callback("티켓 데이터 업데이트 중입니다.", f"{position}/{len(open_booth_indexes)} 티켓 페이지 확인 중")
                load_ticket_list(page)

                booths = page.locator("tpl-booth-overview").all()
                if booth_index >= len(booths):
                    continue

                booth = booths[booth_index]
                live_title = booth.locator(".booth-title").inner_text().strip()
                detected_brand = find_matching_brand(live_title, official_schedules)
                booth.click()

                try:
                    page.wait_for_selector("tpl-reception-item", timeout=SELECTOR_TIMEOUT_MS)
                except Exception:
                    continue

                for reception in extract_receptions(page, page.url, detected_brand):
                    grouped[reception["main_title"]].append(
                        {
                            "phase_title": reception["phase_title"],
                            "start_at": reception["start_at"],
                            "deadline": reception["deadline"],
                            "display_period": reception["display_period"],
                            "description": reception["description"],
                            "brand": reception["brand"],
                        }
                    )
        finally:
            browser.close()

    result = []
    for live_name, applications in grouped.items():
        applications.sort(key=lambda item: item["deadline"])
        result.append(
            {
                "live_name": live_name,
                "brand": applications[0]["brand"] if applications else "\uae30\ud0c0",
                "applications": applications,
            }
        )

    result.sort(key=lambda item: item["applications"][0]["deadline"] if item["applications"] else "")
    save_json("ticket_grouped_data.json", result)
    if progress_callback:
        progress_callback("티켓 데이터 업데이트 중입니다.", f"{len(result)}개 티켓 그룹 저장 완료")
    print(f"Saved ticket_grouped_data.json with {len(result)} groups.")


if __name__ == "__main__":
    crawl_ticket_deadlines()
