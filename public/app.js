import { h, external, getJSON, pct, storage } from './lib/dom.js?v=fbcc8ff55d';
import {
  buildIndex, districtLabel, filterMembers, hasVotingMembers, matchesPresident, parseQuery, placeName, search, searchNames,
  shardFor, STATES, votingRecord, MAX_QUERY,
} from './lib/core.js?v=fbcc8ff55d';
import { formatDate, localISODate, timeUntil, upcomingElections } from './lib/elections.js?v=fbcc8ff55d';
import { savedState, votePage } from './lib/vote.js?v=fbcc8ff55d';

const main = document.getElementById('main');
const local = storage('localStorage');
const session = storage('sessionStorage');
const PAGE_SIZE = 40;
const PRESIDENT = { name: 'Donald J. Trump' };

// Live data first. If that is slow or down, use the copy deployed with the site.
const loadCongress = () => getJSON('/api/congress', { tries: 1, timeout: 4000 }).catch(() => getJSON('/data/congress.json')).then((data) => {
  data.index ||= buildIndex(data.members);
  return data;
});
const loadShard = (prefix) => getJSON(`/data/zips/${prefix}.json`);

/* ---------- Members ---------- */

const PARTIES = { D: 'Democrat', R: 'Republican', I: 'Independent' };

function partyTag(party) {
  const letter = PARTIES[party?.[0]] ? party[0] : 'I';
  return h('span', { class: `party party-${letter.toLowerCase()}` }, PARTIES[letter]);
}

function memberCard(member, data) {
  const list = h('ul', { class: 'record' });
  const details = member.total > 0 && h('details', {
    ontoggle: () => {
      if (list.childElementCount) return; // Built on first open, so long lists stay light.
      list.append(...votingRecord(data, member).map(({ bill, roll, position }) => h('li', {},
        h('span', {}, bill.description, h('small', {}, `${bill.name}, `, roll.url ? external(roll.url, formatDate(roll.date)) : formatDate(roll.date))),
        h('b', { class: `position ${position === 'Yea' ? 'yea' : position === 'Nay' ? 'nay' : ''}` }, position))));
    },
  }, h('summary', {}, 'Voting record'), list);
  return h('article', { class: 'member' },
    h('div', { class: 'member-top' },
      h('div', {}, h('h3', {}, member.name), h('p', {}, districtLabel(member.state)), partyTag(member.party)),
      member.total > 0
        ? h('div', { class: 'score' }, h('strong', {}, pct(member.alignment)), h('span', {}, `${member.yes} of ${member.total} votes`))
        : h('div', { class: 'score none' }, h('span', {}, 'No tracked votes yet'))),
    member.total > 0 && h('div', { class: 'meter', 'aria-hidden': 'true' }, meterFill(member.alignment)),
    details);
}

function meterFill(value) {
  const fill = h('i');
  fill.style.setProperty('--fill', Math.min(1, Math.max(0, value || 0)));
  return fill;
}

/** A card grid that draws in batches. */
function memberGrid(members, data) {
  const grid = h('div', { class: 'member-grid' });
  const more = h('button', { type: 'button', class: 'button quiet more' });
  let shown = 0;
  function grow() {
    const next = members.slice(shown, shown + PAGE_SIZE).map((m) => memberCard(m, data));
    grid.append(...next);
    if (shown) next[0]?.querySelector('summary')?.focus({ preventScroll: true });
    shown += next.length;
    more.hidden = shown >= members.length;
    more.textContent = `Show ${Math.min(PAGE_SIZE, members.length - shown)} more`;
  }
  more.addEventListener('click', grow);
  grow();
  return [grid, more];
}

function checkedNote(data) {
  const date = new Date(data.rosterUpdated);
  return !Number.isNaN(date.getTime()) && h('p', { class: 'fine-print checked' }, `Members and votes last checked ${formatDate(localISODate(date))}.`);
}

/* ---------- Search box ---------- */

