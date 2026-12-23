from __future__ import annotations

import re
from calendar import monthrange
from dataclasses import dataclass
from datetime import date
from typing import Any, Callable

from playwright.sync_api import Page, sync_playwright

from app.calendar_common import infer_brand_candidates, save_json


BASE_URL = "https://idolmaster-official.jp"
LOAD_TIMEOUT_MS = 15_000
SELECTOR_TIMEOUT_MS = 10_000
ProgressCallback = Callable[[str, str], None]
MONTH_DAY_PATTERN = re.compile(r"(?<!\d)(\d{1,2})/(\d{1,2})(?!\d)")
RANGE_MARK_PATTERN = re.compile(r"[~\u301c\uff5e]")
CATEGORY_KEYWORDS = (
    "\u30e9\u30a4\u30d6",
    "\u30a4\u30d9\u30f3\u30c8",
    "\u30e9\u30b8\u30aa",
    "\u914d\u4fe1",
    "\u30b0\u30c3\u30ba",
    "\u30b3\u30e9\u30dc",
    "\u30ad\u30e3\u30f3\u30da\u30fc\u30f3",
)
BRAND_PATH_SIGNATURES = {
    "M31.54,14.47c1": "765PRO",
    "M18.55,19.49c.16": "\uc2e0\ub370\ub810\ub77c \uac78\uc988",
    "M28.27,13.16c2.07": "\ubc00\ub9ac\uc5b8 \ub77c\uc774\ube0c",
    "M25.96,9.67c1.06": "\uc0e4\uc774\ub2c8 \uceec\ub7ec\uc988",
    "M35.52,9.47c": "SideM",
    "M20.65,4.57c0-": "\ud559\uc6d0\ub9c8\uc2a4",
    "m24.54,24.81c-": "876PRO",
}


@dataclass(frozen=True)
class MonthTarget:
    year: int
    month: int

    @property
    def iso_month(self) -> str:
        return f"{self.year}-{self.month:02d}"


