import { describe, expect, it, vi } from 'vitest';
import { request } from '../api';
import { validParams, type MarketingBrief, type MarketingCopy } from '../canvas';
import { formatMarketingCopy, generateMarketingCopies, promptLimit, scenePrompt, scenes } from '../marketingCopy';
import en from '../i18n/en/canvasBrief';

vi.mock('../api', () => ({ request: vi.fn() }));
vi.mock('../i18n', () => ({ t: (source: string) => source }));

const brief: MarketingBrief = {
  product: '春季手镯', sellingPoints: '手工打磨', audience: '', tone: '', platform: 'generic', locale: 'zh-CN',
};
const copies: MarketingCopy[] = [1, 2, 3].map(n => ({
  title: `标题 ${n}`, body: '轻盈贴腕。\n手工打磨。', cta: '查看新品', tags: ['#手镯', '#春日'], imagePrompt: `窗边手镯 ${n}`,
}));
const api = vi.mocked(request);

describe('marketing copy', () => {
  it('posts just the six brief fields, including empty optional text, through the existing API', async () => {
    const input = { ...brief, platform: 'instagram', locale: 'en' } as const;
    const signal = new AbortController().signal;
    api.mockResolvedValueOnce(Response.json({ copies }));
    await expect(generateMarketingCopies(input, signal)).resolves.toEqual(copies);
    expect(api).toHaveBeenCalledWith('canvas/copy', { method: 'POST', body: JSON.stringify(input), signal }, true);
  });

  it('checks brief limits by code point without silently shortening a paste', async () => {
    api.mockClear();
    for (const change of [{ product: '   ' }, { product: '字'.repeat(121) }, { sellingPoints: '字'.repeat(801) },
      { tone: '字'.repeat(81) }, { audience: '字'.repeat(241) }]) {
      await expect(generateMarketingCopies({ ...brief, ...change })).rejects.toThrow();
    }
    expect(api).not.toHaveBeenCalled();
    const product = '𠮷'.repeat(120);
    api.mockResolvedValueOnce(Response.json({ copies }));
    await generateMarketingCopies({ ...brief, product });
    expect(JSON.parse(String(api.mock.calls[0][1]?.body)).product).toBe(product);
  });

  it('rejects malformed JSON, partial sets and invalid entries as a whole', async () => {
    const invalid = [{ body: '  ' }, { tags: [] }, { cta: null }, { imagePrompt: '字'.repeat(2001) }, { extra: true }];
    const batches = [
      undefined, copies.slice(1), [...copies, copies[0]],
      ...invalid.map(change => [copies[0], copies[1], { ...copies[2], ...change }]),
    ];
    for (const result of [new Response('{'), ...batches.map(copies => Response.json({ copies }))]) {
      api.mockResolvedValueOnce(result);
      await expect(generateMarketingCopies(brief)).rejects.toThrow('3 套完整文案');
    }
  });

  it('enforces short Xiaohongshu titles and single Instagram hashtags', async () => {
    const xhs = { ...brief, platform: 'xiaohongshu' } as const;
    api.mockResolvedValueOnce(Response.json({ copies: copies.map(copy => ({ ...copy, title: '𠮷'.repeat(20) })) }));
    await expect(generateMarketingCopies(xhs)).resolves.toHaveLength(3);
    api.mockResolvedValueOnce(Response.json({ copies: copies.map(copy => ({ ...copy, title: '字'.repeat(21) })) }));
    await expect(generateMarketingCopies(xhs)).rejects.toThrow();
    for (const tag of ['no-prefix', '#', '#two tags', '#two#tags']) {
      api.mockResolvedValueOnce(Response.json({ copies: copies.map(copy => ({ ...copy, tags: [tag] })) }));
      await expect(generateMarketingCopies({ ...brief, platform: 'instagram' })).rejects.toThrow();
    }
  });

  it('keeps rate-limit messages and copies only the publishable text, preserving paragraphs', async () => {
    api.mockRejectedValueOnce(new Error('营销文案请求过于频繁，请稍后再试。'));
    await expect(generateMarketingCopies(brief)).rejects.toThrow('请求过于频繁');
    expect(formatMarketingCopy(copies[1])).toBe('标题 2\n\n轻盈贴腕。\n手工打磨。\n\n查看新品\n\n#手镯 #春日');
  });
});

describe('product scenes', () => {
  it('offers five distinct, translatable prompts with supported image parameters', () => {
    expect(scenes.map(s => s.title)).toEqual(['白底棚拍', '绿色自然', '室内生活', '模特佩戴', '细节特写']);
    expect(new Set(scenes.map(s => s.prompt)).size).toBe(5);
    expect(scenes[0].params.aspectRatio).toBe('1:1');
    for (const scene of scenes) {
      expect(validParams(scene.params)).toBe(true);
      expect(en).toHaveProperty(scene.title);
      expect(en).toHaveProperty(scene.prompt);
      expect(scenePrompt('', scene)).toBe(scene.prompt);
      const prompt = scenePrompt(copies[0].imagePrompt, scene);
      expect(prompt).toBe(`${copies[0].imagePrompt}\n${scene.prompt}`);
      expect(scenePrompt(prompt, scene)).toBe(prompt);
    }
  });

  it('keeps both the original and the scene intact so callers can reject overlong prompts', () => {
    const base = '𠮷'.repeat(promptLimit);
    const result = scenePrompt(base, scenes[0]);
    expect(result).toBe(`${base}\n${scenes[0].prompt}`);
    expect([...result].length).toBeGreaterThan(4000);
  });
});
