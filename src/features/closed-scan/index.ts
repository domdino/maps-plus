import type { Feature } from '../registry';
import { onDomChange, onUrlChange } from '@/shared/spa-watch';
import { isSavedListUrl } from './rows';
import { cancelScan, closePanel, isScanning, removePill, runScan, syncPill } from './ui';

let cleanups: Array<() => void> = [];

/**
 * Public trigger for other UI (e.g. a shared Maps Plus control box). Same as clicking the pill:
 * scans the open saved list and opens the results panel. Off a saved list it opens the panel
 * with an "open a saved list first" message. A second call while scanning is ignored.
 */
export function startClosedScan(): Promise<void> {
  return runScan();
}

/** True while a saved list is open, i.e. when startClosedScan() has something to scan. */
export function isClosedScanAvailable(): boolean {
  return isSavedListUrl(location.href);
}

/** Idempotent: one pill while a saved list is open; everything removed when it isn't. */
function sync(): void {
  if (isSavedListUrl(location.href)) {
    syncPill();
    return;
  }
  if (isScanning()) cancelScan();
  removePill();
  closePanel();
}

export const closedScanFeature: Feature = {
  id: 'closed-scan',
  name: 'Closed Places Finder',
  description:
    'Adds “Find closed places” to any open saved list (including Starred). It scrolls the list, shows every permanently or temporarily closed place, and jumps to each one so you can remove it with Google’s own Delete button. Places it finds are also badged in the lasso panel.',
  defaultEnabled: true,
  status: () =>
    isScanning()
      ? 'Scanning the open list…'
      : isClosedScanAvailable()
        ? 'Saved list open: ready to scan'
        : 'Open a saved list (e.g. Starred places) to scan it',
  actions: [
    {
      id: 'scan',
      label: () => 'Find closed places',
      unavailable: () =>
        !isClosedScanAvailable()
          ? 'Open a saved list first'
          : isScanning()
            ? 'Already scanning'
            : null,
      run: () => void startClosedScan(),
    },
  ],
  mount() {
    if (cleanups.length) return;
    cleanups = [onUrlChange(sync), onDomChange(sync)];
    sync();
  },
  unmount() {
    for (const c of cleanups) c();
    cleanups = [];
    cancelScan();
    removePill();
    closePanel();
  },
};
