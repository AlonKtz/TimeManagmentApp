#!/usr/bin/env python3
"""QA schedule gate (#31): run only at 06:00 Asia/Jerusalem."""
import os
from datetime import datetime
from zoneinfo import ZoneInfo

local_now = datetime.now(ZoneInfo("Asia/Jerusalem"))
offset_hours = int(local_now.utcoffset().total_seconds() // 3600)
expected_cron = "0 3 * * *" if offset_hours == 3 else "0 4 * * *"
scheduled_cron = os.environ.get("SCHEDULE_CRON", "")
print(f"local_time={local_now.isoformat()}")
print(f"scheduled_cron={scheduled_cron}")
print(f"expected_cron={expected_cron}")
print(f"run_qa={'true' if scheduled_cron == expected_cron else 'false'}")
