import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import type { RouterReachability } from '../core/local-model.ts';

type RouterColour = 'success' | 'error' | 'dim';

const rowStyles: Record<RouterReachability, readonly [RouterColour, string]> = {
  reachable: ['success', '● router'],
  offline: ['error', '○ router offline'],
  unknown: ['dim', '? router'],
};

/** One right-aligned footer row with the reachability of the local model's router. */
export function renderRouterRow(status: RouterReachability, fg: (colour: RouterColour, text: string) => string,
  width: number, provider = 'llama.cpp'): string {
  if (!Number.isFinite(width) || width < 1) return '';
  const columns = Math.floor(width);
  const [colour, label] = rowStyles[status];
  const full = `${provider} ${label}`;
  const content = visibleWidth(full) <= columns ? full : truncateToWidth(label, columns, '…');
  return ' '.repeat(columns - visibleWidth(content)) + fg(colour, content);
}
