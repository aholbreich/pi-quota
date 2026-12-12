// Prints the footer rows shown in the brand images, rendered by the extension's own code.
import { renderQuotaRow } from '../../../src/surfaces/footer.ts';
import { renderGatewayRow } from '../../../src/surfaces/gateway-row.ts';
import { renderRouterRow } from '../../../src/surfaces/router-row.ts';
const now = Date.UTC(2026, 11, 12, 9);
const h = 3_600_000;
const codes: Record<string, number> = { success: 32, warning: 33, error: 31, dim: 90, accent: 36, muted: 37 };
const fg = (c: string, t: string) => `\x1b[${codes[c] ?? 39}m${t}\x1b[39m`;
const W = 72;
const rows = {
  codex: renderQuotaRow('openai-codex', { at: now, windows: [
    { label: '5h', used: 43, resetAt: now + 4 * h + 7 * 60_000 }, { label: 'W', used: 26, resetAt: now + 6 * 24 * h + 10 * h }] }, now, fg as any, W),
  claude: renderQuotaRow('claude-code', { at: now, windows: [
    { label: '5h', used: 82, resetAt: now + 1 * h + 12 * 60_000 }, { label: 'W', used: 61, resetAt: now + 3 * 24 * h }] }, now, fg as any, W),
  copilot: renderQuotaRow('github-copilot', { at: now, windows: [
    { label: 'M', used: 94, resetAt: now + 18 * 24 * h }] }, now, fg as any, W),
  gateway: renderGatewayRow({ provider: 'team-llm', kind: 'litellm', reach: 'reachable',
    budget: { spend: 31, limit: 50, currency: 'USD', resetAt: now + 9 * 24 * h }, key: { expiresAt: now + 12 * 24 * h, renewable: false } }, now, fg as any, W),
  router: renderRouterRow('reachable', fg as any, W, 'local-qwen4'),
};
const html = (t: string) => t.replace(/\x1b\[(\d+)m([^\x1b]*)\x1b\[39m/g, (_m, c, x) => `<span class="c${c}">${x}</span>`);
console.log(JSON.stringify(Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, html(v).trimStart()])), null, 1));
