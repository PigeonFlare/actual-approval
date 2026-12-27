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

Install the locked dependencies with `npm ci`. See [Congressional scores](PIPELINE.md) for roll call selection, scoring and publication history.

| Command | What it does |
| --- | --- |
| `npm start` | Run the site at http://localhost:3000 |
| `npm run build` | Rebuild `public/data/` and version tags. Run after changing `data/` or anything in `public/` |
| `npm run refresh` | Download current members and votes, then rebuild |
| `npm test` | Check search, dates, links, data and the API |

## Keeping it current

- **Members and votes:** `.github/workflows/refresh.yml` checks official sources every hour and publishes to the `live-data` branch. The site picks that up within about 10 minutes, with no deploy. If it is unavailable, the site uses the copy in `public/data/`. The home, House and Senate pages show when data was last checked. GitHub can pause scheduled workflows in a public repository after 60 days without activity; if the date stops moving, re-enable the workflow in the Actions tab.
- **Approval ratings:** refreshed hourly by the site itself.
- **Tracked bills:** add a row to `data/popular_bills.csv` with its Congress number. Its votes are found automatically. Use `Only Roll Call` when a later vote was on a different version of the bill.
- **Elections:** general elections are computed and never need editing. Add special elections and primaries to `data/elections.json`. Past ones disappear by themselves.
- **Voting links:** `data/voting_links.json` comes from the National Association of Secretaries of State. Registration always goes through vote.gov.
- **Districts:** `data/us_districts.csv` must be replaced when states redraw their maps.
