#!/usr/bin/env python3
"""Builds the daily QA email payload (#31) at /tmp/email_payload.json.
All inputs come from environment variables set by the workflow."""
import os, json

def v(k): return os.environ.get(k, 'N/A')

app_ok    = v('APP_OK') == 'true'
db_ok     = v('DB_OK').lower() == 'true'   # bash echoes lowercase
today_date = __import__('datetime').date.today()
today     = today_date.strftime('%d/%m/%Y')

tests_ok = v('APP_TESTS_OUTCOME') == 'success'
calc_ok = v('CALC_OK').lower() == 'true'
sec_status = v('SECURITY_STATUS')
sec_ok = sec_status == 'clear'
sec_labels = {
    'clear': '✅ CLEAR',
    'review': '⚠️ REVIEW',
    'not_configured': '⚠️ NOT CONNECTED',
    'unavailable': '🔴 UNAVAILABLE',
}
security_badge = sec_labels.get(sec_status, '🔴 UNKNOWN')
tests_badge = '✅ PASS' if tests_ok else f'🔴 FAIL ({v("APP_TESTS_OUTCOME")})'

goal = int(v('USER_GOAL') or 50)
goal_year = int(v('GOAL_YEAR') or 2026)
try:
    total_users = int(v('TOTAL_USERS'))
    remaining_users = max(0, goal - total_users)
    progress_pct = min(100, round(total_users * 100 / goal)) if goal else 0
    goal_user_text = f'{total_users} / {goal} ({progress_pct}%)'
    goal_color = '#16a34a' if total_users >= goal else '#7c3aed'
    year_end = __import__('datetime').date(goal_year, 12, 31)
    days_left = max(0, (year_end - today_date).days)
    if remaining_users == 0:
        goal_pace = 'goal reached'
    elif days_left:
        goal_pace = f'{remaining_users} to go · ~{remaining_users * 7 / days_left:.1f} net users/week needed'
    else:
        goal_pace = f'{remaining_users} still needed · deadline passed'
except (ValueError, TypeError):
    total_users = None
    remaining_users = None
    goal_user_text = f'N/A / {goal}'
    goal_color = '#dc2626'
    goal_pace = 'user count unavailable'

hdr_color = '#0f766e' if app_ok and tests_ok and sec_ok else '#dc2626'
app_badge = '✅ LIVE' if app_ok else '🔴 DOWN'
db_badge  = '✅ OK'   if db_ok  else '🔴 ERR'

# Wrap "ERR" in red, leave everything else plain
def num(val):
    if str(val) == 'ERR':
        return '<span style="color:#dc2626;font-weight:700">ERR</span>'
    return str(val)

reg_ok  = v('REG_OK').lower() == 'true'
stab_ok = v('STAB_ALL_OK').lower() == 'true'
reg_badge  = '✅ OK' if reg_ok  else '🔴 FAIL'
stab_badge = '✅ OK' if stab_ok else '🔴 FAIL'

# Slow queries (>2.5s in 24h) — red when any, plain otherwise
slow = v('SLOW_QUERIES')
slow_badge = (
    f'<span style="color:#dc2626;font-weight:700">{slow}</span>'
    if slow not in ('0', 'N/A', 'ERR') else num(slow)
)

# Red banner(s) under the header for any failed check
problems = []
if sec_status == 'review':
    problems.append(('Security activity needs review',
                     f"{v('FAILED_SIGNINS')} failed sign-ins from {v('FAILED_SIGNIN_SOURCES')} source(s) · {v('RATE_LIMITED_REQUESTS')} rate-limited requests from {v('RATE_LIMITED_SOURCES')} source(s)"))
elif sec_status == 'not_configured':
    problems.append(('Security logs are not connected',
                     'Add the project-scoped read-only SUPABASE_ACCESS_TOKEN secret in GitHub Actions settings.'))
elif sec_status == 'unavailable':
    problems.append(('Security log scan unavailable', v('SECURITY_ERROR') or 'unknown error'))
err_reason = v('ERR_REASON')
if err_reason and err_reason not in ('N/A', ''):
    problems.append(('DB read error', err_reason))
if not reg_ok:
    problems.append(('Registration self-test failed', v('REG_REASON') or 'unknown'))
if not calc_ok:
    problems.append(('Calculation validation failed', v('CALC_DETAIL') or 'fixed-dataset mismatch'))
