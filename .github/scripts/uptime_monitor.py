#!/usr/bin/env python3
"""Check public app and Supabase health; send email only when a check fails."""
import json
import os
import sys
import time
import urllib.error
import urllib.request

CHECKS = {
    'Timey web app': 'https://alonktz.github.io/TimeManagmentApp/',
    'Timey version manifest': 'https://alonktz.github.io/TimeManagmentApp/version.json',
    'Supabase Auth': 'https://yxmbammlzweasjvpouqn.supabase.co/auth/v1/health',
    'Supabase REST API': 'https://yxmbammlzweasjvpouqn.supabase.co/rest/v1/',
}
ANON_KEY = ('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6'
            'Inl4bWJhbW1sendlYXNqdnBvdXFuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcwOTg0Mjgs'
            'ImV4cCI6MjA5MjY3NDQyOH0.JZfWJcSyGWVQhj2OScCzTpLvEpVly6IQSXfcKQI-YI0')


def check(name, url):
    last = 'request failed'
    for attempt in range(4):
        started = time.monotonic()
        try:
            headers = {'User-Agent': 'Timey-Uptime-Monitor/1.0'}
            if name == 'Supabase REST API':
                headers['apikey'] = ANON_KEY
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=10) as response:
                status = response.status
            elapsed = round((time.monotonic() - started) * 1000)
            if 200 <= status < 400 and elapsed < 10000:
                return {'name': name, 'ok': True, 'status': status, 'ms': elapsed}
            last = f'HTTP {status}, {elapsed}ms'
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last = 'timeout' if isinstance(exc, TimeoutError) else 'network/HTTP error'
        if attempt < 3:
            time.sleep(20)
    return {'name': name, 'ok': False, 'detail': last}


results = [check(name, url) for name, url in CHECKS.items()]
failures = [r for r in results if not r['ok']]
for result in results:
    print(f"{'OK' if result['ok'] else 'FAIL'} {result['name']}: " +
          (f"HTTP {result['status']} in {result['ms']}ms" if result['ok'] else result['detail']))

summary_path = os.environ.get('GITHUB_STEP_SUMMARY')
if summary_path:
    with open(summary_path, 'a', encoding='utf-8') as summary:
        summary.write('## Timey uptime\n\n')
        summary.write('\n'.join(f"- {'✅' if r['ok'] else '❌'} {r['name']}: {r.get('ms', r.get('detail'))}" for r in results))
        summary.write('\n')

if failures:
    key = os.environ.get('RESEND_API_KEY')
    recipient = os.environ.get('ALERT_TO')
    if key and recipient:
        repo = os.environ.get('GITHUB_REPOSITORY', 'AlonKtz/TimeManagmentApp')
        run_url = f"{os.environ.get('GITHUB_SERVER_URL', 'https://github.com')}/{repo}/actions/runs/{os.environ.get('GITHUB_RUN_ID', '')}"
        lines = '\n'.join(f"- {r['name']}: {r['detail']}" for r in failures)
        payload = {
            'from': 'Timey Monitor <onboarding@resend.dev>',
            'to': [recipient],
            'subject': 'Timey uptime check failed',
            'text': f'Timey endpoint checks failed after 3 retries over about a minute:\n\n{lines}\n\nWorkflow: {run_url}',
        }
        request = urllib.request.Request(
            'https://api.resend.com/emails', data=json.dumps(payload).encode(),
            headers={'Authorization': f'Bearer {key}', 'Content-Type': 'application/json'}, method='POST')
        try:
            with urllib.request.urlopen(request, timeout=15) as response:
                print(f'Failure alert sent (Resend HTTP {response.status}).')
        except Exception as exc:
            print(f'Could not send failure alert ({type(exc).__name__}); workflow still fails.')
    else:
        print('Failure alert not sent: RESEND_API_KEY or ALERT_TO is missing.')
    sys.exit(1)

print('All endpoints healthy; no email sent.')
