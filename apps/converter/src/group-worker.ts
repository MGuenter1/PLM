// Ein Rechenkern: bereitet eine Gruppe von Formen auf.
import { parentPort } from 'node:worker_threads';
import { prepareGroup, type GroupShape } from '@plm/convert';

parentPort!.on('message', (shapes: GroupShape[]) => {
  prepareGroup(shapes).then(prepared => parentPort!.postMessage({ prepared }), (error: unknown) => parentPort!.postMessage({ error: String(error) }));
});
