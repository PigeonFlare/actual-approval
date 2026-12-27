// Turns the files in data/ into small static JSON files in public/data/, which the CDN serves directly.
// Run after any change to data/: npm run build
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { districtCode, STATES, TERRITORIES } from '../public/lib/core.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** CSV with quoted fields, escaped quotes, a BOM, and CRLF or LF endings. */
export function parseCSV(raw) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const text = raw.replace(/^\uFEFF/, '');
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    if (quoted && ch !== undefined) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field.trim()); field = ''; }
    else if (ch === '\n' || ch === undefined) {
      row.push(field.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') field += ch;
  }
  const [headers = [], ...body] = rows;
  return body.map((cols) => Object.fromEntries(headers.map((h, i) => [h, cols[i] ?? ''])));
}

const safeUrl = (url) => (/^https:\/\//.test(url || '') ? url : null);

const CODES = { yea: 'Y', yes: 'Y', aye: 'Y', nay: 'N', no: 'N', present: 'P', 'not voting': '-' };

function score(record) {
  const total = record.replaceAll('.', '').length;
  const yes = record.split('Y').length - 1;
  return { yes, total, alignment: total ? yes / total : null };
}

function average(members) {
  const scored = members.filter((m) => m.total);
  if (!scored.length) throw new Error('No members with tracked votes');
  return scored.reduce((sum, m) => sum + m.alignment, 0) / scored.length;
}

export function buildCongress({ roster, votes, billRows }) {
  const bills = billRows.map((b) => {
    const support = Number.parseInt(b['Public Support %'], 10);
    return {
      name: b['Bill Title'],
      description: b['Short Description'],
      support: Number.isFinite(support) && support >= 0 && support <= 100 ? support : null,
      source: safeUrl(b.Source),
    };
  });
  const billIndex = new Map(bills.map((b, i) => [b.name, i]));
  if (!billRows.length || billIndex.size !== bills.length || bills.some((b) => !b.name)) {
    throw new Error('Each tracked bill needs a unique title');
  }
  const rollCalls = [];
  const positions = [];
  for (const chamber of ['house', 'senate']) {
    for (const [id, vote] of Object.entries(votes[chamber] || {})) {
      const bill = billIndex.get(vote.bill?.['Bill Title']);
      if (bill === undefined) throw new Error(`Untracked roll call: ${id}`);
      const row = billRows[bill];
      if (id.split('-')[0] !== row.Congress || !id.endsWith(`-${chamber}`) ||
          (row['Only Roll Call'] && row['Only Roll Call'] !== id)) {
        throw new Error(`Roll call ${id} does not match ${bills[bill].name}`);
      }
      const entries = Object.values(vote.positions || {});
      if (entries.length < (chamber === 'house' ? 400 : 90) ||
          entries.some((v) => !Object.hasOwn(CODES, String(v).toLowerCase()))) {
        throw new Error(`Incomplete or unknown positions in ${id}`);
      }
      rollCalls.push({ id, bill, chamber, date: vote.date, url: safeUrl(vote.url) });
      positions.push(vote.positions);
    }
  }

  bills.forEach((bill, i) => {
    const pin = billRows[i]['Only Roll Call'];
    if (pin && !rollCalls.some((roll) => roll.id === pin && roll.bill === i)) {
      throw new Error(`Missing pinned roll call ${pin} for ${bill.name}`);
    }
    const dates = rollCalls.filter((r) => r.bill === i).map((r) => r.date).sort();
    bill.year = dates.at(-1)?.slice(0, 4) ?? null;
  });

  const members = ['house', 'senate'].flatMap((chamber) => (roster[chamber] || []).map((m) => {
    const record = positions.map((p) => {
      const position = p[m.id] ?? (m.lis ? p[`LIS:${m.lis}`] : undefined);
      return position === undefined ? '.' : CODES[String(position).toLowerCase()];
    }).join('');
    return {
      id: m.id, name: m.name, last: m.last, aka: m.aka, party: m.party, state: m.state, chamber, upIn: m.upIn,
      ...score(record), record,
    };
  }));

  const mean = average(members);
  return {
    rosterUpdated: roster.updatedAt || null,
    stats: { billsTracked: bills.length, averageAlignment: mean, congressAlignment: mean },
    bills, rollCalls, members,
  };
}

export function buildZipShards(rows) {
  const zips = new Map();
  const tally = new Map();
  for (const { state_abbr: rawState, zcta, cd } of rows) {
    const state = (rawState || '').toUpperCase();
    if (!/^\d{5}$/.test(zcta) || !(state in STATES || state in TERRITORIES)) continue;
    if (!zips.has(zcta)) zips.set(zcta, new Set());
    zips.get(zcta).add(districtCode(state, cd));
    const prefix = zcta.slice(0, 3);
    const counts = tally.get(prefix) || tally.set(prefix, {}).get(prefix);
    counts[state] = (counts[state] || 0) + 1;
  }
  const mainState = (prefix) => Object.entries(tally.get(prefix)).sort((a, b) => b[1] - a[1])[0][0];
  const shards = {};
  for (let i = 0; i < 100; i++) shards[String(i).padStart(2, '0')] = { prefixes: {}, zips: {} };
  for (const prefix of [...tally.keys()].sort()) shards[prefix.slice(0, 2)].prefixes[prefix] = mainState(prefix);
  for (const zip of [...zips.keys()].sort()) {
    const main = mainState(zip.slice(0, 3));
    shards[zip.slice(0, 2)].zips[zip] = [...zips.get(zip)].sort((a, b) => (b.startsWith(main) - a.startsWith(main)) || a.localeCompare(b));
  }
  return shards;
}

export function buildVote({ elections, links }) {
  const states = {};
  for (const [code, set] of Object.entries(links.states)) {
    states[code] = Object.fromEntries(Object.entries(set).filter(([, url]) => safeUrl(url)));
  }
  return {
    checked: links.checked,
    elections: elections.elections.map((e) => ({ ...e, source: safeUrl(e.source) })),
    states,
  };
}

export function validateCongress(congress) {
  if (!Number.isFinite(Date.parse(congress.rosterUpdated))) throw new Error('Invalid roster date');
  const house = congress.members.filter((m) => m.chamber === 'house').length;
  const senate = congress.members.filter((m) => m.chamber === 'senate').length;
  const ids = new Set(congress.members.map((m) => m.id));
  if (ids.size !== congress.members.length || !congress.members.every((m) => m.id && m.name)) {
    throw new Error('Duplicate or missing member identity');
  }
  if (house + senate !== ids.size || house < 400 || house > 435 || senate < 90 || senate > 100) throw new Error(`Implausible roster: ${house} House, ${senate} Senate`);
  if (!congress.bills.length || !congress.rollCalls.length) throw new Error('No bills or roll calls to publish');
  if (new Set(congress.rollCalls.map((r) => r.id)).size !== congress.rollCalls.length ||
      congress.stats.billsTracked !== congress.bills.length ||
      congress.rollCalls.some((r) => !congress.bills[r.bill] || !r.id || !r.url || !r.date)) {
    throw new Error('Missing bill or roll call details');
  }
  for (const member of congress.members) {
    const { record, total, yes, alignment } = member;
    const expected = score(record);
    if (record.length !== congress.rollCalls.length || /[^YNP.\-]/.test(record) ||
        total !== expected.total || yes !== expected.yes || alignment !== expected.alignment) {
      throw new Error(`Invalid voting record for ${member.id}`);
    }
  }
  const mean = average(congress.members);
  if (congress.stats.averageAlignment !== mean || congress.stats.congressAlignment !== mean) {
    throw new Error('Invalid average alignment');
  }
}

export async function buildAll() {
  const read = (file) => fs.readFile(path.join(root, 'data', file), 'utf-8');
  const [roster, votes, bills, zips, elections, links] = await Promise.all(
    ['roster.json', 'votes.json', 'popular_bills.csv', 'us_districts.csv', 'elections.json', 'voting_links.json'].map(read),
  );
  const congress = buildCongress({ roster: JSON.parse(roster), votes: JSON.parse(votes), billRows: parseCSV(bills) });
  validateCongress(congress);

  const files = {
    'congress.json': congress,
    'vote.json': buildVote({ elections: JSON.parse(elections), links: JSON.parse(links) }),
  };
  for (const [prefix, shard] of Object.entries(buildZipShards(parseCSV(zips)))) files[`zips/${prefix}.json`] = shard;
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = await buildAll();
  const out = path.join(root, 'public', 'data');
  await fs.mkdir(path.join(out, 'zips'), { recursive: true });
  for (const [name, value] of Object.entries(files)) await fs.writeFile(path.join(out, name), JSON.stringify(value));
  console.log(`Wrote ${Object.keys(files).length} files to public/data (${files['congress.json'].members.length} members)`);
}
