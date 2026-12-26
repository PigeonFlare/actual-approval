// Search and lookup logic shared by the browser, the edge functions and the local server.
// Everything here is pure: callers pass in the data.

export const STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania',
  RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
  VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};
export const TERRITORIES = {
  AS: 'American Samoa', GU: 'Guam', MP: 'Northern Mariana Islands', PR: 'Puerto Rico', VI: 'U.S. Virgin Islands',
};
export const placeName = (code) => STATES[code] || TERRITORIES[code] || code;
export const hasVotingMembers = (code) => code in STATES && code !== 'DC';

export const MAX_QUERY = 100;

export function normalize(text) {
  return String(text ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function districtCode(state, district) {
  const n = Number(district);
  // The Census file marks at-large seats 0 and delegate seats 98.
  if (!Number.isInteger(n) || n <= 0 || n === 98) return `${state}-AL`;
  return `${state}-${String(n).padStart(2, '0')}`;
}

export function districtLabel(code) {
  const [state, district] = String(code).split('-');
  if (!district) return placeName(state);
  return district === 'AL' ? `${placeName(state)}, at large` : `${placeName(state)}, district ${Number(district)}`;
}

const STATE_BY_NAME = new Map(
  [...Object.entries(STATES), ...Object.entries(TERRITORIES)].map(([code, name]) => [normalize(name), code]),
);

/** Decide what a person typed: a ZIP, a district, a state, or a name. */
export function parseQuery(raw) {
  const text = String(raw ?? '').trim().slice(0, MAX_QUERY);
  if (!text) return { kind: 'empty', text };
  const zip = text.match(/^(\d{5})(?:[-\s]?\d{4})?$/);
  if (zip) return { kind: 'zip', zip: zip[1], text };
  if (/^[\d\s-]+$/.test(text)) return { kind: 'bad-zip', text };

  const district = text.match(/^([a-z]{2})[\s-]*(\d{1,2}|al)$/i);
  if (district && /[\s\d-]/.test(text)) {
    const state = district[1].toUpperCase();
    if (state in STATES) return { kind: 'district', state, district: districtCode(state, district[2]), text };
  }
  const code = text.toUpperCase();
  const state = code in STATES || code in TERRITORIES ? code : STATE_BY_NAME.get(normalize(text));
  // A state can also be a person's name ("Virginia"), so callers still run the name search.
  return state ? { kind: 'state', state, text } : { kind: 'name', text };
}

/** Precompute normalized words once, so each keystroke only compares strings. */
export function buildIndex(members) {
  return members.map((member) => ({
    member,
    words: [...new Set(normalize(`${member.name} ${member.aka || ''}`).split(' '))],
  }));
}

function withinEdits(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let before = null;
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (before && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2] + 1);
      row[j] = cost;
      if (cost < best) best = cost;
    }
    if (best > max) return false;
    before = prev;
    prev = row;
  }
  return prev[b.length] <= max;
}

function scoreWord(token, words, fuzzy) {
  let best = Infinity;
  for (const word of words) {
    if (word === token) return 0;
    if (word.startsWith(token)) best = Math.min(best, 1);
    else if (token.length > 2 && word.includes(token)) best = Math.min(best, 2);
  }
  if (best === Infinity && fuzzy && token.length >= 4) {
    const max = token.length >= 8 ? 2 : 1;
    if (words.some((word) => word.length >= 4 && withinEdits(token, word, max))) best = 3;
  }
  return best;
}

const TITLES = new Set(['rep', 'representative', 'sen', 'senator', 'congressman', 'congresswoman', 'president']);

export function searchNames(index, text) {
  const all = normalize(text).split(' ').filter(Boolean);
  const named = all.filter((t) => !TITLES.has(t));
  const tokens = named.length ? named : all;
  if (!tokens.length) return [];
  const run = (fuzzy) => {
    const hits = [];
    for (const { member, words } of index) {
      let score = 0;
      for (const token of tokens) {
        score += scoreWord(token, words, fuzzy);
        if (score === Infinity) break;
      }
      if (score !== Infinity) hits.push({ member, score });
    }
    return hits.sort((a, b) => a.score - b.score || a.member.name.localeCompare(b.member.name)).map((h) => h.member);
  };
  const exact = run(false);
  return exact.length ? exact : run(true); // Only tolerate typos when nothing matches as typed.
}

const EMPTY = { house: [], senate: [], states: [], notes: [] };

