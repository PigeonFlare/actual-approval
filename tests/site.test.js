import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import fs from 'node:fs';
import { buildIndex, lookupZip, parseQuery, search, shardFor } from '../public/lib/core.js';
import { calendarFile, generalElectionDate, timeUntil, upcomingElections } from '../public/lib/elections.js';
import { buildAll, buildZipShards, parseCSV } from '../scripts/build_data.js';
import { chooseVotes } from '../scripts/refresh_votes.js';
import { versionedFiles } from '../scripts/version_assets.js';
import { app } from '../server.js';

const readJSON = (path) => JSON.parse(fs.readFileSync(new URL(`../public/data/${path}`, import.meta.url)));
const congress = readJSON('congress.json');
const data = { ...congress, index: buildIndex(congress.members) };
const run = (q) => search(data, q, async (prefix) => readJSON(`zips/${prefix}.json`));
const names = (r) => [...r.house, ...r.senate].map((m) => m.name);

let server;
let base;
before(async () => {
  server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

test('published data matches the source files', async () => {
  for (const [name, value] of Object.entries(await buildAll())) {
    assert.deepEqual(readJSON(name), JSON.parse(JSON.stringify(value)), `${name} is stale. Run npm run build`);
  }
});

test('every script and stylesheet reference carries the current version', async () => {
  for (const [name, text] of Object.entries(await versionedFiles())) {
    assert.equal(fs.readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf-8'), text, `${name} is out of date. Run npm run build`);
  }
});

test('queries are classified', () => {
  const kind = (q) => parseQuery(q).kind;
  assert.equal(kind(''), 'empty');
  assert.equal(kind('   '), 'empty');
  assert.equal(kind(null), 'empty');
  assert.equal(kind('95135'), 'zip');
  assert.equal(parseQuery('95135-1234').zip, '95135');
  assert.equal(kind('951'), 'bad-zip');
  assert.equal(kind('951355'), 'bad-zip');
  assert.equal(parseQuery('ca-17').district, 'CA-17');
  assert.equal(parseQuery('AL 4').district, 'AL-04');
  assert.equal(parseQuery('WY-AL').district, 'WY-AL');
  assert.equal(kind('ZZ-99'), 'name');
  assert.equal(parseQuery('new york').state, 'NY');
  assert.equal(parseQuery('tx').state, 'TX');
  assert.equal(parseQuery('x'.repeat(5000)).text.length, 100);
});

test('name search handles accents, titles, order, nicknames and typos', async () => {
  // Fixed names, so an election result can't break the tests.
  const people = ['Nydia M. Velázquez', 'Ted Cruz', 'Nancy Pelosi', 'Bernard Sanders'].map((name) => ({ name, chamber: 'house', state: 'CA-01', party: 'I' }));
  people[3].aka = 'Bernie';
  const find = async (q) => search({ members: people, index: buildIndex(people) }, q);
  assert.deepEqual(names(await find('velazquez')), ['Nydia M. Velázquez']);
  assert.deepEqual(names(await find('Sen. Cruz')), ['Ted Cruz']);
  assert.deepEqual(names(await find('pelosi nancy')), ['Nancy Pelosi']);
  assert.deepEqual(names(await find('peloci')), ['Nancy Pelosi']);
  assert.deepEqual(names(await find('bernie')), ['Bernard Sanders']);
  for (const q of ['zzzzqqq', '<script>', '🗳️']) assert.equal((await find(q)).error, 'no-match');
});

test('the right vote is chosen for each chamber', () => {
  const vote = (chamber, rollNumber, date, text) => ({ text, recordedVotes: { recordedVote: { chamber, rollNumber, date, congress: 118, sessionNumber: 2 } } });
  const pick = (...actions) => chooseVotes(actions).map((v) => v.id);
  assert.deepEqual(pick(vote('House', 344, '2024-07-10T19:00:00Z', 'On motion to recommit Failed'), vote('House', 345, '2024-07-10T20:00:00Z', 'On passage Passed by recorded vote')), ['118-2-345-house']);
  assert.deepEqual(pick(vote('Senate', 326, '2024-12-18T00:00:00Z', 'Cloture on the motion to proceed to the measure invoked'), vote('Senate', 338, '2024-12-21T00:00:00Z', 'Passed Senate without amendment'), vote('Senate', 333, '2024-12-20T00:00:00Z', 'Amendment SA 1 not agreed to')), ['118-2-338-senate']);
  assert.deepEqual(pick(vote('Senate', 1, '2024-01-01T00:00:00Z', 'Amendment SA 1 agreed to')), []);
  assert.deepEqual(pick({ text: 'Introduced in House' }), []);
});

test('ZIP search covers split, unmapped, territory and unknown ZIPs', async () => {
  const sanJose = await run('95135');
  assert.ok(sanJose.house.length >= 1 && sanJose.house.every((m) => m.state.startsWith('CA')));
  assert.equal(sanJose.senate.length, 2);
  const rome = await run('30165');
  assert.ok(rome.house.every((m) => m.state.startsWith('GA')), 'a sliver in another state must not win');
  assert.ok(rome.notes.some((n) => n.type === 'crosses-states' && n.states.includes('AL')));
  assert.ok((await run('00901')).notes.some((n) => n.type === 'no-voting-members'));
  assert.ok((await run('20001')).notes.some((n) => n.type === 'no-voting-members'));
  assert.equal((await run('00000')).error, 'unknown-zip');
  const shard = readJSON('zips/10.json');
  assert.equal(lookupZip(data.members, shard, '10150').notes[0].type, 'zip-approximate');
});

test('a seat with no member is reported', async () => {
  const members = data.members.filter((m) => m.state !== 'CA-17');
  const result = lookupZip(members, { zips: { 95050: ['CA-17'] } }, '95050');
  assert.deepEqual(result.notes, [{ type: 'vacant', district: 'CA-17' }]);
});

test('every mapped ZIP resolves', () => {
  let count = 0;
  for (let i = 0; i < 100; i++) {
    const prefix = String(i).padStart(2, '0');
    const shard = readJSON(`zips/${prefix}.json`);
    for (const zip of Object.keys(shard.zips)) {
      assert.equal(shardFor(zip), prefix);
      const r = lookupZip(data.members, shard, zip);
      assert.ok(r.house.length || r.senate.length || r.notes.length, zip);
      count += 1;
    }
  }
  assert.ok(count > 33000);
});

test('scores are sound', () => {
  for (const m of congress.members) {
    assert.ok(m.yes <= m.total);
    assert.equal(m.alignment === null, m.total === 0);
    assert.equal(m.record.length, congress.rollCalls.length);
  }
});

test('CSV parsing copes with quotes, BOM and CRLF', () => {
  assert.deepEqual(parseCSV('\uFEFFa,b\r\n"x, ""y""",2\r\n\r\n'), [{ a: 'x, "y"', b: '2' }]);
  assert.deepEqual(parseCSV(''), []);
  assert.deepEqual(Object.values(buildZipShards([{ state_abbr: 'XX', zcta: 'bad', cd: '1' }])).filter((s) => Object.keys(s.zips).length), []);
});

test('general election dates follow the statute', () => {
  assert.deepEqual([2024, 2026, 2028, 2030, 2032].map(generalElectionDate), ['2024-11-05', '2026-11-03', '2028-11-07', '2030-11-05', '2032-11-02']);
});

test('countdowns never run out and tolerate bad entries', () => {
  const ids = (now, curated) => upcomingElections(curated, now).map((e) => e.id);
  assert.deepEqual(ids(new Date(2026, 11, 26)), ['general-2028']);
  assert.deepEqual(ids(new Date(2028, 10, 7, 20)), ['general-2028'], 'still listed on election day');
  assert.deepEqual(ids(new Date(2028, 10, 8)), ['general-2030']);
  assert.deepEqual(ids(new Date(2026, 11, 26), [null, {}, { id: 'x', name: 'x', date: 'soon' }, { id: 'old', name: 'old', date: '2020-01-01' }]), ['general-2028']);
  assert.deepEqual(ids(new Date(2026, 11, 26), 'garbage'), ['general-2028']);
  assert.equal(timeUntil('2028-11-07', new Date(2028, 10, 7, 9)).today, true);
  assert.equal(timeUntil('2028-11-07', new Date(2028, 10, 6)).days, 1);
  assert.match(calendarFile({ id: 'a', name: 'A, B', date: '2028-11-07' }), /DTSTART;VALUE=DATE:20281107\r\nDTEND;VALUE=DATE:20281108\r\nSUMMARY:A\\, B/);
});

test('every state has official links', () => {
  const { states } = readJSON('vote.json');
  assert.equal(Object.keys(states).length, 51);
  for (const [code, links] of Object.entries(states)) {
    assert.ok(links.status && links.mail && links.polls, code);
    for (const url of Object.values(links)) assert.ok(url.startsWith('https://'), url);
  }
});

test('the API keeps its contract and fails cleanly', async () => {
  const get = async (path, init) => { const res = await fetch(base + path, init); return [res.status, await res.json(), res]; };
  assert.equal((await get('/api/house'))[1][0].votes.total >= 0, true);
  assert.equal((await get('/api/senate'))[1].length, congress.members.filter((m) => m.chamber === 'senate').length);
  assert.equal((await get('/api/bills'))[1][0].support_percent, 68);
  assert.equal((await get('/api/stats'))[1].billsTracked, congress.bills.length);
  assert.equal((await get('/api/congress'))[1].members.length > 490, true);
  assert.equal((await get('/api/search?zip=95135'))[0], 200);
  assert.equal((await get('/api/search?zip=12'))[0], 400);
  assert.equal((await get('/api/search?zip=951351'))[0], 400);
  assert.equal((await get('/api/search?zip=00000'))[0], 404);
  assert.equal((await get('/api/search?name=zzzzqqq'))[0], 404);
  assert.equal((await get('/api/house', { method: 'POST' }))[0], 405);
  assert.equal((await get('/api/nope'))[0], 404);
  assert.equal((await fetch(`${base}/missing.js`)).status, 404);
  const page = await fetch(`${base}/vote`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
});
