import type { QueryValue } from '../types';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, QueryValue>;
}

async function handleResponse<T>(response: Response, path: string): Promise<T> {
  const data: unknown = await response.json().catch(() => undefined);

  if (!response.ok) {
    const error = (data as { error?: { code?: string; message?: string; details?: unknown } } | undefined)
      ?.error;
    if (response.status === 401 && path !== '/auth/login' && path !== '/auth/me') {
      window.dispatchEvent(new Event('auth:unauthorized'));
    }
    throw new ApiError(
      response.status,
      error?.code ?? 'ERROR',
      error?.message ?? `请求失败（${response.status}）`,
      error?.details,
    );
  }

  return data as T;
}

/**
 * 统一的接口调用。
 * - 同源请求，登录 Cookie 自动携带
 * - 写操作带 X-Requested-With 请求头，后端据此防跨站请求伪造
 * - 登录失效时广播事件，由登录状态上下文跳转登录页
 */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const url = new URL(`/api${path}`, window.location.origin);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }

  const hasBody = options.body !== undefined;
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers: {
      'X-Requested-With': 'pcb-oms-web',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    body: hasBody ? JSON.stringify(options.body) : undefined,
  });

  return handleResponse<T>(response, path);
}

/** 上传文件。Content-Type 交给浏览器生成，文件名的编码由浏览器处理 */
export async function upload<T>(path: string, formData: FormData): Promise<T> {
  const response = await fetch(new URL(`/api${path}`, window.location.origin), {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-Requested-With': 'pcb-oms-web' },
    body: formData,
  });
  return handleResponse<T>(response, path);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败';
}
