import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// SQLite requires a local filesystem on Windows. A mapped workspace drive may
// not support the locking used by workerd. Each instance gets its own directory.
export function createTestWorker({ resourcePersistencePath, ...options }) {
  const ownedPath = resourcePersistencePath ? null : mkdtempSync(join(tmpdir(), 'rota-qa-'));
  const persistencePath = resourcePersistencePath ?? ownedPath;
  const config = convertV4MiniflareOptions({
    ...options,
    durableObjects: { ROTA_SERVICE: { className: 'RotaService', useSQLite: true } },
  });
  const worker = new Miniflare({ ...config, resourcePersistencePath: persistencePath });
  const dispose = worker.dispose.bind(worker);
  worker.dispose = async () => {
    try { await dispose(); }
    finally { if (ownedPath) rmSync(ownedPath, { recursive: true, force: true }); }
  };
  return worker;
}
