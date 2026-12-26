# actual-approval
Find out how much your representatives actually do what their constituents approve of.

## How it works

The site is static files plus a few Cloudflare Pages functions.

- `data/` holds the sources: roster, roll calls, popular bills, ZIP districts, elections and voting links.
- `npm run build` turns them into small files in `public/data/`. Commit the result. The CDN serves it directly.
- Search runs in the browser. A ZIP lookup downloads one small file for the first two digits, so the full ZIP is never sent anywhere.
- `functions/api/` keeps the public API working and fetches presidential approval. It needs the `DATA_KV` binding only to cache that approval data.
- `server.js` runs the same functions and headers locally.

## Commands

| Command | What it does |
| --- | --- |
| `npm start` | Run the site at http://localhost:3000 |
| `npm run build` | Rebuild `public/data/` after changing `data/` |
| `npm run refresh:roster` | Download the current members of Congress, then rebuild |
| `npm test` | Check search, dates, links, data and the API |

## Keeping it current

- **Roster:** run `npm run refresh:roster` after a new Congress is sworn in, a special election or a resignation.
- **Elections:** general elections are computed and never need editing. Add special elections and primaries to `data/elections.json`. Past ones disappear by themselves.
- **Voting links:** `data/voting_links.json` comes from the National Association of Secretaries of State. Registration always goes through vote.gov.
- **Districts:** `data/us_districts.csv` must be replaced when states redraw their maps.
