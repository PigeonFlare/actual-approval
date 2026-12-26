// Gives every script and stylesheet a ?v= tag based on its content. Browsers and Cloudflare keep these files for
// hours, so without this a new page could load with the previous version's styles or code.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const REFERENCE = /(["'])((?:\/|\.\/|\.\.\/)[\w./-]+\.(?:js|css))(?:\?v=\w+)?\1/g;

/** Returns the expected text of index.html and every client script. */
export async function versionedFiles() {
  const lib = (await fs.readdir(path.join(publicDir, 'lib'))).filter((f) => f.endsWith('.js')).sort().map((f) => `lib/${f}`);
  const names = ['app.js', 'theme.js', 'styles.css', ...lib];
  const strip = (text) => text.replace(REFERENCE, '$1$2$1');
  const plain = {};
  for (const name of ['index.html', ...names]) plain[name] = strip(await fs.readFile(path.join(publicDir, name), 'utf-8'));
  // One shared tag, so a page always loads a matching set.
  const tag = crypto.createHash('sha256').update(names.map((n) => `${n}\n${plain[n]}`).join('\n')).digest('hex').slice(0, 10);
  return Object.fromEntries(Object.entries(plain).map(([name, text]) => [name, text.replace(REFERENCE, `$1$2?v=${tag}$1`)]));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [name, text] of Object.entries(await versionedFiles())) await fs.writeFile(path.join(publicDir, name), text);
}
