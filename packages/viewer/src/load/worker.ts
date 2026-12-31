import { decodePack, transfers, type DecodeJob } from './decode.ts';

const scope = self as unknown as Worker;
self.onmessage = async (e: MessageEvent<DecodeJob>) => {
  try { const done = await decodePack(e.data); scope.postMessage({ done }, transfers(done)); }
  catch (error) { scope.postMessage({ id: e.data.id, error: error instanceof Error ? error.message : String(error) }); }
};
