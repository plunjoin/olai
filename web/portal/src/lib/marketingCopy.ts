import { request } from './api';
import { validCopies, type ImageParams, type MarketingBrief, type MarketingCopy } from './canvas';
import { t } from './i18n';

export const briefLimits = { product: 120, sellingPoints: 800, audience: 240, tone: 80 };
export const promptLimit = 4000;

export async function generateMarketingCopies(brief: MarketingBrief, signal?: AbortSignal): Promise<MarketingCopy[]> {
  const { platform } = brief;
  if (!brief.product.trim()) throw new Error(t('请填写产品或活动。'));
  for (const key of Object.keys(briefLimits) as (keyof typeof briefLimits)[]) {
    if ([...brief[key]].length > briefLimits[key]) throw new Error(t('简报超出字数限制，请缩短后再生成。'));
  }
  const response = await request('canvas/copy', { method: 'POST', body: JSON.stringify(brief), signal }, true);
  const result = await response.json().catch(cause => {
    if (cause instanceof SyntaxError) return null;
    throw cause;
  });
  const copies: unknown = result?.copies;
  if (!validCopies(copies)
    || (platform === 'xiaohongshu' && copies.some(copy => [...copy.title].length > 20))
    || (platform === 'instagram' && copies.some(copy => copy.tags.some(tag => !/^#[^#\s]+$/u.test(tag))))) {
    throw new Error(t('未收到 3 套完整文案，请重新生成。'));
  }
  return copies;
}

// Only the publishable text belongs on the clipboard, not the image instructions.
export function formatMarketingCopy(copy: MarketingCopy): string {
  return [copy.title, copy.body, copy.cta, copy.tags.join(' ')].join('\n\n');
}

export const scenes: { title: string; prompt: string; params: ImageParams }[] = [
  {
    title: '白底棚拍',
    prompt: t('白底棚拍：商品完整居中，纯白无缝背景，正面柔光配合轻微落影，保留真实色泽和轮廓。不要道具、额外文字或水印。'),
    params: { count: 1, aspectRatio: '1:1', size: '1K' },
  },
  {
    title: '绿色自然',
    prompt: t('绿色自然：商品置于浅色石面，绿叶在远景虚化，晨光从侧面穿过枝叶，画面留白。避免枝叶遮挡商品或绿色偏色。'),
    params: { count: 1, aspectRatio: '4:5', size: '1K' },
  },
  {
    title: '室内生活',
    prompt: t('室内生活：以浅木和亚麻为背景，窗边暖光斜照商品，平视取景，呈现日常使用氛围。避免杂乱陈设和过度曝光。'),
    params: { count: 1, aspectRatio: '4:5', size: '1K' },
  },
  {
    title: '模特佩戴',
    prompt: t('模特佩戴：成年模特按商品用途自然穿戴，侧前方柔光，中近景突出商品和身体的比例。避免遮挡商品、肢体变形或多余配饰。'),
    params: { count: 1, aspectRatio: '3:4', size: '1K' },
  },
  {
    title: '细节特写',
    prompt: t('细节特写：微距镜头对焦商品的材质纹理和边缘工艺，低角度侧光突出层次，背景虚化。避免过度锐化或添加不存在的细节。'),
    params: { count: 1, aspectRatio: '3:4', size: '1K' },
  },
];

// Preserve the full text so both the editor and batch caller can report overflow before writing.
export function scenePrompt(base: string, scene: typeof scenes[number]): string {
  if (!base.trim()) return scene.prompt;
  if (base === scene.prompt || base.endsWith(`\n${scene.prompt}`)) return base;
  return `${base}\n${scene.prompt}`;
}
