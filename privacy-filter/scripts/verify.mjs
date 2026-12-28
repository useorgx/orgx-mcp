// Checks the deployed filter with a made-up sentence and prints how long it took.
import { deriveToken } from './derive-token.mjs';

const URL_ = 'https://privacy-filter.useorgx.com/v1/find';
const body = JSON.stringify({ texts: ['Ask Pedro Alvarez-Cruz to call Priya Raman'] });
const call = (authorization) => fetch(URL_, { method: 'POST', headers: { authorization }, body, signal: AbortSignal.timeout(60_000) });

// A new domain and a first container start can take a few minutes.
const deadline = Date.now() + 8 * 60_000;
let last;
while (Date.now() < deadline) {
  const started = Date.now();
  try {
    const answer = await call(`Bearer ${deriveToken(process.env.ORGX_INTERNAL_SECRET)}`);
    last = answer.status;
    if (answer.ok) {
      const { spans } = await answer.json();
      const found = spans.map((span) => span.text).join(' ');
      if (!found.includes('Alvarez-Cruz') || !found.includes('Priya')) throw new Error('names were not found');
      console.log(`first answer in ${Date.now() - started} ms`);
      const again = Date.now();
      await (await call(`Bearer ${deriveToken(process.env.ORGX_INTERNAL_SECRET)}`)).text();
      console.log(`second answer in ${Date.now() - again} ms`);
      const stranger = await call('Bearer wrong');
      if (stranger.status !== 401) throw new Error(`a wrong token got ${stranger.status}`);
      process.exit(0);
    }
  } catch (error) {
    last = error.message;
    if (/names were not found|wrong token/.test(last)) break;
  }
  await new Promise((resolve) => setTimeout(resolve, 10_000));
}
console.error('privacy filter did not pass:', last);
process.exit(1);
