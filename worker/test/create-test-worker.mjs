import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryTempRoot = fileURLToPath(new URL('../../tmp/', import.meta.url));

// Use the same runtime as the deployment CLI while preserving the single-Worker fixtures.
export function createTestWorker({resourcePersistencePath, ...options}) {
  const persistencePath = resourcePersistencePath ?? join(repositoryTempRoot, `miniflare-${randomUUID()}`);
  const config = convertV4MiniflareOptions({
    ...options,
    durableObjects: { ROTA_SERVICE: { className: 'RotaService', useSQLite: true } },
  });
  return new Miniflare({ ...config, resourcePersistencePath: persistencePath });
}
