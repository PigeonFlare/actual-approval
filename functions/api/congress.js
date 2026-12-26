import { currentCongress, endpoint, json } from './_data.js';

// Everything the website shows about Congress, in the compact form it uses.
export const onRequest = endpoint(async (context) => json(await currentCongress(context), { maxAge: 300 }));
