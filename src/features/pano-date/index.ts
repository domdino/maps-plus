import type { Feature } from '../registry';
import { onDomChange, onUrlChange } from '@/shared/spa-watch';
import { parseStreetView } from '@/shared/maps-url';
import {
  isResolving,
  panoResolveLabel,
  panoStatus,
  resolveFromControlBox,
  startProgressListener,
  sync,
  teardown,
} from './ui';

let cleanups: Array<() => void> = [];

export const panoDateFeature: Feature = {
  id: 'pano-date',
  name: 'Pano Date Resolver',
  description:
    'Adds a “Resolve date” button next to Street View’s “Image capture” label that finds the capture time to within about 2 seconds. Works on the newest imagery at a spot.',
  defaultEnabled: true,
  status: () => panoStatus() ?? 'Open Street View to date an image',
  actions: [
    {
      id: 'resolve',
      label: panoResolveLabel,
      unavailable: () =>
        !parseStreetView(location.href)
          ? 'Open Street View first'
          : isResolving()
            ? 'Already resolving'
            : null,
      run: resolveFromControlBox,
    },
  ],
  mount() {
    if (cleanups.length) return;
    cleanups = [startProgressListener(), onUrlChange(sync), onDomChange(sync)];
    sync();
  },
  unmount() {
    for (const c of cleanups) c();
    cleanups = [];
    teardown();
  },
};
