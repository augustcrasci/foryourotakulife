"""Reuse the original collector and expose safe, bounded stage progress."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path.cwd()))
from app.run_mode import require_mal_client_id
from app.refresh_all import main

def progress(stage, detail):
    # Stage names contain no account settings, request URLs, or credentials.
    print(json.dumps({"stage": str(stage)[:120]}, ensure_ascii=False), flush=True)

require_mal_client_id()
main(progress_callback=progress, include_forward=True,
     backfill_per_run_override=0, refresh_external_links=False,
     enrich_japanese_names=False)
