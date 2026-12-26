// Helpers for the public API. The website itself reads /data/*.json directly from the CDN;
// these endpoints keep the same responses available to anyone else who uses them.
import { buildIndex, votingRecord } from '../../public/lib/core.js';

export function json(body, { status = 200, maxAge = 600 } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': status === 200 ? `public, max-age=${maxAge}, stale-while-revalidate=86400` : 'no-store',
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** Wrap a handler so bad methods and failures always return clean JSON, without internal details. */
export const endpoint = (handler) => async (context) => {
  if (!['GET', 'HEAD'].includes(context.request.method)) return json({ error: 'Method not allowed' }, { status: 405 });
  try {
    return await handler(context);
  } catch (err) {
    console.error(new URL(context.request.url).pathname, err);
    return json({ error: 'Temporarily unavailable. Please try again.' }, { status: 503 });
  }
};

// Parsed files live for the lifetime of the worker, which is replaced on each deploy.
const cache = new Map();

function asset({ env, request }, path) {
  if (!cache.has(path)) {
    const load = (async () => {
      const res = await env.ASSETS.fetch(new URL(path, request.url));
      // The site falls back to index.html for unknown paths, so check the type as well as the status.
      if (!res.ok || !/json/.test(res.headers.get('content-type') || '')) throw new Error(`Missing asset ${path}`);
      return res.json();
    })();
    cache.set(path, load);
    load.catch(() => cache.delete(path)); // Never remember a failure.
  }
  return cache.get(path);
}

const LIVE_URL = 'https://raw.githubusercontent.com/PigeonFlare/actual-approval/live-data/congress.json';
const LIVE_MS = 5 * 60 * 1000;
let live = null;
let checkedAt = 0;
let checking = null;

const count = (data, chamber) => data.members.filter((m) => m.chamber === chamber).length;
const usable = (data) => Array.isArray(data?.members) && Array.isArray(data.rollCalls) && data.bills?.length > 0
  && count(data, 'house') >= 400 && count(data, 'senate') >= 90;

async function checkLive() {
  try {
    const res = await fetch(LIVE_URL, { signal: AbortSignal.timeout(5000), cf: { cacheTtl: 300, cacheEverything: true } });
    if (!res.ok) return;
    const data = await res.json();
    if (usable(data)) live = data;
  } catch (err) {
    console.error('live data check failed', err);
  }
}

/** The newest of the hourly published data and the copy deployed with the site. */
export async function currentCongress(context) {
  const deployed = await asset(context, '/data/congress.json').catch((err) => { if (live) return live; throw err; });
  if (!checking && Date.now() - checkedAt > LIVE_MS) {
    checkedAt = Date.now();
    checking = checkLive().finally(() => { checking = null; });
    context.waitUntil?.(checking);
  }
  if (!live && checking) await checking; // Only a new worker waits. After that, refreshes happen in the background.
  return live && (live.rosterUpdated || '') >= (deployed.rosterUpdated || '') ? live : deployed;
}

let indexed;
export async function getCongress(context) {
  const data = await currentCongress(context);
  if (indexed?.source !== data) indexed = { source: data, value: { ...data, index: buildIndex(data.members) } };
  return indexed.value;
}

export const getShard = (context, prefix) => asset(context, `/data/zips/${prefix}.json`);

export function publicMember(data, m) {
  return {
    id: m.id, name: m.name, party: m.party, state: m.state, chamber: m.chamber, alignment: m.alignment,
    votes: { yes: m.yes, total: m.total },
    flaggedVotes: votingRecord(data, m).map(({ bill, roll, position }) => ({
      question: `${bill.name} - ${bill.description}`, date: roll.date, position,
    })),
  };
}
