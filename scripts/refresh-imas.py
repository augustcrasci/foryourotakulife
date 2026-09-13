"""Run bundled collectors and report partial failures as failures to the indexer."""
import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path.cwd()))
Path('data').mkdir(parents=True, exist_ok=True)
from app.refresh_all import main

def progress(stage, detail):
    print(json.dumps({'stage': str(stage)[:120]}, ensure_ascii=False), flush=True)

result = main(progress_callback=progress)
if result.get('errors'):
    raise SystemExit('One or more IMAS collectors failed; the previous index is retained.')
