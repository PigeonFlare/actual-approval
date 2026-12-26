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

let indexed;
export async function getCongress(context) {
  const data = await asset(context, '/data/congress.json');
  if (indexed?.source !== data) indexed = { source: data, value: { ...data, index: buildIndex(data.members) } };
  return indexed.value;
}

export const getShard = (context, prefix) => asset(context, `/data/zips/${prefix}.json`);

export function publicMember(data, m) {
  return {
    id: m.id, name: m.name, party: m.party, state: m.state, chamber: m.chamber, alignment: m.alignment,
    votes: { yes: m.yes, total: m.total },
    flaggedVotes: votingRecord(data, m).map(({ bill, position }) => ({
      question: `${bill.name} - ${bill.description}`, date: bill.year, position,
    })),
  };
}
