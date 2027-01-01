// AP13 Einlesen, Ausgeben, Webhooks
import type { Handlers } from '../runtime.ts';
import { exportStart } from './export.ts';
import { tableImport } from './import.ts';
import { webhookHandlers } from './webhooks.ts';

export const handlers: Handlers = { tableImport, exportStart, ...webhookHandlers };
