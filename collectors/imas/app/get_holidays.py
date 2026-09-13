from __future__ import annotations

from typing import Callable

import holidays

from app.calendar_common import save_json


YEARS = [2026, 2027, 2028]
ProgressCallback = Callable[[str, str], None]


def generate_holidays(progress_callback: ProgressCallback | None = None) -> None:
    print("Generating KR/JP holiday data...")
    if progress_callback:
        progress_callback("휴일 데이터 업데이트 중입니다.", "한국/일본 공휴일 생성 중")
    holiday_data: dict[str, dict[str, str]] = {}

    for date_value, name in holidays.KR(years=YEARS).items():
        date_key = date_value.strftime("%Y-%m-%d")
        holiday_data.setdefault(date_key, {"kr": "", "jp": ""})["kr"] = name

    for date_value, name in holidays.JP(years=YEARS).items():
        date_key = date_value.strftime("%Y-%m-%d")
        holiday_data.setdefault(date_key, {"kr": "", "jp": ""})["jp"] = name

    save_json("holidays.json", holiday_data)
    if progress_callback:
        progress_callback("휴일 데이터 업데이트 중입니다.", f"{len(holiday_data)}개 날짜 저장 완료")
    print(f"Saved holidays.json with {len(holiday_data)} dates.")


if __name__ == "__main__":
    generate_holidays()
