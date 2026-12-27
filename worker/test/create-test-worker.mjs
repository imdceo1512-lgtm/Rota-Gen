import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

// Use the same runtime as the deployment CLI while preserving the single-Worker fixtures.
export function createTestWorker({resourcePersistencePath, ...options}) {
  const config = convertV4MiniflareOptions({
    ...options,
    durableObjects: { ROTA_SERVICE: { className: 'RotaService', useSQLite: true } },
  });
  return new Miniflare({ ...config, resourcePersistencePath });
}