function searchBox({ value = '', autofocus = false } = {}) {
  const input = h('input', {
    type: 'text', id: 'q', name: 'q', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'suggestions', 'aria-autocomplete': 'list',
    autocomplete: 'off', autocapitalize: 'off', spellcheck: false, maxlength: String(MAX_QUERY), placeholder: 'ZIP, name, state or district',
  });
  input.value = value;
  const list = h('ul', { id: 'suggestions', class: 'suggestions', role: 'listbox', 'aria-label': 'Suggestions', hidden: true });
  const error = h('p', { class: 'field-error', role: 'alert' });
  let active = -1;

  const close = () => { list.hidden = true; active = -1; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  const go = (q) => { close(); navigate(`/search?q=${encodeURIComponent(q)}`); };
  const mark = (next) => {
    const items = [...list.children];
    active = (next + items.length) % items.length;
    items.forEach((item, i) => item.setAttribute('aria-selected', String(i === active)));
    input.setAttribute('aria-activedescendant', items[active].id);
  };

  input.addEventListener('input', async () => {
    error.textContent = '';
    const text = input.value.trim();
    if (text.length < 2 || /^\d/.test(text)) return close();
    const data = await loadCongress().catch(() => null);
    if (!data || input.value.trim() !== text) return undefined; // Something newer was typed.
    const options = [];
    const query = parseQuery(text);
    if (query.kind === 'state') options.push({ q: placeName(query.state), title: placeName(query.state), note: 'Everyone from this state' });
    options.push(...searchNames(data.index, text).map((m) => ({
      q: m.name, title: m.name, note: `${m.chamber === 'house' ? 'House' : 'Senate'}, ${districtLabel(m.state)}`,
    })));
    if (!options.length) return close();
    list.replaceChildren(...options.slice(0, 6).map((o, i) => h('li', {
      id: `suggestion-${i}`, role: 'option', 'aria-selected': 'false',
      onmousedown: (event) => { event.preventDefault(); go(o.q); },
    }, h('span', {}, o.title), h('small', {}, o.note))));
    list.hidden = false;
    active = -1;
    input.setAttribute('aria-expanded', 'true');
    input.removeAttribute('aria-activedescendant');
    return undefined;
  });
  input.addEventListener('keydown', (event) => {
    if (event.isComposing || list.hidden) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); mark(active + 1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); mark(active < 0 ? -1 : active - 1); }
    else if (event.key === 'Escape') { event.preventDefault(); close(); }
    else if (event.key === 'Enter' && active >= 0) { event.preventDefault(); go(list.children[active].querySelector('span').textContent); }
  });
  input.addEventListener('blur', close);

  const form = h('form', {
    class: 'search-box', role: 'search', action: '/search',
    onsubmit: (event) => {
      event.preventDefault();
      const query = parseQuery(input.value);
      if (query.kind === 'empty') error.textContent = 'Enter a ZIP, name, state or district.';
      else if (query.kind === 'bad-zip') error.textContent = 'ZIP codes have 5 digits.';
      else return go(query.text);
      return input.focus();
    },
  }, h('label', { for: 'q' }, 'Find your representatives'),
  h('div', { class: 'search-row' }, input, h('button', { class: 'button primary', type: 'submit' }, 'Search'), list), error);
  if (autofocus) requestAnimationFrame(() => input.focus());
  return form;
}

/* ---------- Pages ---------- */

