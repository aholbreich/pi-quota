import type { Snapshot } from '../core/snapshot.ts';
import { readPiCredential } from './shared/credentials.ts';
import { getQuotaJson } from './shared/http.ts';
import { headerValue, record } from './shared/parse.ts';
import type { Provider } from './shared/types.ts';

const decimal = /^-?\d+(?:\.\d+)?$/;

async function read(token: string, signal: AbortSignal | undefined): Promise<Snapshot | undefined> {
  const payload = await getQuotaJson('https://api.deepseek.com/user/balance', token, signal);
  const balances = payload?.['balance_infos'];
  // Snapshot describes a single balance; never combine currencies or hide another balance.
  if (!Array.isArray(balances) || balances.length !== 1) return undefined;
  const { currency, total_balance: total } = record(balances[0]) ?? {};
  if (currency !== 'USD' && currency !== 'CNY') return undefined;
  if (typeof total !== 'string' || !decimal.test(total)) return undefined;
  const amount = Number(total);
  return Number.isFinite(amount) ? { at: Date.now(), balance: { amount, currency } } : undefined;
}

export const deepseek: Provider = {
  id: 'deepseek',
  name: 'DeepSeek account balance',
  footerName: 'DeepSeek',
  kind: 'account balance',
  windowLabels: [],
  refresh: { minutes: 5 },
  async findReader() {
    const stored = await readPiCredential('deepseek');
    const key = stored?.['key'];
    if (stored?.['type'] !== 'api_key' || typeof key !== 'string' || !key.trim()) return undefined;
    // A stored key may require resolution, but the quota reader never resolves it.
    const token = headerValue(key);
    if (!token || token.startsWith('!') || token.includes('$')) return null;
    return signal => read(token, signal);
  },
};