if not tests_ok:
    problems.append(('App behavior regression failed', f'tests {v("APP_TESTS_OUTCOME")} · see run {__import__("os").environ.get("GITHUB_SERVER_URL", "https://github.com")}/{__import__("os").environ.get("GITHUB_REPOSITORY", "AlonKtz/TimeManagmentApp")}/actions/runs/{__import__("os").environ.get("GITHUB_RUN_ID", "")}'))
if not stab_ok:
    problems.append(('Stability check failed',
                     f"JS {'ok' if v('JS_OK')=='true' else 'DOWN'} · version.json {'ok' if v('VER_OK')=='true' else 'DOWN'} · auth {'ok' if v('AUTH_OK')=='true' else 'DOWN'}"))
err_banner = ''
for title, detail in problems:
    err_banner += (
        f'<table width="100%" style="background:#fee2e2;border:1px solid #fca5a5;'
        f'border-radius:10px;margin-bottom:10px;border-collapse:collapse">'
        f'<tr><td style="padding:14px 18px">'
        f'<div style="font-size:11px;color:#dc2626;font-weight:700;'
        f'text-transform:uppercase;letter-spacing:.5px;margin-bottom:3px">⚠️ {title}</div>'
        f'<div style="font-size:13px;color:#7f1d1d">{detail}</div>'
        f'</td></tr></table>'
    )

dl = v('DEPLOY_LAG')
if dl == 'up to date':
    deploy_color, deploy_text = '#16a34a', '✅ in sync'
elif dl == 'deploying':
    deploy_color, deploy_text = '#2563eb', '⏳ deploying…'
else:
    deploy_color, deploy_text = '#d97706', f'⚠️ {dl}'

run_fail = v('RUN_FAIL')
ci_color = '#16a34a' if run_fail == '0' else '#d97706'

def kpi(val, label, color, sub=''):
    sub_html = f'<div style="font-size:10px;color:#a8a29e;margin-top:2px">{sub}</div>' if sub else ''
    return (
        f'<td style="width:25%;padding:0 4px">'
        f'<div style="background:#fff;border-radius:10px;padding:12px 8px;text-align:center;'
        f'box-shadow:0 1px 3px rgba(0,0,0,.07)">'
        f'<div style="font-size:18px;font-weight:700;color:{color};line-height:1.1">{val}</div>'
        f'<div style="font-size:11px;color:#78716c;margin-top:4px;line-height:1.3">{label}</div>'
        f'{sub_html}</div></td>'
    )

def card(title, rows):
    rows_html = ''.join(
        f'<tr>'
        f'<td style="padding:6px 0;color:#78716c;font-size:13px;border-bottom:1px solid #f5f5f4">{r[0]}</td>'
        f'<td style="padding:6px 0;text-align:left;font-size:13px;font-weight:600;'
        f'{"color:#0f766e;" if len(r)>2 and r[2] else ""}border-bottom:1px solid #f5f5f4">{r[1]}</td>'
        f'</tr>'
        for r in rows
    )
    return (
        f'<div style="background:#fff;border-radius:10px;padding:18px;'
        f'box-shadow:0 1px 3px rgba(0,0,0,.07);height:100%">'
        f'<div style="font-size:11px;font-weight:700;color:#78716c;'
        f'text-transform:uppercase;letter-spacing:.4px;margin-bottom:10px">{title}</div>'
        f'<table width="100%" style="border-collapse:collapse">{rows_html}</table>'
        f'</div>'
    )

