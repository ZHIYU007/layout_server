import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const envFile = path.resolve(process.cwd(), '.env');
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

function env(key: string, fallback: string): string {
  const value = process.env[key];
  return value === undefined || value === '' ? fallback : value;
}

const dataDir = path.resolve(env('DATA_DIR', path.join(os.homedir(), 'pcb-oms-data')));

export const config = {
  nodeEnv: env('NODE_ENV', 'development'),
  host: env('HOST', '0.0.0.0'),
  port: Number(env('PORT', '8000')),
  logLevel: env('LOG_LEVEL', 'info'),
  dataDir,
  dbPath: path.resolve(env('DB_PATH', path.join(dataDir, 'db', 'oms.sqlite'))),
  filesDir: path.resolve(env('FILES_DIR', path.join(dataDir, 'files'))),
  backupDir: path.resolve(env('BACKUP_DIR', path.join(dataDir, 'backups'))),
  sessionHours: Number(env('SESSION_HOURS', '12')),
  cookieSecure: env('COOKIE_SECURE', 'false') === 'true',
  adminInitPassword: process.env.ADMIN_INIT_PASSWORD || undefined,
};

/**
 * JWT 密钥：优先取环境变量；否则在数据目录生成并持久化一份随机密钥。
 * 放在数据目录而不是代码仓库，换机器部署时不会用到别人的密钥。
 */
export function getJwtSecret(): string {
  const fromEnv = process.env.JWT_SECRET;
  if (fromEnv) return fromEnv;

  const secretFile = path.join(dataDir, '.jwt-secret');
  if (existsSync(secretFile)) {
    return readFileSync(secretFile, 'utf8').trim();
  }
  mkdirSync(dataDir, { recursive: true });
  const secret = randomBytes(32).toString('hex');
  writeFileSync(secretFile, secret, { mode: 0o600 });
  return secret;
}