async function homePage() {
  const data = await loadCongress();
  const bills = [...data.bills].sort((a, b) => (b.support ?? 0) - (a.support ?? 0));
  return h('div', { class: 'page home' },
    h('section', { class: 'hero' },
      h('img', { class: 'hero-map', src: '/images/political_map.webp', alt: '', width: '625', height: '399', loading: 'lazy' }),
      h('h1', {}, 'Do your representatives align with you?'),
      h('p', {}, 'See how often each member of Congress voted for policies most Americans support.'),
      searchBox(),
      h('dl', { class: 'figures' },
        h('div', {}, h('dt', {}, 'Popular bills tracked'), h('dd', {}, String(data.stats.billsTracked))),
        h('div', {}, h('dt', {}, 'Average alignment in Congress'), h('dd', {}, pct(data.stats.averageAlignment))),
        h('div', {}, h('dt', {}, 'Members scored'), h('dd', {}, String(data.members.filter((m) => m.total).length))))),
    h('section', { class: 'vote-callout' },
      h('div', {}, h('h2', {}, 'Ready to have your say?'), h('p', {}, 'Register, check your status or find out how to cast your ballot, through official sites for your state.')),
      h('div', { class: 'callout-actions' },
        h('a', { class: 'button primary', href: '/vote?path=register' }, 'Register to vote'),
        h('a', { class: 'button quiet', href: '/vote?path=registered' }, 'I’m already registered'))),
    h('section', { class: 'bills' },
      h('h2', {}, 'The bills behind the scores'),
      checkedNote(data),
      h('p', { class: 'lede' }, 'Each has at least 65% public support in the poll linked beside it.'),
      h('ul', { class: 'bill-list' }, bills.map((bill) => h('li', {},
        h('div', {}, h('h3', {}, bill.description), h('p', {}, bill.year ? `${bill.name}, last vote ${bill.year}` : `${bill.name}, no recorded floor vote yet`)),
        h('div', { class: 'support' },
          h('strong', {}, bill.support === null ? '—' : `${bill.support}%`),
          h('div', { class: 'meter', 'aria-hidden': 'true' }, meterFill((bill.support ?? 0) / 100))),
        bill.source ? h('a', { href: bill.source, target: '_blank', rel: 'noopener', 'aria-label': `Source for ${bill.description}` }, 'Source') : h('span'))))));
}

function chamberPage(chamber) {
  const title = chamber === 'house' ? 'House' : 'Senate';
  return async ({ params, setParams }) => {
    const data = await loadCongress();
    const pick = (key, allowed, fallback) => (allowed.includes(params.get(key)) ? params.get(key) : fallback);
    const filters = {
      q: (params.get('q') || '').slice(0, MAX_QUERY),
      party: pick('party', Object.keys(PARTIES), 'all'),
      state: pick('state', Object.keys(STATES).filter(hasVotingMembers), 'all'),
      sort: pick('sort', ['name', 'align-desc', 'align-asc', 'state'], 'name'),
    };
    const total = data.members.filter((m) => m.chamber === chamber).length;
    const count = h('p', { class: 'count', role: 'status' });
    const results = h('div', { class: 'results' });
    const draw = () => {
      const list = filterMembers(data, { chamber, ...filters });
      count.textContent = list.length === total ? `${total} members` : `${list.length} of ${total} members`;
      results.replaceChildren(...(list.length ? memberGrid(list, data) : [h('p', { class: 'empty' }, 'No members match these filters.')]));
      setParams({
        q: filters.q.trim() || null, party: filters.party === 'all' ? null : filters.party,
        state: filters.state === 'all' ? null : filters.state, sort: filters.sort === 'name' ? null : filters.sort,
      });
    };
    let timer;
    const change = (key) => (event) => {
      filters[key] = event.target.value;
      clearTimeout(timer);
      if (key === 'q') timer = setTimeout(draw, 120);
      else draw();
    };
    const select = (key, label, options) => {
      const el = h('select', { onchange: change(key) }, options.map(([value, text]) => h('option', { value }, text)));
      el.value = filters[key];
      return h('label', {}, label, el);
    };
    const name = h('input', { type: 'search', placeholder: 'Any name', maxlength: String(MAX_QUERY), oninput: change('q') });
    name.value = filters.q;
    draw();
    return h('div', { class: 'page' },
      h('header', { class: 'page-head' }, h('h1', {}, title), h('p', {}, 'Share of tracked votes cast for broadly supported policies.')),
      h('form', { class: 'filters', onsubmit: (event) => event.preventDefault() },
        h('label', {}, 'Name', name),
        select('state', 'State', [['all', 'All states'], ...Object.entries(STATES).filter(([code]) => hasVotingMembers(code))]),
        select('party', 'Party', [['all', 'All parties'], ...Object.entries(PARTIES)]),
        select('sort', 'Sort by', [['name', 'Last name'], ['state', 'State'], ['align-desc', 'Highest alignment'], ['align-asc', 'Lowest alignment']])),
      count, results, checkedNote(data));
  };
}

