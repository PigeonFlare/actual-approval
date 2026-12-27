import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildCongress, parseCSV } from '../scripts/build_data.js';
import { checkContinuity, chooseVotes } from '../scripts/refresh_votes.js';
import { shouldPublish } from '../scripts/should_publish.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const current = JSON.parse(read('public/data/congress.json'));
const billRows = parseCSV(read('data/popular_bills.csv'));
const roster = JSON.parse(read('data/roster.json'));
const votes = JSON.parse(read('data/votes.json'));

test('publish content changes immediately and renew unchanged data after 23 hours', () => {
  const later = (hours) => ({
    ...current, rosterUpdated: new Date(Date.parse(current.rosterUpdated) + hours * 3600000).toISOString(),
  });
  assert.equal(shouldPublish(later(1), current), false);
  assert.equal(shouldPublish(later(23), current), true);
  const changed = structuredClone(later(1));
  changed.members[0].name += ' Jr.';
  assert.equal(shouldPublish(changed, current), true);
  assert.throws(() => shouldPublish(later(-1), current), /older/);
});

test('invalid snapshots cannot silently replace published scores', () => {
  for (const breakData of [
    (d) => { d.rosterUpdated = 'bad date'; },
    (d) => { d.rollCalls.pop(); },
    (d) => { d.members[0].yes++; },
    (d) => { d.members[0].id = d.members[1].id; },
    (d) => { d.stats.averageAlignment = -1; },
  ]) {
    const bad = structuredClone(current);
    breakData(bad);
    assert.throws(() => shouldPublish(bad, current));
    assert.throws(() => shouldPublish(current, bad));
  }
});

test('an explicit roll call survives later votes on other versions', () => {
  const action = (rollNumber, date) => ({
    text: 'On passage', recordedVotes: { recordedVote: { chamber: 'House', congress: 117, sessionNumber: 1, rollNumber, date } },
  });
  const history = [action(385, '2021-11-19'), action(400, '2021-12-01')];
  assert.equal(chooseVotes(history)[0].roll, 400);
  assert.equal(chooseVotes(history, '117-1-385-house')[0].roll, 385);
  assert.throws(() => chooseVotes([], '117-1-385-house'), /Pinned/);
});

test('a truncated bill history cannot erase an existing chamber vote', () => {
  const next = structuredClone(votes);
  const id = '118-2-345-house';
  const original = next.house[id];
  delete next.house[id];
  assert.throws(() => checkContinuity(billRows, votes, next), /118-2-345-house/);
  next.house['118-2-346-house'] = { ...original, date: '2024-01-01' };
  assert.throws(() => checkContinuity(billRows, votes, next), /older/);
  next.house['118-2-346-house'].date = '2024-08-01';
  checkContinuity(billRows, votes, next);
});

test('reject unknown positions and roll calls from another Congress', () => {
  const invalid = structuredClone(votes);
  const positions = invalid.house['118-2-345-house'].positions;
  positions[Object.keys(positions)[0]] = 'Unknown';
  assert.throws(() => buildCongress({ roster, votes: invalid, billRows }), /positions/);
  const rows = billRows.map((r) => ({ ...r, Congress: '999' }));
  assert.throws(() => buildCongress({ roster, votes, billRows: rows }), /does not match/);
});

test('a pinned roll call is required in the published vote data', () => {
  const missing = structuredClone(votes);
  delete missing.house['117-1-385-house'];
  assert.throws(() => buildCongress({ roster, votes: missing, billRows }), /Missing pinned/);
});
