import { h, external, getJSON, storage } from './dom.js?v=fbcc8ff55d';
import { STATES, TERRITORIES, placeName, parseQuery, lookupZip, shardFor } from './core.js?v=fbcc8ff55d';
import { appliesTo, calendarFile, formatDate, timeUntil, upcomingElections } from './elections.js?v=fbcc8ff55d';

const local = storage('localStorage');
export const isPlace = (code) => Boolean(code) && (code in STATES || code in TERRITORIES);
export const savedState = () => { const s = local.get('aa-state'); return isPlace(s) ? s : null; };

const NASS = {
  status: 'https://www.nass.org/can-I-vote/voter-registration-status',
  mail: 'https://www.nass.org/can-I-vote/absentee-early-voting',
  polls: 'https://www.nass.org/can-I-vote/find-your-polling-place',
};
const slug = (code) => (code === 'VI' ? 'us-virgin-islands' : placeName(code).toLowerCase().replace(/[^a-z]+/g, '-'));
const registerUrl = (code) => `https://vote.gov/register/${slug(code)}`;

function step(title, body, ...actions) {
  return h('li', { class: 'step' }, h('h3', {}, title), h('p', {}, body), actions.length ? h('div', { class: 'step-actions' }, actions) : null);
}

function saveToCalendar(election) {
  const url = URL.createObjectURL(new Blob([calendarFile(election)], { type: 'text/calendar' }));
  const link = h('a', { href: url, download: `${election.id}.ics` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function electionRows(elections, state, data) {
  return h('ul', { class: 'ballot-list' }, elections.filter((e) => appliesTo(e, state)).map((e) => {
    const year = Number(e.date.slice(0, 4));
    const seats = e.general && data ? data.members.filter((m) => m.chamber === 'senate' && m.state === state && m.upIn === year) : [];
    let detail = e.detail;
    if (e.general && state in TERRITORIES) detail = 'Your delegate to the U.S. House. Residents of the territories do not vote for president in the general election.';
    else if (e.general && state === 'DC') detail = `${year % 4 === 0 ? 'President and your' : 'Your'} delegate to the U.S. House.`;
    else if (e.general) {
      const ballot = [...(year % 4 === 0 ? ['president'] : []), 'your U.S. House seat', ...seats.map((m) => `the U.S. Senate seat now held by ${m.name}`)];
      detail = `On the ballot: ${new Intl.ListFormat('en', { type: 'conjunction' }).format(ballot)}.`;
    }
    const { days, today } = timeUntil(e.date);
    return h('li', {},
      h('div', {},
        h('strong', {}, e.name),
        h('span', { class: 'when' }, `${e.tentative ? 'Expected ' : ''}${formatDate(e.date)}, ${today ? 'today' : `${days} ${days === 1 ? 'day' : 'days'} away`}`),
        h('p', {}, detail)),
      h('button', { type: 'button', class: 'button quiet', onclick: () => saveToCalendar(e) }, 'Add to calendar'));
  }));
}

function registerSteps(state) {
  const name = placeName(state);
  if (state === 'ND') {
    return h('ol', { class: 'steps' },
      step('You don’t need to register', 'North Dakota is the only state without voter registration. Check which ID to bring before you vote.',
        external(registerUrl('ND'), 'North Dakota on vote.gov', 'button primary')));
  }
  return h('ol', { class: 'steps' },
    step('Check that you can register', 'You must be a U.S. citizen and meet your state’s age and residency rules.',
      external('https://www.usa.gov/who-can-vote', 'See who can vote', 'button quiet')),
    step(`Register in ${name}`, 'Vote.gov, the official government site, shows every way to register where you live: online where offered, by mail, or in person. Have your ID and address ready.',
      external(registerUrl(state), `Register in ${name}`, 'button primary')),
    step('Watch the deadline', 'Some places close registration as early as 30 days before an election. Register now and you won’t have to track it.',
      external('https://www.usa.gov/voter-registration-deadlines', 'Check deadlines', 'button quiet')),
    step('Confirm it went through', 'A few weeks after you apply, look yourself up. Then come back and choose “I’m registered”.'));
}

function votingSteps(state, vote, data) {
  const name = placeName(state);
  const links = vote.states[state] || {};
  const office = 'https://www.usa.gov/state-election-office';
  const fallback = (key) => links[key] || (state in TERRITORIES ? office : NASS[key]);
  return h('ol', { class: 'steps' },
    step('Check your registration', 'Make sure your name and address are current. Moving or missing past elections can make a registration inactive.',
      external(fallback('status'), `Check in ${name}`, 'button primary'),
      external(registerUrl(state), 'Update it', 'button quiet')),
    h('li', { class: 'step' },
      h('h3', {}, 'See which elections are yours'),
      h('p', {}, `These are the federal elections coming up for ${name}. Primaries and local elections have their own dates.`),
      electionRows(upcomingElections(vote.elections), state, data),
      h('div', { class: 'step-actions' }, external(office, 'Find state and local dates', 'button quiet'))),
    h('li', { class: 'step' },
      h('h3', {}, 'Choose how to vote'),
      h('div', { class: 'choices' },
        h('div', {},
          h('h4', {}, 'By mail'),
          h('p', {}, 'Request a ballot, fill it out at home, sign where it asks, then mail it or drop it off. A few states mail every voter a ballot.'),
          external(fallback('mail'), 'Mail ballot rules and request', 'button primary')),
        h('div', {},
          h('h4', {}, 'In person'),
          h('p', {}, 'Find your assigned polling place and its hours. Look up which ID to bring before you go.'),
          external(fallback('polls'), 'Find my polling place', 'button primary'),
          external('https://www.usa.gov/voter-id', 'ID rules', 'button quiet')))),
    step('Make sure it counted', 'If you vote by mail, ask your election office whether you can track your ballot. Many states show its status in the same place you check your registration.',
      external(office, `Contact ${name}’s election office`, 'button quiet')));
}

export async function votePage({ params, setParams, congress, onState }) {
  const vote = await getJSON('/data/vote.json');
  const data = await congress.catch(() => null); // The page still works without member data.
  let state = isPlace(params.get('state')?.toUpperCase()) ? params.get('state').toUpperCase() : savedState();
  let path = params.get('path') === 'registered' ? 'registered' : 'register';
  const steps = h('div', { class: 'vote-steps', 'aria-live': 'polite' });
  const error = h('p', { class: 'field-error', role: 'alert' });

  const select = h('select', { id: 'vote-state' }, h('option', { value: '' }, 'Choose your state'),
    h('optgroup', { label: 'States and D.C.' }, Object.entries(STATES).map(([code, name]) => h('option', { value: code }, name))),
    h('optgroup', { label: 'Territories' }, Object.entries(TERRITORIES).map(([code, name]) => h('option', { value: code }, name))));
  const zip = h('input', { id: 'vote-zip', type: 'text', inputmode: 'numeric', autocomplete: 'postal-code', maxlength: '10', placeholder: '55401' });

  function draw() {
    select.value = state || '';
    setParams({ state, path: state ? path : null });
    if (!state) {
      steps.replaceChildren(h('p', { class: 'empty' }, 'Choose your state to see your steps and official links.'));
      return;
    }
    steps.replaceChildren(
      path === 'register' ? registerSteps(state) : votingSteps(state, vote, data),
      h('p', { class: 'fine-print' }, 'State websites change. If a link doesn’t work, start from ', external('https://www.nass.org/can-I-vote', 'Can I Vote'),
        ', run by the nation’s secretaries of state.'));
  }
  function choose(next) {
    state = next || null;
    error.textContent = '';
    if (state) local.set('aa-state', state);
    onState?.();
    draw();
  }
  select.addEventListener('change', () => choose(select.value));

  const zipForm = h('form', {
    class: 'zip-form',
    onsubmit: async (event) => {
      event.preventDefault();
      const query = parseQuery(zip.value);
      if (query.kind !== 'zip') { error.textContent = 'Enter a 5-digit ZIP code.'; return; }
      try {
        const found = lookupZip([], await getJSON(`/data/zips/${shardFor(query.zip)}.json`), query.zip);
        if (found) choose(found.states[0]);
        else error.textContent = 'We don’t recognize that ZIP. Choose your state from the list.';
      } catch {
        error.textContent = 'ZIP lookup isn’t available right now. Choose your state from the list.';
      }
    },
  }, h('label', { for: 'vote-zip' }, 'or use your ZIP'), zip, h('button', { class: 'button quiet', type: 'submit' }, 'Find state'));

  const option = (value, title, text) => h('label', { class: 'path-option' },
    h('input', { type: 'radio', name: 'path', value, checked: path === value, onchange: () => { path = value; draw(); } }),
    h('span', {}, h('strong', {}, title), h('small', {}, text)));

  draw();
  return h('div', { class: 'page vote-page' },
    h('header', { class: 'page-head' }, h('h1', {}, 'Register and vote'),
      h('p', {}, 'Two minutes here gets you to the right official page for where you live. We never ask for or store your registration details.')),
    h('section', { class: 'vote-setup' },
      h('div', { class: 'place-picker' }, h('label', { for: 'vote-state' }, 'Where do you vote?'), select, zipForm, error),
      h('fieldset', { class: 'paths' }, h('legend', {}, 'What do you need?'),
        option('register', 'I need to register', 'First time, moved, or changed your name'),
        option('registered', 'I’m registered', 'Check your status and cast a ballot'))),
    steps,
    h('section', { class: 'vote-notes' },
      h('div', {}, h('h2', {}, 'Can I vote online?'),
        h('p', {}, 'No. In federal elections you vote by mail or in person. You can do the steps before that online: register where your state allows it, check your status and look up your ballot options. ',
          external('https://www.usa.gov/can-i-vote-online', 'USA.gov explains'), '. Be wary of any site that says it can take your vote.')),
      h('div', {}, h('h2', {}, 'Military or living abroad?'),
        h('p', {}, 'The Federal Voting Assistance Program handles registration and absentee ballots for service members, their families and citizens overseas. Some states let these voters return a ballot electronically. ',
          external('https://www.fvap.gov', 'Go to FVAP'))),
      h('div', {}, h('h2', {}, 'Voting with a disability?'),
        h('p', {}, 'You have the right to an accessible polling place and to help casting your ballot. Some states offer accessible ballots you can mark at home. ',
          external('https://www.usa.gov/state-election-office', 'Ask your election office')))));
}
