import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';

declare module 'fastify' {
  interface FastifyInstance {
    storage: FileStorage;
    /** 上传中的临时文件目录 */
    tempDir: string;
  }
}

/**
 * 文件存储的抽象。现在只有本地磁盘；以后换对象存储时，调用方不用改。
 * key 是相对路径，如 orders/SO-20261217-001/stage-1/r1/v1/{uuid}_原理图.pdf
 */
export interface FileStorage {
  /** 把临时文件移到正式位置 */
  commit(tempPath: string, key: string): Promise<void>;
  createReadStream(key: string): ReadStream;
  exists(key: string): Promise<boolean>;
  remove(key: string): Promise<void>;
  /** 删除一个目录及其全部内容。目录不存在时静默返回 */
  removeTree(key: string): Promise<void>;
}

export class LocalStorage implements FileStorage {
  private readonly root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  /** 存储键来自文件名等外部输入，必须防止越出存储根目录 */
  private resolve(key: string): string {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new Error('非法的存储键');
    return full;
  }

  async commit(tempPath: string, key: string): Promise<void> {
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true });
    await rename(tempPath, full);
  }

  createReadStream(key: string): ReadStream {
    return createReadStream(this.resolve(key));
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.resolve(key));
      return true;
    } catch {
      return false;
    }
  }

  async remove(key: string): Promise<void> {
    await rm(this.resolve(key), { force: true });
  }

  async removeTree(key: string): Promise<void> {
    await rm(this.resolve(key), { recursive: true, force: true });
  }
}
