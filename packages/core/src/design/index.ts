// AP7 Design-BOM und 3D-Aufbereitung. Neue Routen hier eintragen, der Verteiler findet sie von selbst.
import type { Handlers } from '../runtime.ts';
import { createDesign, editDesign, reserveDesign, setParts } from './edit.ts';
import { listDesigns, readDesign, readFeatures } from './read.ts';
import { readScene } from './scene.ts';

export const handlers: Handlers = {
  designCreate: createDesign,
  designList: listDesigns,
  designGet: (ctx, { id }) => readDesign(ctx, id),
  designEdit: editDesign,
  designParts: setParts,
  designReserve: reserveDesign,
  scene: (ctx, { id, rule }) => readScene(ctx, id, rule),
  features: (ctx, { id }) => readFeatures(ctx, id),
};
