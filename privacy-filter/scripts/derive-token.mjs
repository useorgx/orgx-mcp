// Prints the Worker's secret as JSON for `wrangler deploy --secrets-file`.
// The OrgX app derives the same token the same way.
import { createHmac } from 'node:crypto';

export function deriveToken(secret) {
  if (!secret || secret.length < 32) throw new Error('ORGX_INTERNAL_SECRET is missing or too short');
  return createHmac('sha256', secret).update('orgx-privacy-filter-v1').digest('hex');
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  console.log(JSON.stringify({ PRIVACY_FILTER_TOKEN: deriveToken(process.env.ORGX_INTERNAL_SECRET) }));
}
