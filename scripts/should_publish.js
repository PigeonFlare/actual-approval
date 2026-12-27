import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { validateCongress } from './build_data.js';

export function shouldPublish(fresh, published) {
  validateCongress(fresh);
  validateCongress(published);
  const { rosterUpdated: now, ...current } = fresh;
  const { rosterUpdated: then, ...previous } = published;
  const age = Date.parse(now) - Date.parse(then);
  if (age < 0) throw new Error('Refusing to publish an older roster');
  return age >= 23 * 3600 * 1000 || !isDeepStrictEqual(current, previous);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = (path) => JSON.parse(fs.readFileSync(path, 'utf8'));
  console.log(shouldPublish(read(process.argv[2]), read(process.argv[3])));
}