function presidentCard(p) {
  const row = (label, value) => h('div', {}, h('dt', {}, label), h('dd', {}, pct(value)), h('div', { class: 'meter', 'aria-hidden': 'true' }, meterFill(value)));
  return h('article', { class: 'president' },
    h('div', { class: 'president-top' }, h('h2', {}, p.name), partyTag(p.party)),
    h('dl', { class: 'ratings' }, row('Overall approval', p.approval), row('Economy', p.issues?.economy), row('Inflation', p.issues?.inflation), row('Immigration', p.issues?.immigration)),
    h('p', { class: 'fine-print' }, 'Polling averages from ', external(p.sources?.[0] || 'https://www.realclearpolling.com', 'RealClearPolling'),
      p.updatedAt && !Number.isNaN(Date.parse(p.updatedAt)) ? `, updated ${new Date(p.updatedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}.` : '.'));
}

async function presidentPage() {
  const p = await getJSON('/api/president');
  return h('div', { class: 'page' },
    h('header', { class: 'page-head' }, h('h1', {}, 'President'), h('p', {}, 'Public approval overall and on the issues that defined the election.')),
    presidentCard(p),
    h('p', { class: 'notice' }, 'Executive orders aren’t scored yet, so the president has no alignment percentage.'));
}

const NOTES = {
  'split-zip': (n) => [`This ZIP covers ${n.count} House districts, so all of them are listed. `, external('https://www.house.gov/representatives/find-your-representative', 'Find yours by street address'), '.'],
  'crosses-states': (n) => ['Part of this ZIP is in another state. ', n.states.flatMap((s, i) => [i ? ', ' : '', h('a', { href: `/search?q=${encodeURIComponent(placeName(s))}` }, `See ${placeName(s)}`)]), '.'],
  'zip-approximate': (n) => [`We can’t match this ZIP to a district, which is common for PO boxes. Here is everyone from ${placeName(n.state)}. `, external('https://www.house.gov/representatives/find-your-representative', 'Find yours by street address'), '.'],
  'no-voting-members': (n) => [`${placeName(n.state)} has no voting members in Congress, so there are no votes to score.`],
  vacant: (n) => [`The seat for ${districtLabel(n.district)} has no member listed. It may be vacant.`],
  'unknown-district': (n) => [`We don’t have a member for ${districtLabel(n.district)}. Here is the full delegation.`],
};
const SEARCH_ERRORS = {
  empty: 'Enter a ZIP, name, state or district to search.',
  'bad-zip': 'ZIP codes have 5 digits. Check the number and try again.',
  'unknown-zip': 'We don’t recognize that ZIP. Check the number, or search by state.',
  'no-match': 'Nobody in Congress matches that search. Check the spelling, or try a state or ZIP.',
};

async function searchPage({ params }) {
  const q = (params.get('q') || '').slice(0, MAX_QUERY);
  const data = await loadCongress();
  const result = await search(data, q, loadShard);
  const president = result.query.kind === 'name' && matchesPresident(PRESIDENT, q)
    ? await getJSON('/api/president').catch(() => null) : null;
  const block = (title, list) => list.length > 0 && h('section', { class: 'results' }, h('h2', {}, title), memberGrid(list, data));
  const nothing = !president && result.error;
  return h('div', { class: 'page' },
    h('header', { class: 'page-head' }, h('h1', {}, q ? `Results for “${q}”` : 'Search'), searchBox({ value: q, autofocus: Boolean(nothing) })),
    nothing && h('p', { class: 'empty' }, SEARCH_ERRORS[result.error]),
    result.notes.map((note) => h('p', { class: 'notice' }, NOTES[note.type](note))),
    president && h('section', { class: 'results' }, h('h2', {}, 'President'), presidentCard(president)),
    block('Senate', result.senate), block('House', result.house),
    result.states.length === 1 && h('p', { class: 'after-results' }, h('a', { href: `/vote?state=${result.states[0]}` }, `Register or vote in ${placeName(result.states[0])}`)));
}

