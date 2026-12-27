# Congressional scores

The bill list in `data/popular_bills.csv` controls which policies count. Each row identifies a bill by title and Congress. The poll measures public support for the policy. Its percentage does not weight the vote.

## Choosing roll calls

For each chamber, use the most recent passage vote. If there is none, use the most recent qualifying cloture vote. Amendments and motions to recommit do not count. A bill without a qualifying vote stays on the site and contributes nothing to the score.

Use `Only Roll Call` to limit a policy to a particular version of a bill. For example, the paid leave entry for H.R. 5376 uses House roll 385 from the first session of the 117th Congress. A later version of the legislation should not replace that vote.

A member's score is the number of yes votes divided by all tracked roll calls that list the member. Present and Not Voting count in the denominator. The average gives each member with at least one recorded position the same weight.

## Reviewing changes

Run `npm ci`, then `npm run refresh` to update the roster and votes, or `npm run build` to use the checked-in sources. Run `npm test` before publishing. Review the bill list, roll call IDs, source links and change in average alignment together. A new Congress needs a new row for each reintroduced bill.

The hourly job starts with the last published roll calls. If one source is unavailable, it logs a warning and retains that bill’s previous votes. It stops on a complete outage, invalid data, a missing pinned vote or a disappearing vote for a tracked chamber. Removing a bill from the CSV is an explicit change to coverage. A later passage vote can replace a cloture vote.

The `live-data` branch holds the published pair of `congress.json` and `votes.json`. Each publication builds on its predecessor and records the source commit. Compare two snapshots with `git diff origin/live-data~1 origin/live-data -- votes.json` after fetching the branch. If the branch cannot be fetched, fix the fetch before retrying. The website can still use the snapshot packaged with the last deployment.
