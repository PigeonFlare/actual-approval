import { endpoint, getCongress, json } from './_data.js';

export const onRequest = endpoint(async (context) => json((await getCongress(context)).stats));
