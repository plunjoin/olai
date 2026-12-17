import { t } from './i18n';

export type VideoTaskPollers = {
  request: (path: string, init?: RequestInit) => Promise<Response>;
  videoContent: (id: string, signal?: AbortSignal) => Promise<Blob>;
};

/**
 * Wait until a task-mode /videos/{id} job completes, then fetch its binary.
 * Callers must not hit /content immediately after generate/video returns 202.
 */
export async function pollTaskVideo(
  task: { id?: string; error?: { message?: string } | string },
  pollers: VideoTaskPollers,
  signal?: AbortSignal,
  options?: { intervalMs?: number; maxAttempts?: number },
): Promise<Blob> {
  if (typeof task.error === 'string' && task.error) throw new Error(task.error);
  if (task.error && typeof task.error === 'object' && task.error.message) throw new Error(task.error.message);
  if (!task.id) throw new Error(t('未返回视频任务 ID'));
  const intervalMs = options?.intervalMs ?? 1500;
  const maxAttempts = options?.maxAttempts ?? 120;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await delay(intervalMs, signal);
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const response = await pollers.request(`videos/${encodeURIComponent(task.id)}`, { signal });
    const next = await response.json() as { status?: string; error?: { message?: string } | string };
    if (next.status === 'completed') return pollers.videoContent(task.id, signal);
    if (next.status === 'failed' || next.status === 'cancelled') {
      const message = typeof next.error === 'string' ? next.error : next.error?.message;
      throw new Error(message || t('视频生成失败'));
    }
  }
  throw new Error(t('视频生成超时'));
}

function delay(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
