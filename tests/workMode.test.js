import test from 'node:test';
import assert from 'node:assert/strict';
import { isHourlyWorker, normalizeWorkMode, WORK_MODES } from '../src/utils/workMode.js';

test('normalizes only supported exclusive employment modes', () => {
  assert.equal(normalizeWorkMode('hourly'), WORK_MODES.HOURLY);
  assert.equal(normalizeWorkMode('monthly'), WORK_MODES.MONTHLY);
  assert.equal(normalizeWorkMode('other'), WORK_MODES.MONTHLY);
  assert.equal(isHourlyWorker({ workMode: 'hourly' }), true);
  assert.equal(isHourlyWorker({ work_mode: 'monthly' }), false);
});
