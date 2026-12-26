import { filterMembers, matchesPresident, MAX_QUERY, search, searchNames } from '../../public/lib/core.js';
import { endpoint, getCongress, getShard, json, publicMember } from './_data.js';
import { currentPresident } from './president.js';

const ERRORS = {
  'bad-zip': [400, 'ZIP must be 5 digits'],
  'unknown-zip': [404, 'ZIP not found'],
  'no-match': [404, 'No matches'],
};

export const onRequest = endpoint(async (context) => {
  const params = new URL(context.request.url).searchParams;
  const name = (params.get('name') || '').trim().slice(0, MAX_QUERY);
  const zip = (params.get('zip') || '').trim();
  if (zip && !/^\d{5}$/.test(zip)) return json({ error: ERRORS['bad-zip'][1] }, { status: 400 });

  const data = await getCongress(context);
  const president = await currentPresident(context).catch(() => null);
  let result;
  if (!name && !zip) {
    result = { house: filterMembers(data, { chamber: 'house' }), senate: filterMembers(data, { chamber: 'senate' }), notes: [] };
  } else {
    result = await search(data, zip || name, (prefix) => getShard(context, prefix));
  }

  if (zip && name && !result.error) {
    const named = new Set(searchNames(data.index, name));
    result.house = result.house.filter((m) => named.has(m));
    result.senate = result.senate.filter((m) => named.has(m));
  }
  const presidents = president && (!name || matchesPresident(president, name)) ? [{ ...president, chamber: 'president' }] : [];
  const empty = !result.house.length && !result.senate.length;
  if (zip && result.error) return json({ error: ERRORS[result.error][1] }, { status: ERRORS[result.error][0] });
  if (empty && !presidents.length && !result.notes.length) return json({ error: 'No matches' }, { status: 404 });
  return json({
    president: presidents,
    house: result.house.map((m) => publicMember(data, m)),
    senate: result.senate.map((m) => publicMember(data, m)),
    notes: result.notes,
  });
});
