import type { DbExecutor } from '../db/index.js';
import { notifications } from '../db/schema/index.js';

export interface NotifyInput {
  type: string;
  title: string;
  content?: string;
  linkUrl?: string;
}

/**
 * 写站内消息。可以在事务里调用。
 * 自动去重、跳过空值，并且不通知操作人自己。
 */
export function notify(
  tx: DbExecutor,
  userIds: (number | null | undefined)[],
  input: NotifyInput,
  excludeUserId?: number,
): void {
  const unique = [
    ...new Set(userIds.filter((id): id is number => typeof id === 'number' && id !== excludeUserId)),
  ];
  if (unique.length === 0) return;

  tx.insert(notifications)
    .values(
      unique.map((userId) => ({
        userId,
        type: input.type,
        title: input.title,
        content: input.content ?? null,
        linkUrl: input.linkUrl ?? null,
      })),
    )
    .run();
}
