import { endpoint, json } from './_data.js';

const CACHE_KEY = 'president_data';
const RETRY_MS = 5 * 60 * 1000;
const RACES = { approval: 8656, economy: 8666, inflation: 8661, immigration: 8659 };
const PAGES = {
  approval: 'https://www.realclearpolling.com/polls/approval/donald-trump/approval-rating',
  economy: 'https://www.realclearpolling.com/polls/approval/donald-trump/issues/economy',
  inflation: 'https://www.realclearpolling.com/polls/approval/donald-trump/issues/inflation',
  immigration: 'https://www.realclearpolling.com/polls/approval/donald-trump/issues/immigration',
};

const rating = (n) => (typeof n === 'number' && n >= 0 && n <= 1 ? n : null);

async function fetchRating(race) {
  try {
    const res = await fetch(`https://www.realclearpolitics.com/poll/race/${race}/polling_data.json`, {
      headers: { 'user-agent': 'actualapproval.com' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const { poll } = await res.json();
    const average = poll?.find((p) => p.type === 'rcp_average');
    return rating(Number.parseFloat(average?.candidate?.find((c) => c.name === 'Approve')?.value) / 100);
  } catch {
    return null;
  }
}

function shape(saved) {
  if (!saved) return null;
  return {
    name: 'Donald J. Trump',
    party: 'R',
    alignment: null, // Executive orders are not scored yet. Older cached copies held the approval rating here.
    approval: rating(saved.approval),
    issues: { economy: rating(saved.issues?.economy), inflation: rating(saved.issues?.inflation), immigration: rating(saved.issues?.immigration) },
    votes: { yes: 0, total: 0 },
    sources: Object.values(PAGES),
    updatedAt: saved.updatedAt || null,
  };
}

async function readSaved(KV) {
  try {
    return shape(await KV?.get(CACHE_KEY, { type: 'json', cacheTtl: 300 }));
  } catch (err) {
    console.error('president cache read failed', err);
    return null;
  }
}

async function refresh(KV, saved) {
  const [approval, economy, inflation, immigration] = await Promise.all(Object.values(RACES).map(fetchRating));
  if (approval === null) return null; // Keep the old numbers and their old date.
  const fresh = shape({
    approval,
    issues: {
      economy: economy ?? saved?.issues.economy,
      inflation: inflation ?? saved?.issues.inflation,
      immigration: immigration ?? saved?.issues.immigration,
    },
    updatedAt: new Date().toISOString(),
  });
  await KV?.put(CACHE_KEY, JSON.stringify(fresh)).catch((err) => console.error('president cache write failed', err));
  return fresh;
}

let memory = null;
let refreshing = null;
let retryAt = 0;

/** Serve what we have at once and refresh behind it. Only the very first request ever waits. */
export async function currentPresident({ env, waitUntil }) {
  const KV = env.DATA_KV;
  const ttl = (Number(env.PRESIDENT_CACHE_TTL_HOURS) || 1) * 3600 * 1000;
  const isFresh = (p) => p?.updatedAt && Date.now() - Date.parse(p.updatedAt) < ttl;
  if (!isFresh(memory)) memory = (await readSaved(KV)) || memory;
  if (!isFresh(memory) && !refreshing && Date.now() >= retryAt) {
    retryAt = Date.now() + RETRY_MS;
    refreshing = refresh(KV, memory)
      .then((fresh) => { memory = fresh || memory; })
      .finally(() => { refreshing = null; });
    waitUntil?.(refreshing);
  }
  if (!memory && refreshing) await refreshing;
  if (!memory) throw new Error('No approval data available');
  return memory;
}

export const onRequest = endpoint(async (context) => json(await currentPresident({
  env: context.env,
  waitUntil: context.waitUntil?.bind(context),
}), { maxAge: 300 }));
