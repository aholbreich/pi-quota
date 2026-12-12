import { visibleWidth } from '@earendil-works/pi-tui';
import { formatDuration } from '../core/format.ts';
import { budgetUsed, gatewayNames, keyText, type GatewayBudget, type GatewayView } from '../core/gateway.ts';

type Colour = 'success' | 'warning' | 'error' | 'dim';
type Foreground = (colour: Colour, text: string) => string;

const dots = { reachable: ['success', '●'], offline: ['error', '○'], unknown: ['dim', '?'] } as const;
const problemColours = { 'access refused': 'error', 'rate limited': 'warning', 'gateway error': 'warning' } as const;

function budgetColour(used: number): Colour {
  if (used >= 90) return 'error';
  return used >= 70 ? 'warning' : 'success';
}

function budgetPart(budget: GatewayBudget, now: number, fg: Foreground): string {
  const used = budgetUsed(budget);
  const percent = fg(budgetColour(used), Math.round(used) + '%');
  if (budget.resetAt === undefined || budget.resetAt <= now) return `budget ${percent}`;
  return `budget ${percent} ${fg('dim', '⟳ ' + formatDuration(budget.resetAt - now))}`;
}

function statusPart(view: GatewayView, fg: Foreground): string | undefined {
  if (view.reach === 'offline') return fg('error', 'offline');
  return view.problem && fg(problemColours[view.problem], view.problem);
}

function keyPart(view: GatewayView, now: number, fg: Foreground): string | undefined {
  const text = keyText(view.key, now);
  return text && fg(text === 'key expired' ? 'error' : 'dim', text);
}

/** Candidate texts from the fullest to the shortest; the first that fits is shown. */
function candidates(view: GatewayView, now: number, fg: Foreground): string[] {
  const [colour, symbol] = dots[view.reach];
  const dot = fg(colour, symbol);
  const type = view.kind ? gatewayNames[view.kind] : 'gateway';
  const status = statusPart(view, fg);
  const key = keyPart(view, now, fg);
  const details = [status, view.budget && budgetPart(view.budget, now, fg), key].filter(part => part !== undefined);
  const short = [status, key].filter(part => part !== undefined);
  const join = (head: string, parts: string[]) => parts.length ? `${head} ${parts.join('  ')}` : head;
  return [
    join(`${view.provider} ${type} ${dot}`, details),
    join(`${type} ${dot}`, details),
    join(dot, short),
    join(dot, status ? [status] : []),
    dot,
  ];
}

/** One right-aligned footer row for a company gateway: type, whether it answers, budget and key validity. */
export function renderGatewayRow(view: GatewayView, now: number, fg: Foreground, width: number): string {
  // An unrecognised provider that cannot be checked (e.g. plain HTTP elsewhere) has nothing to say.
  if (!Number.isFinite(width) || width < 1 || (!view.kind && view.reach === 'unknown')) return '';
  const columns = Math.floor(width);
  const text = candidates(view, now, fg).find(candidate => visibleWidth(candidate) <= columns) ?? '';
  return ' '.repeat(columns - visibleWidth(text)) + text;
}
