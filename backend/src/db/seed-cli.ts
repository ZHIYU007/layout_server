import { config } from '../config.js';
import { createDatabase } from './index.js';
import { seed } from './seed.js';

const { db, sqlite } = createDatabase(config.dbPath);
const result = await seed(db, { adminPassword: config.adminInitPassword });
sqlite.close();

console.log(
  result.adminPassword
    ? `已创建管理员账号 admin，初始密码：${result.adminPassword}`
    : '种子数据已是最新',
);
