import { endpoint, getCongress, json, publicMember } from './_data.js';

export const onRequest = endpoint(async (context) => {
  const data = await getCongress(context);
  return json(data.members.filter((m) => m.chamber === 'senate').map((m) => publicMember(data, m)));
});
