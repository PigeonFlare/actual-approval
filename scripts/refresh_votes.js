// Finds the roll calls for every bill in data/popular_bills.csv from official records and saves them to
// data/votes.json. No API key is needed. Bill histories come from govinfo.gov; votes from the House Clerk and Senate.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';
import { parseCSV } from './build_data.js';

const data = (file) => new URL(`../data/${file}`, import.meta.url);
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', parseTagValue: false });
const list = (value) => (value === undefined || value === '' ? [] : [value].flat());

class SourceUnavailable extends Error {}

async function fetchXML(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; actualapproval.com)' }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parser.parse(await res.text());
    } catch (err) {
      if (attempt === 3) throw new SourceUnavailable(`${url}: ${err.message}`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
}

const PASSAGE = /^(on passage|on motion (that the house )?(to )?suspend the rules and pass|passed (house|senate)|passed\/agreed to in)/i;
const ADVANCE = /cloture on (the )?(motion to proceed|measure|bill)/i;

/** One vote per chamber: the last passage vote, or else the last vote to advance the bill. */
export function chooseVotes(actions, only = '') {
  const votes = actions.flatMap((action) => list(action.recordedVotes?.recordedVote).map((v) => ({
    id: `${v.congress}-${v.sessionNumber}-${v.rollNumber}-${v.chamber.toLowerCase()}`,
    chamber: v.chamber.toLowerCase(), roll: Number(v.rollNumber), congress: v.congress, session: v.sessionNumber,
    date: String(v.date), text: String(action.text || ''),
  })));
  if (only) {
    const selected = votes.find((v) => v.id === only);
    if (!selected) throw new Error(`Pinned roll call ${only} missing from bill history`);
    return [selected];
  }
  return ['house', 'senate'].flatMap((chamber) => {
    const last = (pattern) => votes.filter((v) => v.chamber === chamber && pattern.test(v.text)).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
    return last(PASSAGE) || last(ADVANCE) || [];
  });
}

async function loadVote(vote) {
  const positions = {};
  let date;
  let url;
  if (vote.chamber === 'house') {
    const year = 1789 + (Number(vote.congress) - 1) * 2 + Number(vote.session) - 1;
    const xml = await fetchXML(`https://clerk.house.gov/evs/${year}/roll${String(vote.roll).padStart(3, '0')}.xml`);
    for (const v of list(xml['rollcall-vote']?.['vote-data']?.['recorded-vote'])) positions[v.legislator['name-id']] = v.vote;
    date = xml['rollcall-vote']?.['vote-metadata']?.['action-date'];
    url = `https://clerk.house.gov/Votes/${year}${vote.roll}`;
  } else {
    const base = `https://www.senate.gov/legislative/LIS/roll_call_votes/vote${vote.congress}${vote.session}/vote_${vote.congress}_${vote.session}_${String(vote.roll).padStart(5, '0')}`;
    const xml = await fetchXML(`${base}.xml`);
    for (const v of list(xml.roll_call_vote?.members?.member)) positions[`LIS:${v.lis_member_id}`] = v.vote_cast;
    date = xml.roll_call_vote?.vote_date?.replace(/,\s+\d\d?:.*$/, '');
    url = `${base}.htm`;
  }
  const day = new Date(`${date} UTC`); // The chamber's own calendar day, not the UTC timestamp.
  if (Number.isNaN(day.getTime())) throw new Error(`${vote.id} has no readable date`);
  return { date: day.toISOString().slice(0, 10), url, positions };
}

// A later passage vote may replace cloture. An empty or truncated history must not erase a vote.
export function checkContinuity(bills, saved, next) {
  for (const chamber of ['house', 'senate']) {
    const current = new Map(Object.entries(next[chamber]).map(([id, v]) => [v.bill['Bill Title'], id]));
    for (const [id, old] of Object.entries(saved[chamber])) {
      const title = old.bill['Bill Title'];
      const row = bills.find((b) => b['Bill Title'] === title && b.Congress === id.split('-')[0]);
      if (!row || row['Only Roll Call']) continue;
      const replacement = current.get(title);
      if (!replacement || next[chamber][replacement].date < old.date) {
        throw new Error(`${title}: missing or older replacement for ${id}`);
      }
      if (replacement !== id) console.log(`${title}: ${id} replaced by ${replacement}`);
    }
  }
}

async function run() {
  const bills = parseCSV(await fs.readFile(data('popular_bills.csv'), 'utf-8'));
  if (!bills.length) throw new Error('No tracked bills');
  const saved = JSON.parse(await fs.readFile(data('votes.json'), 'utf-8'));
  const next = { house: {}, senate: {} };
  let unavailable = 0;
  for (const bill of bills) {
    const title = bill['Bill Title'];
    try {
      const [, letters, number] = title.match(/^([A-Za-z. ]+?)\s*(\d+)$/);
      const type = letters.replace(/[^A-Za-z]/g, '').toLowerCase();
      const congress = bill.Congress;
      const xml = await fetchXML(`https://www.govinfo.gov/bulkdata/BILLSTATUS/${congress}/${type}/BILLSTATUS-${congress}${type}${number}.xml`);
      if (!xml.billStatus?.bill) throw new Error('unexpected bill record');
      const votes = chooseVotes(list(xml.billStatus.bill.actions?.item), bill['Only Roll Call']);
      const found = [];
      for (const vote of votes) {
        const old = saved[vote.chamber]?.[vote.id];
        const record = old?.url ? old : await loadVote(vote);
        if (next[vote.chamber][vote.id]) throw new Error(`Duplicate roll call ${vote.id}`);
        found.push([vote, record]);
      }
      for (const [vote, { date, url, positions }] of found) {
        next[vote.chamber][vote.id] = { bill: { 'Bill Title': title }, date, url, positions };
      }
      console.log(`${title}: ${votes.map((v) => v.id).join(', ') || 'no floor vote yet'}`);
    } catch (err) {
      if (!(err instanceof SourceUnavailable)) throw new Error(`${title}: ${err.message}`, { cause: err });
      unavailable++;
      for (const chamber of ['house', 'senate']) {
        for (const [id, vote] of Object.entries(saved[chamber])) {
          if (vote.bill['Bill Title'] === title && id.split('-')[0] === bill.Congress) next[chamber][id] = vote;
        }
      }
      console.warn(`::warning::${title}: retained previous votes. ${err.message}`);
    }
  }
  if (unavailable === bills.length) throw new Error('All bill sources unavailable');
  checkContinuity(bills, saved, next);
  await fs.writeFile(data('votes.json'), `${JSON.stringify(next, null, 1)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await run();
