// Local server. It runs the same functions and headers that Cloudflare Pages runs in production.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

const publicDir = path.join(import.meta.dirname, 'public');
const cacheFile = path.join(import.meta.dirname, '.cache', 'kv.json');

/** Parse the Cloudflare _headers file: a path pattern, then indented "Name: value" lines. */
function loadHeaderRules() {
  const rules = [];
  for (const line of fs.readFileSync(path.join(publicDir, '_headers'), 'utf-8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) rules.push({ prefix: line.trim().replace(/\*$/, ''), headers: [] });
    else rules.at(-1).headers.push(line.trim().split(/:\s(.*)/s).slice(0, 2));
  }
  return rules;
}

// Stand-ins for the Cloudflare bindings.
const store = (() => {
  try { return JSON.parse(fs.readFileSync(cacheFile, 'utf-8')); } catch { return {}; }
})();
const env = {
  ...process.env,
  DATA_KV: {
    get: async (key) => (store[key] ? JSON.parse(store[key]) : null),
    put: async (key, value) => {
      store[key] = value;
      await fs.promises.mkdir(path.dirname(cacheFile), { recursive: true });
      await fs.promises.writeFile(cacheFile, JSON.stringify(store));
    },
  },
  ASSETS: {
    fetch: async (url) => {
      try {
        return new Response(await fs.promises.readFile(path.join(publicDir, new URL(url).pathname)), { headers: { 'content-type': 'application/json' } });
      } catch {
        return new Response('Not found', { status: 404 });
      }
    },
  },
};

export const app = express();
app.disable('x-powered-by');

const rules = loadHeaderRules();
app.use((req, res, next) => {
  for (const { prefix, headers } of rules) {
    if (req.path.startsWith(prefix)) for (const [name, value] of headers) res.setHeader(name, value);
  }
  next();
});

for (const name of ['congress', 'stats', 'president', 'house', 'senate', 'bills', 'search']) {
  const { onRequest } = await import(`./functions/api/${name}.js`);
  app.all(`/api/${name}`, async (req, res) => {
    const request = new Request(new URL(req.originalUrl, 'http://localhost'), { method: req.method });
    const response = await onRequest({ request, env, waitUntil: (p) => p.catch(console.error) });
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
}

app.use(express.static(publicDir, { cacheControl: false }));
app.use((req, res) => {
  // Page URLs get the app. A missing file gets a real 404, not HTML with a 200.
  if (req.path.startsWith('/api/') || path.extname(req.path)) return res.status(404).json({ error: 'Not found' });
  return res.sendFile(path.join(publicDir, 'index.html'));
});

if (process.argv[1] === import.meta.filename) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`actualapproval.com running on http://localhost:${port}`));
}
