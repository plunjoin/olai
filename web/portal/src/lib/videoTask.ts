import { t } from './i18n';
import { isTransientPollStatus } from './filmContinuity';

export type VideoTaskPollers = {
  request: (path: string, init?: RequestInit) => Promise<Response>;
  videoContent: (id: string, signal?: AbortSignal) => Promise<Blob>;
};

/**
 * Wait until a task-mode /videos/{id} job completes, then fetch its binary.
 * Callers must not hit /content immediately after generate/video returns 202.
 * 查询遇到 502/503/429 等临时错误时先重试，不要立刻当作失败去重新提交任务。
 */
export async function pollTaskVideo(
  task: { id?: string; error?: { message?: string } | string },
  pollers: VideoTaskPollers,
  signal?: AbortSignal,
  options?: { intervalMs?: number; maxAttempts?: number; transientRetries?: number },
): Promise<Blob> {
  if (typeof task.error === 'string' && task.error) throw new Error(task.error);
  if (task.error && typeof task.error === 'object' && task.error.message) throw new Error(task.error.message);
  if (!task.id) throw new Error(t('未返回视频任务 ID'));
  const intervalMs = options?.intervalMs ?? 1500;
  const maxAttempts = options?.maxAttempts ?? 120;
  const transientRetries = options?.transientRetries ?? 4;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await delay(intervalMs, signal);
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    let response: Response;
    try {
      response = await pollers.request(`videos/${encodeURIComponent(task.id)}`, { signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      // 网络抖动：同一任务 id 再查几次，不要重新提交生成。
      if (attempt < maxAttempts - 1) continue;
      throw error;
    }
    if (isTransientPollStatus(response.status)) {
      let left = transientRetries;
      while (left > 0 && isTransientPollStatus(response.status)) {
        left -= 1;
        await delay(Math.min(4000, intervalMs * (transientRetries - left + 1)), signal);
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        try {
          response = await pollers.request(`videos/${encodeURIComponent(task.id)}`, { signal });
        } catch (error) {
          if (signal?.aborted) throw error;
          if (left <= 0) throw error;
        }
      }
      if (isTransientPollStatus(response.status)) {
        // 仍是临时错误：计入本轮 attempt，继续用同一 task.id 查询，绝不重新提交。
        continue;
      }
    }
    if (!response.ok && response.status >= 500) {
      continue;
    }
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