async function aboutPage() {
  const data = await loadCongress().catch(() => null);
  return h('div', { class: 'page prose' },
    h('h1', {}, 'About'),
    h('p', {}, 'Made by Henry Li (', h('a', { href: 'mailto:pigeonflare@gmail.com' }, 'pigeonflare@gmail.com'), ')'),
    h('h2', {}, 'Introduction'),
    h('p', {}, 'Universal background checks. Strengthened medicare. Legalizing weed. What do these policies have in common? All of them boast 65%+ support among the public. And all of them get shot down in Congress. Politicians point fingers at each other, but agreement on these issues should transcend partisanship. The solution is simple. Let’s shine a light on who’s really responsible for shutting down these common-sense policies, and vote them out.'),
    h('h2', {}, 'Methodology'),
    h('p', {}, 'I compiled a list of common-sense bills from the last 4 years that are widely favorable among Americans (>65%) yet failed to pass Congress. Then, I cross-referenced those with each Congress member’s voted-on bills, to produce a final percentage of critical votes where they ultimately aligned themselves with the people. Judging the president is trickier, since they can get their agenda done through Congress or by executive order. Therefore, in addition to a similarly-compiled percentage reflecting the common-sense popularity of executive orders, the president will be judged by a popular vote on how well they addressed the issues that got them elected.'),
    h('p', {}, 'A missed vote counts toward a member’s total. Members with no tracked votes are left out of the average.'),
    h('h2', {}, 'Data sources'),
    h('ul', {}, h('li', {}, 'Official House and Senate roll calls, found through each bill’s record on govinfo.gov. When a bill passed a chamber, the passage vote counts. Otherwise the last vote to advance it does.'), h('li', {}, 'Public polling for issue approvals (e.g., RealClearPolling)'),
      h('li', {}, 'The unitedstates/congress-legislators project for current members', data?.rosterUpdated ? `, last checked ${formatDate(localISODate(new Date(data.rosterUpdated)))}` : ''),
      h('li', {}, 'Vote.gov, USA.gov and the National Association of Secretaries of State for voting information')));
}

/* ---------- Router ---------- */

const ROUTES = {
  '/': ['Actual Approval | Track Congressional Alignment with Popular Policies', homePage],
  '/house': ['House | Actual Approval', chamberPage('house')],
  '/senate': ['Senate | Actual Approval', chamberPage('senate')],
  '/president': ['President | Actual Approval', presidentPage],
  '/search': ['Search | Actual Approval', searchPage],
  '/vote': ['Register and vote | Actual Approval', votePage],
  '/about': ['About | Actual Approval', aboutPage],
};
let turn = 0;

