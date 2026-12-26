// Usage: node scripts/should_publish.js <new congress.json> <published congress.json>
// Prints "true" when members, votes or bills changed, or when a day has passed since the last publish.
import fs from 'node:fs';

const [fresh, published] = process.argv.slice(2).map((file) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { return null; }
});
if (!fresh) throw new Error('The new data is missing or invalid');
const content = (data) => JSON.stringify({ ...data, rosterUpdated: null });
const age = Date.parse(fresh.rosterUpdated) - Date.parse(published?.rosterUpdated);
console.log(!published || content(fresh) !== content(published) || !(age < 23 * 3600 * 1000));
