// Farben der 3D-Ansicht, passend zur Oberfläche.
import type { Color } from './engine/targets.ts';
import type { Palette } from './scene/state.ts';

export interface Theme { background: Color; edge: readonly [number, number, number, number]; /** Deckkraft durchscheinender Teile von vorn und am Rand */ ghost: readonly [number, number]; through: readonly [number, number, number, number]; shade: number; palette: Palette }
const rgb = (hex: number): [number, number, number] => [hex >> 16, (hex >> 8) & 255, hex & 255], unit = (hex: number): [number, number, number] => rgb(hex).map(v => v / 255) as [number, number, number];
export const THEMES: Record<'light' | 'dark', Theme> = {
  light: { background: unit(0xebeae6), edge: [0.05, 0.07, 0.1, 0.42], ghost: [0.1, 0.4], through: [...unit(0x0a5cff), 0.22], shade: 0.62, palette: { select: rgb(0x0a5cff), neutral: rgb(0xc9ccd1), added: rgb(0x0b8f55), removed: rgb(0xd92d20), moved: rgb(0xe08a00) } },
  dark: { background: unit(0x1a1e25), edge: [0.02, 0.03, 0.05, 0.6], ghost: [0.06, 0.3], through: [...unit(0x5b93ff), 0.25], shade: 0.55, palette: { select: rgb(0x3d7dff), neutral: rgb(0x9aa0a8), added: rgb(0x2fbf7f), removed: rgb(0xff5a4d), moved: rgb(0xffb020) } },
};