def add_months(base: date, offset: int) -> MonthTarget:
    year = base.year + ((base.month - 1 + offset) // 12)
    month = ((base.month - 1 + offset) % 12) + 1
    return MonthTarget(year=year, month=month)


def build_month_targets(month_count: int = 12) -> list[MonthTarget]:
    today = date.today()
    first_of_month = date(today.year, today.month, 1)
    return [add_months(first_of_month, offset) for offset in range(month_count)]


def infer_ongoing_start_year(start_month: int, start_day: int, end_month: int, end_day: int, target: MonthTarget) -> int:
    # The sidebar keeps today's active events even when browsing future months.
    today = date.today()
    for year in (today.year - 1, today.year):
        try:
            start = date(year, start_month, start_day)
            end = date(year + int((end_month, end_day) < (start_month, start_day)), end_month, end_day)
        except ValueError:
            continue
        if start <= today <= end:
            return year
    # Upcoming campaigns use the month being collected. In October,
    # 9/25~11/1 still starts in this year, never next year.
    first = date(target.year, target.month, 1)
    last = date(target.year, target.month, monthrange(target.year, target.month)[1])
    for year in (target.year - 1, target.year):
        end_year = year + 1 if (end_month, end_day) < (start_month, start_day) else year
        try:
            start_date = date(year, start_month, start_day)
            end_date = date(end_year, end_month, end_day)
        except ValueError:
            continue
        if start_date <= last and end_date >= first:
            return year
    raise ValueError('진행 중인 일정의 기간이 조회한 달과 일치하지 않습니다.')


def extract_brand_names(item: Any) -> str:
    brands: set[str] = set()
    for path in item.locator("svg path").all():
        signature = path.get_attribute("d") or ""
        for prefix, brand in BRAND_PATH_SIGNATURES.items():
            if signature.startswith(prefix):
                brands.add(brand)
    return ", ".join(sorted(brands)) if brands else "\uae30\ud0c0"


def resolve_brand(raw_brand: str, title: str, category: str, link: str) -> str:
    detected = [brand.strip() for brand in raw_brand.split(",") if brand.strip()]
    inferred = infer_brand_candidates(title, category, link)

    if len(detected) <= 1:
        return detected[0] if detected else "\uae30\ud0c0"

    for brand in inferred:
        if brand in detected:
            return brand

    return ", ".join(detected)


def normalize_link(href: str | None) -> str:
    if not href:
        return ""
    return href if href.startswith("http") else f"{BASE_URL}{href}"


def is_valid_month_day(month: int, day: int) -> bool:
    try:
        date(2024, month, day)
    except ValueError:
        return False
    return True


def extract_month_day_tokens(text: str) -> list[tuple[int, int]]:
    tokens: list[tuple[int, int]] = []
    for match in MONTH_DAY_PATTERN.finditer(text):
        month, day = map(int, match.groups())
        if is_valid_month_day(month, day):
            tokens.append((month, day))
    return tokens


def build_date_string(date_id: str | None, time_text: str, target: MonthTarget) -> str | None:
    if date_id:
        value = date_id.removeprefix("schedule_list_")
        try:
            return date.fromisoformat(value).isoformat()
        except ValueError:
            return None

    month_day_tokens = extract_month_day_tokens(time_text)
    if RANGE_MARK_PATTERN.search(time_text) and len(month_day_tokens) >= 2:
        (start_month, start_day), (end_month, end_day) = month_day_tokens[:2]
        try:
            start_year = infer_ongoing_start_year(start_month, start_day, end_month, end_day, target)
        except ValueError:
            return None
        return f"{start_year}-{start_month:02d}-{start_day:02d} Ongoing"

    if RANGE_MARK_PATTERN.search(time_text) and month_day_tokens:
        start_month, start_day = month_day_tokens[0]
        year = target.year - (1 if start_month > target.month else 0)
        try:
            return f"{date(year, start_month, start_day).isoformat()} Ongoing"
        except ValueError:
            return None
    # Time-only or unknown labels cannot establish a calendar date.
    return None


def extract_schedule_item(item: Any, target: MonthTarget) -> dict[str, str] | None:
    category = ", ".join(item.locator('li[class*="style_category"]').all_inner_texts()).strip()
    if not any(keyword in category for keyword in CATEGORY_KEYWORDS):
        return None

    title_link = item.locator('a[class*="style_title_link"]')
    if title_link.count() == 0:
        return None

    date_id = item.evaluate(
        """el => {
            const parent = el.closest('li[id^="schedule_list_"]');
            return parent ? parent.id : null;
        }"""
    )
    time_label = item.locator('p[class*="style_head_dsdate"]')
    time_text = time_label.inner_text().strip() if time_label.count() else ""
    date_text = build_date_string(date_id, time_text, target)
    if date_text is None:
        # The portal also shows today's ongoing sidebar in future months.
        # These items are collected in the month they actually overlap.
        if not date_id and RANGE_MARK_PATTERN.search(time_text) and len(extract_month_day_tokens(time_text)) >= 2:
            return None
        raise ValueError('공식 일정의 날짜를 확인하지 못했습니다. 기존 자료를 유지합니다.')

    raw_brand = extract_brand_names(item)
    title = title_link.inner_text().strip()
    link = normalize_link(title_link.get_attribute("href"))

    return {
        "brand": resolve_brand(raw_brand, title, category, link),
        "category": category,
        "title": title,
        "date": f"{date_text} {time_text}".strip(),
        "link": link,
    }


def open_all_ongoing_sections(page: Page) -> None:
    buttons = page.locator('button:has-text("\u5b9f\u65bd\u4e2d\u306e\u30a4\u30d9\u30f3\u30c8")').all()
    for button in buttons:
        if not button.is_visible():
            continue
        try:
            button.click()
            page.wait_for_timeout(250)
        except Exception:
            continue


def go_to_next_month(page: Page) -> bool:
    clicked = page.evaluate(
        """() => {
            const buttons = Array.from(document.querySelectorAll('button.style_controller__n3mRj'));
            const nextButton = buttons.find(button => button.querySelector('div[data-type="right"]'));
            if (!nextButton) return false;
            nextButton.click();
            return true;
        }"""
    )
    if clicked:
        try:
            page.wait_for_load_state("domcontentloaded", timeout=LOAD_TIMEOUT_MS)
        except Exception:
            pass
        page.wait_for_timeout(400)
    return bool(clicked)


def crawl_official_schedule(progress_callback: ProgressCallback | None = None) -> None:
    print("Collecting official portal schedules...")
    collected: list[dict[str, str]] = []
    targets = build_month_targets(12)
    start_url = f"{BASE_URL}/schedule?date={targets[0].iso_month}"

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        try:
            page = browser.new_page(viewport={"width": 1920, "height": 1080})
            page.set_default_timeout(SELECTOR_TIMEOUT_MS)
            page.set_default_navigation_timeout(LOAD_TIMEOUT_MS)
            page.goto(start_url, wait_until="domcontentloaded", timeout=LOAD_TIMEOUT_MS)
            page.wait_for_selector('div[class*="style_article"]', timeout=SELECTOR_TIMEOUT_MS)

            for index, target in enumerate(targets):
                if progress_callback:
                    progress_callback("공식 일정 업데이트 중입니다.", f"{index + 1}/{len(targets)} {target.iso_month} 수집 중")
                try:
                    page.wait_for_selector(f"li[id*='{target.iso_month}-']", timeout=SELECTOR_TIMEOUT_MS)
                except Exception:
                    pass

                open_all_ongoing_sections(page)
                page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
                page.wait_for_timeout(300)

                items = page.locator('div[class*="style_article"]').all()
                month_items = [entry for entry in (extract_schedule_item(item, target) for item in items) if entry]
                collected.extend(month_items)
                print(f"Collected {len(month_items)} items for {target.iso_month}.")

                if index != len(targets) - 1 and not go_to_next_month(page):
                    break
        finally:
            browser.close()

    if not collected:
        raise RuntimeError("공식 일정 항목을 수집하지 못했습니다.")

    # The same item appears both on its start day and in later ongoing sections.
    unique_items = list({f"{item['title']}|{item['date'].replace(' Ongoing', '')}|{item['link']}": item for item in reversed(collected)}.values())
    unique_items.sort(key=lambda item: item["date"])
    save_json("schedule_data.json", unique_items)
    if progress_callback:
        progress_callback("공식 일정 업데이트 중입니다.", f"{len(unique_items)}개 일정 저장 완료")
    print(f"Saved schedule_data.json with {len(unique_items)} items.")


if __name__ == "__main__":
    crawl_official_schedule()
