"""One-off user-authorized favorites import. Never read login fields or browser cookies."""
import json
import sys
from playwright.sync_api import sync_playwright

HOME = "https://www.onsen.ag/"

def read_program_slugs(page):
    page.goto(HOME, wait_until="domcontentloaded", timeout=30000)
    return page.evaluate("""() => {
        if (location.origin !== 'https://www.onsen.ag') return null;
        const items = window.__NUXT__?.state?.programs?.programs?.favorited;
        if (!Array.isArray(items)) return null;
        return items.map(x=>String(x?.directory_name||'')).filter(x=>/^[a-zA-Z0-9_-]{1,150}$/.test(x)).slice(0,2000);
    }""")

def main():
    with sync_playwright() as pw:
        browser = None
        for channel in ("msedge", "chrome", None):
            try:
                browser = pw.chromium.launch(channel=channel, headless=False)
                break
            except Exception:
                pass
        if not browser:
            raise RuntimeError("browser")
        try:
            context = browser.new_context(accept_downloads=False)
            page = context.new_page()
            page.goto(HOME, wait_until="domcontentloaded", timeout=30000)
            print("ready", flush=True)
            # Do not inspect anything while the user signs in. Only query the
            # program list on a new homepage after explicit confirmation.
            if sys.stdin.readline().strip() == "read":
                print(json.dumps(read_program_slugs(context.new_page())), flush=True)
        finally:
            browser.close()

if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit(1)

