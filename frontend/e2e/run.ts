// 端到端冒烟测试的入口：起一个临时的后端实例（独立的数据目录，不碰正式数据），跑完即清理。
// 用法：npm run e2e --prefix backend
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../backend/src/app.js';
import { runSmoke } from './smoke.mjs';

const PORT = Number(process.env.E2E_PORT ?? 8100);
const ADMIN_PASSWORD = 'E2e@123456';

const dir = await mkdtemp(path.join(os.tmpdir(), 'oms-e2e-'));
const app = await buildApp({
  dbPath: path.join(dir, 'oms.sqlite'),
  filesDir: path.join(dir, 'files'),
  jwtSecret: 'e2e-secret',
  adminPassword: ADMIN_PASSWORD,
  logger: false,
});

let code = 1;
try {
  await app.listen({ port: PORT, host: '127.0.0.1' });
  code = await runSmoke({ base: `http://127.0.0.1:${PORT}`, adminPassword: ADMIN_PASSWORD });
} finally {
  await app.close();
  await rm(dir, { recursive: true, force: true });
}
process.exit(code);
