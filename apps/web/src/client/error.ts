import type { Problem } from '@plm/contracts';

/** Jeder Fehler eines Aufrufs, egal über welchen Adapter. `problem.message` ist für Menschen geschrieben. */
export class ClientError extends Error {
  readonly problem: Problem;
  constructor(problem: Problem) { super(problem.message.de); this.name = 'ClientError'; this.problem = problem; }
}
export const isProblem = (v: unknown): v is Problem => typeof v === 'object' && v !== null && 'code' in v && 'status' in v && 'message' in v;
export const offline = (requestId = ''): Problem => ({ code: 'unavailable', status: 503, requestId, message: { de: 'Der Server ist gerade nicht erreichbar. Bitte die Verbindung prüfen und erneut versuchen.', en: 'The server cannot be reached right now. Please check your connection and try again.' } });
