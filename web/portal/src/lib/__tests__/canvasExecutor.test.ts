import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newNode, type CanvasGraph } from '../canvas';
import { canvasJob, executeImages, type CanvasOutput } from '../canvasExecutor';
import { referenceImageBlob } from '../imageReference';
import { uploadMedia } from '../mediaStorage';

vi.mock('../i18n', () => ({ t: (key: string) => key }));
vi.mock('../imageReference', () => ({ referenceImageBlob: vi.fn(async (source: Blob) => source) }));

const productId = 'local_12345678-1234-1234-1234-123456789abc';
const outputId = 'abcdef12-1234-1234-1234-123456789abc';
const handle = `/api/media/${outputId}`;
const image = (text: string, type = 'image/png') => new Blob([text], { type });
const product = image('original');
const dataURL = `data:image/webp;base64,${btoa('webp')}`;
const failed = { error: expect.any(String) };
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', request.mockReset());
  vi.mocked(referenceImageBlob).mockClear();
});
afterEach(() => { vi.unstubAllGlobals(); });

function graph(): CanvasGraph {
  const product = newNode('photo', 'product', { x: 0, y: 0 });
  product.data.mediaId = productId;
  const prompt = newNode('text', 'prompt', { x: 0, y: 400 });
  prompt.data.prompt = '  柔光下的手镯  ';
  const task = newNode('task', 'generate', { x: 420, y: 0 });
  task.data.params = { count: 4, aspectRatio: '4:5', size: '2K' };
  return { nodes: [product, prompt, task], edges: [
    { id: 'e1', source: 'text', target: 'task', targetHandle: 'prompt' },
    { id: 'e2', source: 'photo', target: 'task', targetHandle: 'product' },
  ] };
}

function job(count: number) {
  const job = canvasJob(graph(), 'task');
  job.params.count = count;
  return job;
}

function texts(outputs: CanvasOutput[]) {
  return Promise.all(outputs.map(output => 'blob' in output ? output.blob.text() : null));
}

describe('canvasJob', () => {
  it('snapshots only the target inputs and parameters, independent of edge order and later edits', () => {
    const g = graph();
    g.nodes.push(newNode('other', 'generate', { x: 0, y: 0 }));
    g.edges.push({ ...g.edges[0], id: 'e3', target: 'other' });
    const snapshot = canvasJob(g, 'task');
    g.nodes[2].data.params!.count = 1;
    expect(snapshot).toEqual({ mediaId: productId, prompt: '柔光下的手镯', params: { count: 4, aspectRatio: '4:5', size: '2K' } });
  });

  it('rejects a wrong target, missing, extra, duplicate, dangling and miswired inputs', () => {
    const g = graph();
    const [text, photo] = g.edges;
    expect(() => canvasJob(g, 'photo')).toThrow();
    expect(() => canvasJob(g, 'unknown')).toThrow();
    for (const edges of [
      [text], [text, photo, photo], [photo, { ...photo, id: 'e3' }],
      [text, { ...photo, source: 'missing' }], [text, { ...photo, source: 'task', targetHandle: 'generate' }],
      [{ ...text, targetHandle: 'product' }, { ...photo, targetHandle: 'prompt' }],
    ]) expect(() => canvasJob({ ...g, edges }, 'task')).toThrow();
  });

  it('rejects missing or invalid media, prompt and image parameters before submission', () => {
    const g = graph();
    for (const mediaId of [undefined, '', handle, 'https://example.invalid/product.png']) {
      g.nodes[0].data.mediaId = mediaId;
      expect(() => canvasJob(g, 'task')).toThrow();
    }
    g.nodes[0].data.mediaId = outputId;
    for (const prompt of [undefined, ' \n ', '字'.repeat(4001)]) {
      g.nodes[1].data.prompt = prompt;
      expect(() => canvasJob(g, 'task')).toThrow();
    }
    g.nodes[1].data.prompt = '光影';
    const params = g.nodes[2].data.params;
    for (const bad of [{ count: 0 }, { count: 5 }, { count: 1.5 }, { aspectRatio: '16:9' }, { size: '8K' }]) {
      Object.assign(g.nodes[2].data, { params: { ...params, ...bad } });
      expect(() => canvasJob(g, 'task')).toThrow();
    }
    expect(request).not.toHaveBeenCalled();
  });
});

