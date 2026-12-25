# QA workflow changes that need a manual apply (#29, #30, #31, #32)

The Muse GitHub App installation does not have `workflows` permission, so
`.github/workflows/*` cannot be pushed through it (403). The scripts the
workflows call ARE in this PR (`.github/scripts/`). To finish, apply these
edits to `.github/workflows/qa-check.yml` manually (or grant the app
workflows permission and re-push), and add `.github/workflows/e2e.yml`
(content at the end of this file).

## qa-check.yml edits

1. Goals from repo variables (#32), in the `qa` job `env:`:
   ```yaml
   USER_GOAL: ${{ vars.QA_USER_GOAL || '50' }}
   GOAL_YEAR: ${{ vars.QA_GOAL_YEAR || '2026' }}
   ```
2. Schedule gate: add `- uses: actions/checkout@v4` as first step, and
   replace the inline Python with:
   ```yaml
   run: python3 .github/scripts/schedule_gate.py >> "$GITHUB_OUTPUT"
   ```
3. After the "App behavior regression tests" step, add (#29):
   ```yaml
   - name: Calculation validation (fixed dataset)
     id: calc
     continue-on-error: true
     run: node .github/scripts/calc-validation.mjs
   ```
4. Repo-stats step: replace the inline `python3 << 'PYEOF'` block with
   `python3 .github/scripts/qa_repo_stats.py >> $GITHUB_OUTPUT`
   (keep the curl lines above it).
5. DB-stats step: after `get()`, replace the `total_users` echo with the
   self-test exclusion (#32, see docs/qa-stats-exclude-selftest.sql):
   ```bash
   RAW_USERS=$(get total_users); SELFTEST=$(get selftest_users)
   if [ "$SELFTEST" != "ERR" ] && [ "$RAW_USERS" != "ERR" ]; then
     echo "total_users=$(( RAW_USERS - SELFTEST ))"
     echo "selftest_users=$SELFTEST"
   else
     echo "total_users=$RAW_USERS"
     echo "selftest_users=unknown"
   fi
   ```
6. Email step: add env `CALC_OK: ${{ steps.calc.outputs.calc_ok }}` and
   `CALC_DETAIL: ${{ steps.calc.outputs.calc_detail }}`, and replace the
   inline Python block with `python3 .github/scripts/qa_email.py`
   (keep the Resend curl after it).
7. Final fail step: add
   ```bash
   if [ "${{ steps.calc.outputs.calc_ok }}" != "true" ]; then
     echo "Calculation validation failed: ${{ steps.calc.outputs.calc_detail }}"
     exit 1
   fi
   ```

The full updated qa-check.yml (293 lines, down from 703) was prepared and
validated locally (YAML parses; email/repo-stats/gate scripts run against
dummy data) but could not be pushed for the permission reason above.

## e2e.yml (new file, #30)

```yaml
name: E2E (core flows)

on:
  workflow_dispatch:
  pull_request:
    paths:
      - 'src/**'
      - 'e2e/**'
      - 'playwright.config.js'
      - '.github/workflows/e2e.yml'

jobs:
  e2e:
    runs-on: ubuntu-latest
    env:
      E2E_EMAIL: ${{ secrets.E2E_EMAIL }}
      E2E_PASSWORD: ${{ secrets.E2E_PASSWORD }}
      E2E_BASE_URL: ${{ vars.E2E_BASE_URL }}
    steps:
      - uses: actions/checkout@v4
      - name: Skip when test-user secrets are not configured
        id: gate
        run: |
          if [ -z "$E2E_EMAIL" ] || [ -z "$E2E_PASSWORD" ]; then
            echo "E2E_EMAIL/E2E_PASSWORD secrets not set — skipping E2E."
            echo "run=false" >> "$GITHUB_OUTPUT"
          else
            echo "run=true" >> "$GITHUB_OUTPUT"
          fi
      - uses: actions/setup-node@v4
        if: steps.gate.outputs.run == 'true'
        with:
          node-version: 20
      - name: Install Playwright
        if: steps.gate.outputs.run == 'true'
        run: |
          npm install --no-save @playwright/test
          npx playwright install --with-deps chromium
      - name: Run E2E
        if: steps.gate.outputs.run == 'true'
        run: npx playwright test
      - name: Upload failure screenshots
        if: failure()
        uses: actions/upload-artifact@v4
        with:
          name: e2e-screenshots
          path: test-results/
          if-no-files-found: ignore
```
