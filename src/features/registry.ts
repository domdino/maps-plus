import type { Settings } from '@/shared/storage';
import { panoDateFeature } from './pano-date';
import { savedLassoFeature } from './saved-lasso';
import { closedScanFeature } from './closed-scan';
import { neighborhoodFeature } from './neighborhood';
import { bikePathsFeature } from './bike-paths';

export interface FeatureContext {
  settings: Settings;
}

/** A button the Maps Plus control box shows under an enabled feature. */
export interface FeatureAction {
  id: string;
  label(): string;
  /** null when the action can run right now; otherwise a short reason shown instead. */
  unavailable(): string | null;
  run(): void;
  /** For on/off chips: leave the box open after a click (other actions fold it away first). */
  keepsOpen?: boolean;
  /** Hide the button entirely (e.g. "Allow map data" once it's allowed). */
  hidden?(): boolean;
}

export interface Feature {
  id: string;
  name: string;
  description: string;
  defaultEnabled: boolean;
  /** Buttons for the control box (only shown while the feature is enabled). */
  actions?: FeatureAction[];
  /** Optional one-line live status for the control box, e.g. "278 saved places known". */
  status?(): string | null;
  mount(ctx: FeatureContext): void | Promise<void>;
  unmount(): void;
}

/** Every feature, in options-page order. Features must not import from each other. */
export const FEATURES: Feature[] = [
  savedLassoFeature,
  closedScanFeature,
  bikePathsFeature,
  neighborhoodFeature,
  panoDateFeature,
];

export function isEnabled(f: Pick<Feature, 'id' | 'defaultEnabled'>, s: Settings): boolean {
  return s.features[f.id] ?? f.defaultEnabled;
}