async function render({ moved = false } = {}) {
  const mine = ++turn;
  const url = new URL(window.location.href);
  const path = url.pathname.replace(/\/(index\.html)?$/, '') || '/';
  if (path === '/' && url.searchParams.get('q')) return navigate(`/search?q=${encodeURIComponent(url.searchParams.get('q'))}`, true);
  const [title, page] = ROUTES[path] || ['Page not found | Actual Approval', async () => h('div', { class: 'page prose' }, h('h1', {}, 'Page not found'), h('p', {}, h('a', { href: '/' }, 'Go to the home page')))];
  document.title = title;
  document.querySelectorAll('.site-nav a').forEach((a) => {
    if (a.getAttribute('href') === path) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  main.setAttribute('aria-busy', 'true');
  const slow = setTimeout(() => { if (mine === turn) main.replaceChildren(h('p', { class: 'loading', role: 'status' }, 'Loading…')); }, 250);
  const setParams = (values) => {
    if (mine !== turn) return;
    const next = new URL(window.location.href);
    for (const [key, value] of Object.entries(values)) {
      if (value === null || value === undefined) next.searchParams.delete(key);
      else next.searchParams.set(key, value);
    }
    if (next.href !== window.location.href) {
      try { window.history.replaceState(window.history.state, '', next); } catch { /* Safari limits how often this can run. */ }
    }
  };
  let view;
  try {
    view = await page({ params: url.searchParams, setParams, congress: loadCongress(), onState: drawElections });
  } catch (err) {
    console.error(err);
    view = h('div', { class: 'page prose' }, h('h1', {}, 'This page didn’t load'),
      h('p', {}, navigator.onLine === false ? 'You appear to be offline. Reconnect, then try again.' : 'Something went wrong while loading the data.'),
      h('button', { type: 'button', class: 'button primary', onclick: () => render() }, 'Try again'),
      path === '/vote' && h('p', {}, 'You can also go straight to ', external('https://vote.gov', 'vote.gov'), '.'));
  } finally {
    clearTimeout(slow);
  }
  if (mine !== turn) return undefined; // The reader has already moved on.
  main.replaceChildren(view);
  main.removeAttribute('aria-busy');
  if (moved) {
    window.scrollTo(0, 0);
    if (!main.contains(document.activeElement)) main.focus({ preventScroll: true });
  }
  return undefined;
}

function navigate(href, replace = false) {
  window.history[replace ? 'replaceState' : 'pushState'](null, '', href);
  return render({ moved: true });
}

document.addEventListener('click', (event) => {
  const link = event.target.closest?.('a[href]');
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (link.target || link.hasAttribute('download') || link.origin !== window.location.origin || link.getAttribute('href').startsWith('#')) return;
  event.preventDefault();
  navigate(link.href);
});
window.addEventListener('popstate', () => render());

/* ---------- Election countdowns ---------- */

const bar = document.getElementById('election-bar');
const barList = document.getElementById('election-list');
let elections = [];

function tick() {
  if (document.hidden || bar.hidden) return;
  const now = new Date();
  for (const { election, clock } of elections) {
    const t = timeUntil(election.date, now);
    if (t.days === 0 && !t.today && !t.hours && !t.minutes && !t.seconds) { drawElections(); return; }
    const two = (n) => String(n).padStart(2, '0');
    clock.textContent = t.today ? 'Today' : `${t.days}d ${two(t.hours)}h ${two(t.minutes)}m ${two(t.seconds)}s`;
  }
}

let curated = [];
function drawElections() {
  const state = savedState();
  // Nationwide dates always show. A single state's election shows to everyone until they pick a state.
  const list = upcomingElections(curated).filter((e) => !e.states?.length || !state || e.states.includes(state)).slice(0, 4);
  elections = list.map((election) => ({ election, clock: h('span', { class: 'clock', role: 'timer', 'aria-live': 'off' }) }));
  barList.replaceChildren(...elections.map(({ election, clock }) => h('li', {},
    h('span', { class: 'election-name' }, election.short || election.name, election.tentative && h('small', {}, ' (expected)')), clock,
    h('span', { class: 'election-date' }, `${election.tentative ? 'Expected ' : ''}${formatDate(election.date)}`))));
  bar.hidden = session.get('aa-elections-hidden') === '1';
  tick();
}
document.getElementById('election-close').addEventListener('click', () => { session.set('aa-elections-hidden', '1'); bar.hidden = true; });
drawElections(); // General elections need no data, so the bar works even if the request below fails.
getJSON('/data/vote.json').then((vote) => { curated = vote.elections; drawElections(); }).catch((err) => console.error(err));
setInterval(tick, 1000);
document.addEventListener('visibilitychange', tick);

/* ---------- Theme ---------- */

document.getElementById('theme-toggle').addEventListener('click', () => {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = dark ? 'light' : 'dark';
  local.set('aa-theme', root.dataset.theme);
});

render();
