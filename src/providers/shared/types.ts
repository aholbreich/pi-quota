import type { RefreshPolicy } from '../../core/refresh.ts';
import type { Snapshot } from '../../core/snapshot.ts';

/** Reads one quota snapshot with an already-found credential. Cancelled through `signal`. */
type QuotaReader = (signal?: AbortSignal) => Promise<Snapshot | undefined>;

/** Everything the extension knows about one provider. Add a provider by adding one module to the registry. */
export interface Provider {
  /** Pi's provider ID. */
  id: string;
  /** Shown in the quota status and the overview, e.g. "GitHub Copilot subscription". */
  name: string;
  /** Short name in the footer, e.g. "Copilot". */
  footerName: string;
  kind: 'subscription' | 'account balance';
  /** Window labels a snapshot may contain; anything else is discarded. Empty for an account balance. */
  windowLabels: readonly string[];
  /** How often its quota is read; see the README for the values and why. */
  refresh: RefreshPolicy;
  /** Separates snapshots in the shared cache when one provider can have several logins on a machine. */
  cacheScope?: () => string;
  /**
   * Look up the stored credential, without resolving, refreshing or writing it.
   * undefined: no recognized credential; null: registered, but not usable for a quota request.
   */
  findReader(): Promise<QuotaReader | null | undefined>;
}
