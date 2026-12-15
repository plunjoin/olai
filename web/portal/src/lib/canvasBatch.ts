import { MAX_EDGES, MAX_NODES, mediaIdOK, validParams, type CanvasData, type CanvasGraph } from './canvas';
import { canvasJob, type CanvasJob } from './canvasExecutor';
import { scenes, scenePrompt, promptLimit } from './marketingCopy';
import { t } from './i18n';

export interface BatchJob extends CanvasJob { title: string }
export function batchJobs(graph: CanvasGraph, id: string, selected: number[] = []): BatchJob[] {
  const base = canvasJob(graph, id);
  if (!selected.length) return [{ ...base, title: t('生成结果') }];
  return [...new Set(selected)].map(index => {
    const scene = scenes[index];
    const prompt = scenePrompt(base.prompt, scene);
    if ([...prompt].length > promptLimit) throw new Error(t('提示词不能超过 4000 字，已保留原内容。请缩短后重试。'));
    return { ...base, title: t(scene.title), prompt, params: { ...base.params, aspectRatio: scene.params.aspectRatio } };
  });
}
export function retryJob(data: CanvasData): BatchJob {
  if (!data.prompt?.trim() || !mediaIdOK(data.referenceId) || !validParams(data.params)) throw new Error(t('缺少原始输入，请从生成任务重新生成。'));
  return { mediaId: data.referenceId, prompt: data.prompt, params: { ...data.params, count: 1 }, title: data.title || t('生成结果') };
}
interface Quota { remaining: number; points: number; prices: Record<string, number> }
export function batchEstimate(jobs: BatchJob[], graph: CanvasGraph, quota: Quota, loggedIn: boolean, replacing: boolean) {
  const count = jobs.reduce((sum, job) => sum + job.params.count, 0);
  if (!replacing && (graph.nodes.length + count > MAX_NODES || graph.edges.length + count > MAX_EDGES)) {
    throw new Error(t('没有足够的节点或连线空间，请清理画布后再生成。'));
  }
  if (!Number.isSafeInteger(quota.remaining) || quota.remaining < jobs.length) {
    throw new Error(t('本次需要 {n} 次图片额度，今日剩余 {left} 次。', { n: jobs.length, left: quota.remaining }));
  }
  const cost = loggedIn ? jobs.reduce((sum, job) => sum + job.params.count * quota.prices?.[job.params.size], 0) : 0;
  if (!Number.isSafeInteger(cost) || cost < 0 || !Number.isSafeInteger(quota.points)) throw new Error(t('无法确认积分，请稍后重试。'));
  if (loggedIn && cost > quota.points) throw new Error(t('需要 {cost} 积分，余额 {points}。', { cost, points: quota.points }));
  return { count, cost };
}

// Each scene is one request. Workers share the cursor; partial failures are
// represented in the result slots rather than rejecting the entire batch.
export async function runScenes(jobs: BatchJob[], signal: AbortSignal, run: (job: BatchJob, index: number) => Promise<void>) {
  let next = 0;
  async function worker() {
    while (next < jobs.length && !signal.aborted) {
      const index = next++;
      await run(jobs[index], index);
    }
  }
  await Promise.all([worker(), worker()]);
}
