import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Snapshot } from '../snapshot.ts';
import { readPiCredential } from './shared/credentials.ts';
import { getQuotaJson } from './shared/http.ts';
import { headerValue, record } from './shared/parse.ts';
import type { Provider } from './shared/types.ts';

async function read(token: string, ctx: ExtensionContext): Promise<Snapshot | undefined> {
  const payload = await getQuotaJson('https://api.deepseek.com/user/balance', token, ctx);
  const balances = payload?.balance_infos;
  // Snapshot describes a single balance; never combine currencies or hide another balance.
  if (!Array.isArray(balances) || balances.length !== 1) return;
  const { currency, total_balance: total } = record(balances[0]) ?? {};
  if (currency !== 'USD' && currency !== 'CNY') return;
  if (typeof total !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(total)) return;
  const amount = Number(total);
  if (Number.isFinite(amount)) return { at: Date.now(), balance: { amount, currency } };
}

export const deepseek: Provider = {
  id: 'deepseek',
  name: 'DeepSeek account balance',
  footerName: 'DeepSeek',
  kind: 'account balance',
  windowLabels: [],
  async findReader() {
    const stored = await readPiCredential('deepseek');
    if (stored?.type !== 'api_key' || typeof stored.key !== 'string' || !stored.key.trim()) return;
    // A stored key may require resolution, but the quota reader never resolves it.
    const token = headerValue(stored.key);
    if (!token || token.startsWith('!') || token.includes('$')) return null;
    return ctx => read(token, ctx);
  },
};
