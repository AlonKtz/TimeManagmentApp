#!/usr/bin/env python3
"""Repo/deploy/CI stats for the QA email (#31). Reads /tmp/*.json written
by the workflow curl step; prints key=value lines for $GITHUB_OUTPUT."""
import json
from datetime import datetime, timezone

def load(p):
    try: return json.load(open(p))
    except: return {}

def ago(iso):
    if not iso: return 'N/A'
    try:
        dt = datetime.fromisoformat(iso.replace('Z', '+00:00'))
        diff = datetime.now(timezone.utc) - dt
        h = int(diff.total_seconds() // 3600)
        if h < 24: return f"{h}h ago"
        return f"{h // 24}d ago"
    except: return 'N/A'

master = load('/tmp/last_commit.json')
pages  = load('/tmp/gh_pages_commit.json')
prs    = load('/tmp/prs.json')
issues = load('/tmp/issues.json')
runs   = load('/tmp/runs.json')

# Master commit
mc = master.get('commit', {})
master_sha     = master.get('sha', 'N/A')[:7]
master_msg     = mc.get('message', 'N/A').splitlines()[0][:60]
master_author  = mc.get('author', {}).get('name', 'N/A')
master_date    = mc.get('author', {}).get('date', '')
master_ago     = ago(master_date)

# gh-pages commit
pc = pages.get('commit', {})
pages_sha      = pages.get('sha', 'N/A')[:7]
pages_msg      = pc.get('message', 'N/A').splitlines()[0][:60]
pages_date     = pc.get('author', {}).get('date', '')
pages_ago      = ago(pages_date)

# gh-pages commit messages are "deploy: <full-sha>", extract that SHA
pages_deployed_sha = ''
raw_pages_msg = pc.get('message', '')
if raw_pages_msg.startswith('deploy:'):
    pages_deployed_sha = raw_pages_msg.split('deploy:')[-1].strip()[:7]
else:
    pages_deployed_sha = pages_sha  # fallback

full_master_sha = master.get('sha', '')
deploy_synced = full_master_sha.startswith(pages_deployed_sha) if pages_deployed_sha else master_sha == pages_sha
if deploy_synced:
    deploy_lag = 'up to date'
else:
    # A just-pushed commit is still deploying (deploys finish in ~2 min).
    # Only flag a real lag once master has been undeployed for a while,
    # so pushing right before a QA run doesn't raise a false alarm.
    try:
        _dt = datetime.fromisoformat(master_date.replace('Z', '+00:00'))
        _mins = (datetime.now(timezone.utc) - _dt).total_seconds() / 60
    except Exception:
        _mins = 999
    deploy_lag = 'deploying' if _mins < 15 else f'master is ahead ({master_sha} vs deployed {pages_deployed_sha})'

# PRs and issues
open_prs    = len(prs) if isinstance(prs, list) else 0
open_issues = sum(1 for i in (issues if isinstance(issues, list) else []) if 'pull_request' not in i)

# CI run history — last 10 runs
run_list = (runs.get('workflow_runs') or [])[:10]
run_dots = ''.join(
    '✅' if r.get('conclusion') == 'success' else
    '❌' if r.get('conclusion') == 'failure' else
    '⏳'
    for r in run_list
)
run_pass = sum(1 for r in run_list if r.get('conclusion') == 'success')
run_fail = sum(1 for r in run_list if r.get('conclusion') == 'failure')

print(f"master_sha={master_sha}")
print(f"master_msg={master_msg}")
print(f"master_author={master_author}")
print(f"master_ago={master_ago}")
print(f"pages_sha={pages_sha}")
print(f"pages_msg={pages_msg}")
print(f"pages_ago={pages_ago}")
print(f"deploy_lag={deploy_lag}")
print(f"open_prs={open_prs}")
print(f"open_issues={open_issues}")
print(f"run_dots={run_dots}")
print(f"run_pass={run_pass}")
print(f"run_fail={run_fail}")
