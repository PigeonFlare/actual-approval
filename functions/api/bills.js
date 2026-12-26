import { endpoint, getCongress, json } from './_data.js';

export const onRequest = endpoint(async (context) => {
  const { bills } = await getCongress(context);
  return json(bills.map(({ support, ...bill }) => ({ ...bill, support_percent: support })));
});
