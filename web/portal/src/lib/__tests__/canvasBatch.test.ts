import { describe, expect, it, vi } from 'vitest';
import { batchEstimate, batchJobs, retryJob, runScenes } from '../canvasBatch';
import { newNode } from '../canvas';
import { scenes } from '../marketingCopy';
vi.mock('../i18n', () => ({ t: (key: string) => key }));
const graph = () => {
  const nodes = (['product', 'prompt', 'generate'] as const).map(kind => newNode(kind, kind, { x: 0, y: 0 }));
  nodes[0].data.mediaId = 'local_11111111-1234-1234-1234-123456789abc';
  nodes[1].data.prompt = '保留商品形状';
  nodes[2].data.params!.count = 3;
  return { nodes, edges: ['product', 'prompt'].map(source => ({ id: `e-${source}`, source, target: 'generate', targetHandle: source })) };
};

describe('canvas batch planning', () => {
  it('reserves one request per distinct scene and estimates points per image', () => {
    const g = graph();
    const jobs = batchJobs(g, 'generate', [1, 2, 1]);
    expect(jobs).toHaveLength(2);
    expect(jobs[0].prompt).toContain(scenes[1].prompt);
    expect(jobs[0].params.aspectRatio).toBe(scenes[1].params.aspectRatio);
    const quota = { remaining: 2, points: 12, prices: { '1K': 2 } };
    expect(batchEstimate(jobs, g, quota, true, false)).toEqual({ count: 6, cost: 12 });
    expect(batchEstimate(jobs, g, quota, false, false).cost).toBe(0);
    expect(() => batchEstimate(jobs, g, { ...quota, remaining: 1 }, false, false)).toThrow();
    expect(() => batchEstimate(jobs, g, { ...quota, points: 11 }, true, false)).toThrow();
    expect(() => batchEstimate(jobs, { nodes: Array(195), edges: [] }, quota, true, false)).toThrow();
  });
  it('rejects overflow before running any scene', () => {
    const g = graph(); g.nodes[1].data.prompt = '长'.repeat(3999);
    expect(() => batchJobs(g, 'generate', [0, 1])).toThrow();
  });
  it('retries exactly one with the frozen reference and parameters', () => {
    const g = graph(); const [job] = batchJobs(g, 'generate');
    g.nodes[0].data.mediaId = undefined;
    const data = { referenceId: job.mediaId, prompt: job.prompt, params: job.params };
    expect(retryJob(data)).toEqual({ ...job, params: { ...job.params, count: 1 } });
    expect(job.params.count).toBe(3);
    expect(() => retryJob({ ...data, referenceId: undefined })).toThrow();
  });
  it('bounds concurrency at two and stops dequeuing after cancellation', async () => {
    const jobs = batchJobs(graph(), 'generate', [0, 1, 2, 3, 4]);
    let peak = 0, active = 0;
    const starts: number[] = [];
    const controller = new AbortController();
    await runScenes(jobs, controller.signal, async (_, index) => {
      starts.push(index); peak = Math.max(peak, ++active);
      if (index === 2) controller.abort();
      await Promise.resolve(); active--;
    });
    expect(peak).toBe(2);
    expect(starts).toEqual([0, 1, 2]);
  });
});
