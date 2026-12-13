import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStartedAtRange } from '../lib/session-date-range.js';

test('parses inclusive start and end date-time bounds', () => {
  const result = parseStartedAtRange('2026-12-01T10:30:00.000Z', '2026-12-02T18:45:00.000Z');

  assert.equal(result.error, undefined);
  assert.equal(result.startedAt.$gte.toISOString(), '2026-12-01T10:30:00.000Z');
  assert.equal(result.startedAt.$lte.toISOString(), '2026-12-02T18:45:00.000Z');
});

test('allows either bound to be omitted', () => {
  assert.deepEqual(parseStartedAtRange(undefined, undefined), { startedAt: {} });
  assert.equal(parseStartedAtRange(undefined, '2026-12-02T18:45:00.000Z').startedAt.$lte.toISOString(), '2026-12-02T18:45:00.000Z');
});

test('rejects invalid bounds and reversed ranges', () => {
  assert.match(parseStartedAtRange('invalid', undefined).error, /valid from/);
  assert.match(parseStartedAtRange(undefined, ['2026-12-02T18:45:00.000Z']).error, /valid to/);
  assert.match(parseStartedAtRange('2026-12-03T00:00:00.000Z', '2026-12-02T00:00:00.000Z').error, /before the end/);
});
