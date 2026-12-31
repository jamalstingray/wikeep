import { bump, keep, t } from './lib.ts';

/** The colors someone can choose. The first word says which of the two basic ones each builds on, so drawings and diagrams fit too. */
export const LOOKS = (): [name: string, base: 'light' | 'dark', label: string][] => [
  ['light', 'light', t('Light')], ['white', 'light', t('White')], ['sand', 'light', t('Sand')], ['rose', 'light', t('Rose')], ['ocean', 'light', t('Ocean')], ['mint', 'light', t('Mint')],
  ['dark', 'dark', t('Dark')], ['black', 'dark', t('Black')], ['night', 'dark', t('Night blue')], ['dim', 'dark', t('Dim')], ['plum', 'dark', t('Plum')], ['forest', 'dark', t('Forest')],
];
const DARK = new Set(['dark', 'black', 'night', 'dim', 'plum', 'forest']);
export function applyTheme() {
  const look = keep.get<string>('theme', '');
  const root = document.documentElement.dataset;
  if (look) { root['theme'] = DARK.has(look) ? 'dark' : 'light'; root['look'] = look; } else { delete root['theme']; delete root['look']; }
  bump('theme');
}
