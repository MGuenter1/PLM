// AP7 Design-BOM und 3D-Aufbereitung. Neue Routen hier eintragen, der Verteiler findet sie von selbst.
import type { Handlers, JobHandlers } from '../runtime.ts';
import type { Converter } from './converted.ts';
import { createDesign, editDesign, reserveDesign, setParts } from './edit.ts';
import { confirmImport, IMPORT_JOB, importJob, readReport, startImport } from './import.ts';
import { listDesigns, readDesign, readFeatures } from './read.ts';
import { readScene } from './scene.ts';
import { THUMBNAIL_JOB, thumbnailJob } from './thumbnail.ts';

export const handlers: Handlers = {
  designCreate: createDesign,
  designList: listDesigns,
  designGet: (ctx, { id }) => readDesign(ctx, id),
  designEdit: editDesign,
  designParts: setParts,
  designReserve: reserveDesign,
  importStart: startImport,
  importReport: readReport,
  importConfirm: confirmImport,
  scene: (ctx, { id, rule }) => readScene(ctx, id, rule),
  features: (ctx, { id }) => readFeatures(ctx, id),
};

/** Aufträge rund um 3D-Dateien. Wer sie abholt, bringt den Umwandler mit: der Dienst mit OpenCASCADE oder der Ersatz im Browser. */
export const designJobs = (converter: Converter): JobHandlers => ({ [IMPORT_JOB]: importJob(converter), [THUMBNAIL_JOB]: thumbnailJob(converter) });