function resultFor(members, states, districts, notes = []) {
  const wanted = districts && new Set(districts);
  const house = members.filter((m) => m.chamber === 'house' && (wanted ? wanted.has(m.state) : states.includes(m.state.slice(0, 2))));
  const senate = members.filter((m) => m.chamber === 'senate' && states.includes(m.state));
  const all = [...notes];
  for (const state of states) {
    if (!hasVotingMembers(state)) all.push({ type: 'no-voting-members', state });
  }
  for (const code of wanted || []) {
    if (hasVotingMembers(code.slice(0, 2)) && !house.some((m) => m.state === code)) all.push({ type: 'vacant', district: code });
  }
  return { house, senate, states, notes: all };
}

export const shardFor = (zip) => zip.slice(0, 2);

/** Resolve a ZIP against its shard. Returns null when the ZIP can't be placed at all. */
export function lookupZip(members, shard, zip) {
  const districts = shard?.zips?.[zip];
  if (districts?.length) {
    // The build script lists the ZIP's main state first.
    const main = districts[0].slice(0, 2);
    const inMain = districts.filter((d) => d.startsWith(main));
    const others = [...new Set(districts.map((d) => d.slice(0, 2)))].filter((s) => s !== main);
    const notes = [];
    if (inMain.length > 1) notes.push({ type: 'split-zip', count: inMain.length });
    if (others.length) notes.push({ type: 'crosses-states', states: others });
    return resultFor(members, [main], inMain, notes);
  }
  // PO box and single-building ZIPs have no Census area. Their prefix still identifies the state.
  const state = shard?.prefixes?.[zip.slice(0, 3)];
  return state ? resultFor(members, [state], null, [{ type: 'zip-approximate', state }]) : null;
}

/**
 * Run any query. loadShard(prefix) returns the ZIP shard and is only called for ZIPs.
 * error is one of: empty, bad-zip, unknown-zip, no-match.
 */
export async function search({ members, index }, raw, loadShard) {
  const query = parseQuery(raw);
  if (query.kind === 'empty' || query.kind === 'bad-zip') return { ...EMPTY, query, error: query.kind };
  if (query.kind === 'zip') {
    const found = lookupZip(members, await loadShard(shardFor(query.zip)), query.zip);
    return found ? { ...found, query } : { ...EMPTY, query, error: 'unknown-zip' };
  }
  if (query.kind === 'district') {
    const known = members.some((m) => m.chamber === 'house' && m.state === query.district);
    return known
      ? { ...resultFor(members, [query.state], [query.district]), query }
      : { ...resultFor(members, [query.state], null, [{ type: 'unknown-district', district: query.district }]), query };
  }
  const named = searchNames(index, query.text);
  if (query.kind === 'state') {
    const byState = resultFor(members, [query.state], null);
    const merge = (chamber) => [...new Set([...byState[chamber], ...named.filter((m) => m.chamber === chamber)])];
    // Two-letter codes would match far too many names, so only full state names add people.
    return { ...byState, ...(query.text.length > 2 ? { house: merge('house'), senate: merge('senate') } : {}), query };
  }
  const result = {
    ...EMPTY,
    query,
    house: named.filter((m) => m.chamber === 'house'),
    senate: named.filter((m) => m.chamber === 'senate'),
  };
  return named.length ? result : { ...result, error: 'no-match' };
}

export const matchesPresident = (president, text) => searchNames(buildIndex([president]), text).length > 0;

const POSITIONS = { Y: 'Yea', N: 'Nay', P: 'Present', '-': 'Not voting' };

/** Expand a member's compact vote string into readable rows. */
export function votingRecord(data, member) {
  return data.rollCalls.flatMap((roll, i) => {
    const position = POSITIONS[member.record[i]];
    return position ? [{ bill: data.bills[roll.bill], chamber: roll.chamber, position }] : [];
  });
}

export const SORTS = {
  name: (a, b) => lastName(a).localeCompare(lastName(b)) || a.name.localeCompare(b.name),
  'align-desc': (a, b) => (b.alignment ?? -1) - (a.alignment ?? -1) || SORTS.name(a, b),
  'align-asc': (a, b) => (a.alignment ?? 2) - (b.alignment ?? 2) || SORTS.name(a, b),
  state: (a, b) => a.state.localeCompare(b.state) || SORTS.name(a, b),
};
const lastName = (m) => m.last || m.name;

export function filterMembers(data, { chamber, q = '', party = 'all', state = 'all', sort = 'name' }) {
  let list = data.members;
  if (q.trim()) list = searchNames(data.index, q);
  list = list.filter((m) => m.chamber === chamber
    && (party === 'all' || m.party[0] === party)
    && (state === 'all' || m.state.slice(0, 2) === state));
  return [...list].sort(SORTS[sort] || SORTS.name);
}
