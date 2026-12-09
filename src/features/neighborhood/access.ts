/**
 * Hosts the Neighborhood Scorecard needs. They are OPTIONAL host permissions: Chrome only asks
 * for them when the user turns the scorecard on, and nothing here is contacted before that.
 * (maps.mail.ru, one of PNW Scout's Overpass mirrors, is deliberately left out.)
 */
import { CATCHMENT_ORIGINS } from './catchment';

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

export const NEIGHBORHOOD_ORIGINS = [
  'https://overpass-api.de/*',
  'https://overpass.private.coffee/*',
  'https://overpass.kumi.systems/*',
  ...CATCHMENT_ORIGINS,
];