describe('executeImages', () => {
  it('sends one real API payload with a compressed reference, preserving missing slots and reusing stored media', async () => {
    const signal = new AbortController().signal;
    vi.mocked(referenceImageBlob).mockResolvedValueOnce(image('compressed', 'image/jpeg'));
    vi.stubGlobal('window', { location: { origin: 'https://shop.test' } });
    const read = vi.fn(async (id: string) => id === productId ? product : image('stored'));
    request.mockResolvedValueOnce(Response.json({ data: [
      { b64_json: btoa('first') }, null, { url: dataURL }, { url: `https://shop.test${handle}` }, { url: handle },
    ] }));
    const outputs = await executeImages(job(4), read, signal, 'native', 'alice');
    expect(new Headers(request.mock.calls[0][1]?.headers).get('X-Olai-User')).toBe('alice');
    expect(referenceImageBlob).toHaveBeenCalledWith(product);
    expect(read.mock.calls).toEqual([[productId], [outputId]]);
    expect(request).toHaveBeenCalledWith('/api/generate/image', expect.objectContaining({ method: 'POST', signal, credentials: 'same-origin' }));
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
      prompt: '柔光下的手镯', mode: 'native', n: 4, aspectRatio: '4:5', size: '1638x2048', imageSize: '2K',
      reasoningEffort: 'medium', referenceImages: [`data:image/jpeg;base64,${btoa('compressed')}`],
    });
    expect(await texts(outputs)).toEqual(['first', null, 'webp', 'stored']);
    expect(outputs[1]).toEqual(failed);
    expect(outputs[2]).toMatchObject({ blob: { type: 'image/webp' } });
    expect(outputs[3]).toMatchObject({ url: handle });
    if ('blob' in outputs[3]) expect(await uploadMedia(outputs[3].blob, 'asset', null)).toBe(handle);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    { output: [dataURL] },
    { choices: [{ message: { images: [{ image_url: { url: dataURL } }] } }] },
    { choices: [{ message: { content: `![image](${dataURL})` } }] },
    { steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/webp', data: btoa('webp') }] }] },
  ])('handles alternate JSON envelopes without fetching data URLs', async body => {
    request.mockResolvedValueOnce(Response.json(body));
    const outputs = await executeImages(job(2), async () => product, new AbortController().signal);
    expect(await texts(outputs)).toEqual(['webp', null]);
    expect(outputs[1]).toEqual(failed);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not follow remote or signed URLs, and isolates a failed same-origin read', async () => {
    const read = vi.fn(async (id: string) => {
      if (id === productId) return product;
      throw new Error('private storage details');
    });
    request.mockResolvedValueOnce(Response.json({ output: [`https://example.invalid${handle}`, `${handle}?sig=private`, handle, dataURL] }));
    const outputs = await executeImages(job(4), read, new AbortController().signal);
    expect(await texts(outputs)).toEqual([null, null, null, 'webp']);
    expect(read.mock.calls).toEqual([[productId], [outputId]]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(outputs)).not.toContain('private');
  });

  it('keeps valid siblings of malformed, non-image and failed rows in place', async () => {
    request.mockResolvedValueOnce(Response.json({ data: [
      { b64_json: '!!!' }, { b64_json: btoa('file'), mime_type: 'text/plain' },
      { error: { message: 'private' } }, { b64_json: btoa('last') },
    ] }));
    const outputs = await executeImages(job(4), async () => product, new AbortController().signal);
    expect(await texts(outputs)).toEqual([null, null, null, 'last']);
    expect(JSON.stringify(outputs)).not.toContain('private');
  });

  it.each(['image/jpeg', 'application/octet-stream'])('treats %s as one image without duplicating it to fill the batch', async type => {
    request.mockResolvedValueOnce(new Response('binary', { headers: { 'Content-Type': type, 'X-Olai-Media-Url': handle } }));
    const outputs = await executeImages(job(3), async () => product, new AbortController().signal);
    expect(await texts(outputs)).toEqual(['binary', null, null]);
    expect(outputs[0]).toMatchObject({ url: handle, blob: { type: type === 'image/jpeg' ? type : 'image/png' } });
    expect(outputs.slice(1)).toEqual([failed, failed]);
  });

  it('uses short local errors for request, service and unparseable response failures', async () => {
    const privateText = '内部诊断'.repeat(500);
    request.mockRejectedValueOnce(new Error(privateText))
      .mockResolvedValueOnce(Response.json({ error: { message: privateText } }, { status: 502 }))
      .mockResolvedValueOnce(Response.json({ status: 'failed', error: { message: privateText } }))
      .mockResolvedValueOnce(new Response(privateText, { headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(privateText, { headers: { 'Content-Type': 'text/html' } }))
      .mockResolvedValueOnce(new Response('', { headers: { 'Content-Type': 'image/png' } }));
    for (let i = 0; i < 6; i++) {
      const outputs = await executeImages(job(2), async () => product, new AbortController().signal);
      expect(outputs).toEqual([failed, failed]);
      expect(JSON.stringify(outputs)).not.toContain('内部诊断');
      expect(JSON.stringify(outputs).length).toBeLessThan(500);
    }
    expect(request).toHaveBeenCalledTimes(6);
  });

  it('does not submit invalid retries, unreadable references or cancelled jobs', async () => {
    const controller = new AbortController();
    const read = vi.fn(async () => product);
    await expect(executeImages(job(5), read, controller.signal)).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
    expect(await executeImages(job(2), async () => image(''), controller.signal)).toEqual([failed, failed]);
    const cancelled = executeImages(job(1), async () => { controller.abort(); return product; }, controller.signal);
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
    await expect(executeImages(job(1), read, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(read).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });
});
