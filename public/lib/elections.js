// Election dates. General elections come from the statutory rule, so the countdown never runs out.

/** The Tuesday after the first Monday in November (2 U.S.C. 7), as YYYY-MM-DD. */
export function generalElectionDate(year) {
  const firstWeekday = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const day = 2 + ((8 - firstWeekday) % 7);
  return `${year}-11-${String(day).padStart(2, '0')}`;
}

export function localISODate(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function general(year) {
  const presidential = year % 4 === 0;
  return {
    id: `general-${year}`,
    name: presidential ? `${year} presidential election` : `${year} midterm elections`,
    short: presidential ? `${year} presidential election` : `${year} midterms`,
    date: generalElectionDate(year),
    states: [],
    general: true,
    detail: presidential
      ? 'President, every House seat and about a third of the Senate.'
      : 'Every House seat and about a third of the Senate.',
    source: 'https://www.usa.gov/when-to-vote',
  };
}

const validDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** Elections today or later. An election stays listed through its own day. */
export function upcomingElections(curated = [], now = new Date(), { generals = 1 } = {}) {
  const today = localISODate(now);
  const list = (Array.isArray(curated) ? curated : []).filter((e) => e && e.id && e.name && validDate(e.date));
  let year = now.getFullYear() + (now.getFullYear() % 2);
  for (let found = 0; found < generals; year += 2) {
    const next = general(year);
    if (next.date < today) continue;
    list.push(next);
    found += 1;
  }
  return list.filter((e) => e.date >= today).sort((a, b) => a.date.localeCompare(b.date));
}

export const appliesTo = (election, state) => !election.states?.length || election.states.includes(state);

/** Time left until local midnight on election day. */
export function timeUntil(date, now = new Date()) {
  const [y, m, d] = date.split('-').map(Number);
  const ms = new Date(y, m - 1, d) - now;
  if (ms <= 0) return { today: localISODate(now) === date, days: 0, hours: 0, minutes: 0, seconds: 0 };
  const s = Math.floor(ms / 1000);
  return { today: false, days: Math.floor(s / 86400), hours: Math.floor(s / 3600) % 24, minutes: Math.floor(s / 60) % 60, seconds: s % 60 };
}

export function formatDate(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function calendarFile(election) {
  const day = (s) => s.replaceAll('-', '');
  const next = new Date(Date.parse(`${election.date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const esc = (s) => String(s || '').replace(/([\\;,])/g, '\\$1').replace(/\r?\n/g, '\\n');
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Actual Approval//Elections//EN', 'BEGIN:VEVENT',
    `UID:${election.id}@actualapproval.com`, `DTSTAMP:${day(election.date)}T000000Z`,
    `DTSTART;VALUE=DATE:${day(election.date)}`, `DTEND;VALUE=DATE:${day(next)}`,
    `SUMMARY:${esc(election.name)}${election.tentative ? ' (expected date)' : ''}`,
    'DESCRIPTION:Check your registration and polling place: https://actualapproval.com/vote',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Check your voter registration', 'TRIGGER:-P35D', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
}
