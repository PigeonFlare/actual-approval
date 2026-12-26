// Builds elements with text nodes only, so data can never be interpreted as HTML.
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key in el && typeof value !== 'string') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export const external = (url, text, className) => h('a', { href: url, target: '_blank', rel: 'noopener', class: className }, text);

export const pct = (n) => (Number.isFinite(n) ? `${Math.round(n * 100)}%` : '—');

/** Storage that quietly does nothing when the browser blocks it. */
export function storage(name) {
  return {
    get(key) { try { return window[name].getItem(key); } catch { return null; } },
    set(key, value) { try { window[name].setItem(key, value); } catch { /* Blocked or full. */ } },
  };
}

const pending = new Map();

/** Fetch JSON once, with a timeout and two retries. Failures are not remembered. */
export function getJSON(url, { tries = 3, timeout = 12000 } = {}) {
  if (!pending.has(url)) {
    const load = attempt(url, tries, timeout);
    pending.set(url, load);
    load.catch(() => pending.delete(url));
  }
  return pending.get(url);
}

async function attempt(url, tries, timeout) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeout);
  try {
    const res = await fetch(url, { signal: abort.signal });
    // Unknown paths return index.html with a 200, so the type matters too.
    if (!res.ok || !/json/.test(res.headers.get('content-type') || '')) {
      throw Object.assign(new Error(`${url}: ${res.status}`), { final: res.status >= 400 && res.status < 500 });
    }
    return await res.json();
  } catch (err) {
    if (tries <= 1 || err.final) throw err;
    await new Promise((resolve) => setTimeout(resolve, (4 - tries) * 600 + Math.random() * 400));
    return attempt(url, tries - 1, timeout);
  } finally {
    clearTimeout(timer);
  }
}
