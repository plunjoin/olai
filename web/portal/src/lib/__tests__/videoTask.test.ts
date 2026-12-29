import { describe, expect, it, vi } from 'vitest';
import { pollTaskVideo } from '../videoTask';

vi.mock('../i18n', () => ({
  t: (key: string) => key,
}));

describe('pollTaskVideo', () => {
  it('waits for completed before fetching content', async () => {
    const statuses = ['queued', 'in_progress', 'completed'];
    const request = vi.fn(async () => {
      const status = statuses.shift() || 'completed';
      return new Response(JSON.stringify({ status }), { status: 200 });
    });
    const videoContent = vi.fn(async () => new Blob(['ok'], { type: 'video/mp4' }));
    const blob = await pollTaskVideo({ id: 'vid-1' }, { request, videoContent }, undefined, {
      intervalMs: 1,
      maxAttempts: 10,
    });
    expect(await blob.text()).toBe('ok');
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[0][0]).toBe('videos/vid-1');
    expect(videoContent).toHaveBeenCalledTimes(1);
    expect(videoContent).toHaveBeenCalledWith('vid-1', undefined);
  });

  it('does not fetch content when the job fails', async () => {
    const request = vi.fn(async () => new Response(JSON.stringify({
      status: 'failed',
      error: { message: 'upstream refused' },
    }), { status: 200 }));
    const videoContent = vi.fn();
    await expect(pollTaskVideo({ id: 'vid-2' }, { request, videoContent }, undefined, {
      intervalMs: 1,
      maxAttempts: 5,
    })).rejects.toThrow('upstream refused');
    expect(videoContent).not.toHaveBeenCalled();
  });

  it('rejects a missing task id without polling', async () => {
    const request = vi.fn();
    const videoContent = vi.fn();
    await expect(pollTaskVideo({}, { request, videoContent })).rejects.toThrow('未返回视频任务 ID');
    expect(request).not.toHaveBeenCalled();
  });

  it('retries the same task id after a transient 502 instead of giving up', async () => {
    const responses = [
      new Response('bad gateway', { status: 502 }),
      new Response(JSON.stringify({ status: 'completed' }), { status: 200 }),
    ];
    const request = vi.fn(async () => responses.shift() || new Response(JSON.stringify({ status: 'completed' }), { status: 200 }));
    const videoContent = vi.fn(async () => new Blob(['ok'], { type: 'video/mp4' }));
    const blob = await pollTaskVideo({ id: 'vid-502' }, { request, videoContent }, undefined, {
      intervalMs: 1,
      maxAttempts: 10,
      transientRetries: 2,
    });
    expect(await blob.text()).toBe('ok');
    expect(request.mock.calls.every(call => call[0] === 'videos/vid-502')).toBe(true);
    expect(request.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(videoContent).toHaveBeenCalledTimes(1);
  });
});
