// Downloads the current members of Congress into data/roster.json, then run: npm run build (npm run refresh does everything)
import fs from 'node:fs/promises';
import { districtCode, hasVotingMembers, normalize } from '../public/lib/core.js';

const SOURCES = [
  'https://unitedstates.github.io/congress-legislators/legislators-current.json',
  'https://theunitedstates.io/congress-legislators/legislators-current.json',
];

async function download() {
  for (const url of SOURCES) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json(); // Throws on a truncated body, which triggers a retry.
      } catch (err) {
        console.warn(`${url} attempt ${attempt}: ${err.message}`);
      }
    }
  }
  throw new Error('Every roster source failed. data/roster.json is unchanged.');
}

const roster = { updatedAt: new Date().toISOString(), house: [], senate: [] };
for (const { id, name, terms } of await download()) {
  const term = terms.at(-1);
  if (!hasVotingMembers(term.state)) continue;
  const full = name.official_full || `${name.first} ${name.last}`;
  const known = normalize(full).split(' ');
  const aka = [name.first, name.nickname, name.last].filter((n) => n && !normalize(n).split(' ').every((w) => known.includes(w)));
  const member = {
    id: id.bioguide,
    lis: id.lis,
    name: full,
    last: name.last,
    aka: aka.join(' ') || undefined,
    party: term.party,
    state: term.type === 'rep' ? districtCode(term.state, term.district) : term.state,
    upIn: Number(term.end.slice(0, 4)) - 1,
  };
  roster[term.type === 'rep' ? 'house' : 'senate'].push(member);
}
if (roster.house.length < 400 || roster.senate.length < 90) throw new Error('Downloaded roster is incomplete. data/roster.json is unchanged.');
await fs.writeFile(new URL('../data/roster.json', import.meta.url), `${JSON.stringify(roster, null, 2)}\n`);
console.log(`Saved ${roster.house.length} House and ${roster.senate.length} Senate members`);
