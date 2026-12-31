// AP7 Design-BOM und 3D-Aufbereitung. Neue Routen hier eintragen, der Verteiler findet sie von selbst.
import type { Handlers } from '../runtime.ts';
import { readScene } from './scene.ts';

export const handlers: Handlers = {
  scene: (ctx, { id, rule }) => readScene(ctx, id, rule),
};