html = f"""
<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Heebo,sans-serif;
            max-width:580px;margin:0 auto;background:#f5f5f4;padding:20px;color:#1c1917">

  <!-- Header -->
  <table width="100%" style="background:{hdr_color};border-radius:14px;
         margin-bottom:14px;border-collapse:collapse">
    <tr><td style="padding:20px 24px">
      <div style="font-size:11px;color:rgba(255,255,255,.65);letter-spacing:.5px;
                  text-transform:uppercase;margin-bottom:3px">Dev QA · {today}</div>
      <div style="font-size:22px;font-weight:700;color:#fff">⏱ Timey</div>
      <table style="margin-top:12px;border-collapse:collapse">
        <tr>
          <td style="background:rgba(255,255,255,.18);border-radius:7px;
                     padding:7px 12px;color:#fff;font-size:13px;font-weight:600">
            {app_badge} &nbsp;{v('HTTP_STATUS')} · {v('RESPONSE_MS')}ms
          </td>
          <td style="width:8px"></td>
          <td style="background:rgba(255,255,255,.18);border-radius:7px;
                     padding:7px 12px;color:#fff;font-size:13px;font-weight:600">
            🗄️ DB {db_badge}
          </td>
          <td style="width:8px"></td>
          <td style="background:rgba(255,255,255,.18);border-radius:7px;
                     padding:7px 12px;color:#fff;font-size:13px;font-weight:600">
            👤 הרשמה {reg_badge}
          </td>
          <td style="width:8px"></td>
          <td style="background:rgba(255,255,255,.18);border-radius:7px;
                     padding:7px 12px;color:#fff;font-size:13px;font-weight:600">
            🛡️ יציבות {stab_badge}
          </td>
        </tr>
      </table>
    </td></tr>
  </table>

  {err_banner}

  <!-- KPI row -->
  <table width="100%" style="border-collapse:collapse;margin-bottom:14px">
    <tr>
      {kpi(f"{v('BUNDLE_KB')} KB", "Bundle size", "#1c1917", v('ENCODING'))}
      {kpi(f"{v('RESPONSE_MS')}ms", "Response time", "#2563eb")}
      {kpi(f"{v('RUN_PASS')}/{int(v('RUN_PASS') or 0)+int(v('RUN_FAIL') or 0)}", "CI pass rate", ci_color, "last 10 runs")}
      {kpi(goal_user_text, "users / year-end goal", goal_color, goal_pace)}
    </tr>
  </table>

  <!-- Deployment + Repo -->
  <table width="100%" style="border-collapse:collapse;margin-bottom:14px">
    <tr>
      <td width="49%" style="vertical-align:top;padding-left:7px">
        {card("🚀 Deployment", [
            ("Live SHA", f'<code style="font-size:12px;background:#f5f5f4;padding:1px 5px;border-radius:4px">{v("PAGES_SHA")}</code>', False),
            ("Live commit", v("PAGES_MSG"), False),
            ("Deployed", v("PAGES_AGO"), False),
            ("Sync status", f'<span style="color:{deploy_color};font-weight:700">{deploy_text}</span>', False),
        ])}
      </td>
      <td width="49%" style="vertical-align:top;padding-right:7px">
        {card("📦 Master branch", [
            ("Last commit", f'<code style="font-size:12px;background:#f5f5f4;padding:1px 5px;border-radius:4px">{v("MASTER_SHA")}</code>', False),
            ("Message", v("MASTER_MSG"), False),
            ("Author", v("MASTER_AUTHOR"), False),
            ("Pushed", v("MASTER_AGO"), False),
        ])}
      </td>
    </tr>
  </table>

  <!-- CI + Repo health -->
  <table width="100%" style="border-collapse:collapse;margin-bottom:14px">
    <tr>
      <td width="49%" style="vertical-align:top;padding-left:7px">
        {card("⚙️ CI health (last 10)", [
            ("Run history", v("RUN_DOTS"), False),
            ("Passed", v("RUN_PASS"), True),
            ("Failed", v("RUN_FAIL"), False),
        ])}
      </td>
      <td width="49%" style="vertical-align:top;padding-right:7px">
        {card("🗄️ Database", [
            ("Users / year-end target", goal_user_text, True),
            ("Required net pace", goal_pace, False),
            ("Admins", num(v("ADMINS")), False),
            ("Active (last 7 days)", num(v("ACTIVE_7D")), True),
            ("Slow queries >2.5s (24h)", slow_badge, False),
            ("Inactive (>14 days)", num(v("INACTIVE_14D")), False),
            ("Time entries", num(v("TOTAL_ENTRIES")), False),
            ("Leave days (חופש/מחלה/מילואים)", num(v("TOTAL_DAYSOFF")), False),
        ])}
      </td>
    </tr>
  </table>

  <!-- Security activity -->
  <table width="100%" style="border-collapse:collapse;margin-bottom:14px">
    <tr><td>
      {card("🛡️ Supabase security activity (24h)", [
          ("Scan status", security_badge, False),
          ("Failed sign-in requests", num(v("FAILED_SIGNINS")), False),
          ("Sources with failed sign-ins", num(v("FAILED_SIGNIN_SOURCES")), False),
          ("Rate-limited requests", num(v("RATE_LIMITED_REQUESTS")), False),
          ("Sources with rate-limited requests", num(v("RATE_LIMITED_SOURCES")), False),
          ("API 5xx responses", num(v("API_5XX")), False),
          ("Database permission denials", num(v("PERMISSION_DENIALS")), False),
          ("Other database errors", num(v("DB_ERRORS")), False),
        ])}
      <div style="font-size:10px;color:#a8a29e;margin:8px 2px 0">
        Repeated patterns are review indicators, not confirmation of an attack. IPs and raw logs are not included in this email.
      </div>
    </td></tr>
  </table>
  <!-- App behavior checks -->
  <table width="100%" style="border-collapse:collapse;margin-bottom:14px">
    <tr><td>
      {card("🧪 Work-hours export regression", [
          ("Result", f'<span style="color:{"#16a34a" if tests_ok else "#dc2626"};font-weight:700">{tests_badge}</span>', False),
          ("Rules", "office/home work only · leave excluded · split sessions summed", False),
          ("Test command", "npm test", False),
          ("Calc validation (fixed dataset)", ('✅ ' if calc_ok else '🔴 ') + v('CALC_DETAIL'), False),
        ])}
    </td></tr>
  </table>
  <!-- QA self-tests + stability -->
  <table width="100%" style="border-collapse:collapse;margin-bottom:14px">
    <tr>
      <td width="49%" style="vertical-align:top;padding-left:7px">
        {card("👤 Registration self-test", [
            ("Result", f'<span style="color:{"#16a34a" if reg_ok else "#dc2626"};font-weight:700">{reg_badge}</span>', False),
            ("Flow", "signup → profile → email", False),
            ("Reason" if not reg_ok else "Cleaned up",
             (v("REG_REASON") if not reg_ok else f'{v("REG_CLEANED")} test user(s)'), False),
        ])}
      </td>
      <td width="49%" style="vertical-align:top;padding-right:7px">
        {card("🛡️ Stability", [
            ("JS bundle", '✅' if v('JS_OK')=='true' else '🔴', False),
            ("version.json", '✅' if v('VER_OK')=='true' else '🔴', False),
            ("Auth service", '✅' if v('AUTH_OK')=='true' else '🔴', False),
            ("Live build id", f'<code style="font-size:11px;background:#f5f5f4;padding:1px 5px;border-radius:4px">{v("BUILD_ID")}</code>', False),
        ])}
      </td>
    </tr>
  </table>

  <!-- HTTP details -->
  <table width="100%" style="border-collapse:collapse;margin-bottom:14px">
    <tr><td>
      {card("🌐 HTTP details", [
          ("Status", f'{v("HTTP_STATUS")} · {v("RESPONSE_MS")} ms', False),
          ("Bundle size", f'{v("BUNDLE_KB")} KB', False),
          ("Content-Encoding", v("ENCODING"), False),
          ("Cache-Control", v("CACHE_CONTROL"), False),
      ])}
    </td></tr>
  </table>

  <!-- Footer -->
  <table width="100%" style="border-collapse:collapse">
    <tr><td style="text-align:center;padding:12px;font-size:12px;color:#a8a29e">
      <a href="https://alonktz.github.io/TimeManagmentApp/"
         style="color:#0f766e;text-decoration:none;font-weight:600">Open Timey ↗</a>
      &nbsp;·&nbsp;
      <a href="https://github.com/AlonKtz/TimeManagmentApp/actions"
         style="color:#78716c;text-decoration:none">GitHub Actions ↗</a>
      &nbsp;·&nbsp; QA Bot
    </td></tr>
  </table>

</div>
"""

all_ok = app_ok and db_ok and reg_ok and stab_ok and tests_ok and sec_ok and calc_ok
subject = (
    f"[{'OK' if all_ok else 'ISSUE'}] Timey QA {today} — "
    f"tests {'OK' if tests_ok else 'FAIL'} · reg {'OK' if reg_ok else 'FAIL'} · stability {'OK' if stab_ok else 'FAIL'} · "
    f"{v('RESPONSE_MS')}ms · CI {v('RUN_PASS')}/{int(v('RUN_PASS') or 0)+int(v('RUN_FAIL') or 0)}"
)

payload = json.dumps({
    "from": "QA Bot <onboarding@resend.dev>",
    "to":   ["alonkatz135@gmail.com"],
    "subject": subject,
    "html": html,
})
with open('/tmp/email_payload.json', 'w') as f:
    f.write(payload)
