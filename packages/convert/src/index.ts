// 3D-Dateien aufbereiten, im Dienst und im Browser gleich. Nur STEP und IGES brauchen draußen OpenCASCADE und kommen über `fromExact` herein.
import { readGltf } from './read/gltf.ts';
import { readStl } from './read/stl.ts';
import { readThreeMf } from './read/threemf.ts';
import { fileErrors, type RawFile, type SourceFile, type Unit } from './types.ts';

export * from './types.ts';
export { asUtf8, readSimpleCad, type SimpleResult } from './read/simple-cad.ts';
export { fromExact, type ExactModel } from './exact.ts';
export { sha256, shapeHash } from './hash.ts';
export { NEUTRAL, picture, type Drawn } from './picture.ts';
export { finish, prepareGroup, type GroupShape, type Prepared, type PrepareGroup } from './prepare.ts';
export { settle, baseName, type Loose, type LooseMesh } from './settle.ts';
export { findTwins } from './twins.ts';
export { facet, measureMesh } from './mesh.ts';
export { scenePicture } from './scene-picture.ts';

export const titleOf = (name: string): string => name.replace(/\.[^.]+$/, '').trim() || name;
/** Liest Netzformate. STEP und IGES sind hier falsch. */
export async function readMesh({ name, format, bytes }: SourceFile, unit?: Unit): Promise<RawFile> {
  if (!bytes.byteLength) throw fileErrors.empty();
  const title = titleOf(name);
  switch (format) {
    case 'glb': case 'gltf': return readGltf(bytes, format, title, unit);
    case 'stl': return readStl(bytes, title, unit);
    case '3mf': return readThreeMf(bytes, title, unit);
    default: throw fileErrors.unreadable(format.toUpperCase());
  }
}
