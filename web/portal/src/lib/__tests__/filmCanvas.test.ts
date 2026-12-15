import { describe, expect, it } from 'vitest';
import {
  FILM_LIMITS, composeFilmPrompt, connectFilm, createFilmProject, exportFilmGraph,
  filmRefs, importFilmGraph, planFilmGeneration, removeFilmNode, settleFilmProject,
  type FilmNode,
} from '../filmCanvas';

function node(id: string, kind: FilmNode['kind'], extra: Partial<FilmNode> = {}): FilmNode {
  return {
    id, kind, title: id, x: 0, y: 0, width: 200, height: 160,
    prompt: '', content: '', params: {}, ...extra,
  };
}

describe('film canvas import', () => {
  it('keeps the first copy when an id is repeated', () => {
    const graph = importFilmGraph({
      __canvas: 'da-ai-canvas', version: 1,
      nodes: [
        { id: 'same', kind: 'text', title: 'first', x: 0, y: 0, width: 200, height: 120, meta: { content: 'one' } },
        { id: 'same', kind: 'image', title: 'second', x: 10, y: 10, width: 200, height: 120 },
      ],
      edges: [{ id: 'e1', from: 'same', to: 'same' }],
    });
    expect(graph.nodes).toHaveLength(1);
    expect(graph.nodes[0].title).toBe('first');
    expect(graph.edges).toHaveLength(0);
  });

  it('drops signed, data and blob urls and keeps a handle', () => {
    const handle = '/api/media/12345678-1234-1234-1234-123456789abc';
    const graph = importFilmGraph({
      nodes: [
        { id: 'a', kind: 'image', mediaUrl: 'https://cdn.example/a.png?sig=1' },
        { id: 'b', kind: 'image', mediaUrl: 'data:image/png;base64,aaaa' },
        { id: 'c', kind: 'video', mediaUrl: 'blob:http://localhost/1' },
        { id: 'd', kind: 'image', mediaUrl: handle },
      ],
      edges: [],
    });
    expect(graph.nodes.find(item => item.id === 'a')?.mediaUrl).toBeUndefined();
    expect(graph.nodes.find(item => item.id === 'b')?.mediaUrl).toBeUndefined();
    expect(graph.nodes.find(item => item.id === 'c')?.mediaUrl).toBeUndefined();
    expect(graph.nodes.find(item => item.id === 'd')?.mediaUrl).toBe(handle);
  });

  it('round-trips through the export shape', () => {
    const source = { nodes: [node('n1', 'text', { prompt: 'hello', content: 'body' })], edges: [] };
    expect(importFilmGraph(exportFilmGraph(source)).nodes[0]).toMatchObject({ id: 'n1', prompt: 'hello', content: 'body' });
  });

  it('rejects graphs past the caps', () => {
    expect(() => importFilmGraph({ nodes: Array.from({ length: 81 }, (_, index) => ({ id: `n${index}`, kind: 'text' })), edges: [] })).toThrow(/80/);
    const nodes = [{ id: 'a', kind: 'text' }, { id: 'b', kind: 'text' }];
    const edges = Array.from({ length: 201 }, (_, index) => ({ id: `e${index}`, from: 'a', to: 'b' }));
    expect(() => importFilmGraph({ nodes, edges })).toThrow(/200/);
    expect(() => importFilmGraph({ nodes: [{ id: 'a', kind: 'text', content: 'x'.repeat(8001) }], edges: [] })).toThrow(/8000/);
  });
});

describe('film canvas references', () => {
  const nodes = [node('text', 'text', { content: 'timeline' }), node('picture', 'image'), node('clip', 'video'), node('out', 'video', { prompt: 'dance' })];

  it('numbers tokens by incoming edge order', () => {
    const edges = [
      { id: 'e1', from: 'clip', to: 'out' },
      { id: 'e2', from: 'picture', to: 'out' },
      { id: 'e3', from: 'text', to: 'out' },
    ];
    expect(filmRefs(nodes, edges, 'out').map(ref => ref.token)).toEqual(['@视频1', '@图片1', '@文本1']);
    expect(composeFilmPrompt(nodes[3], filmRefs(nodes, edges, 'out'))).toContain('@文本1\ntimeline');
  });
});

describe('film generation plan', () => {
  it('refuses a 13 second video, a video reference and a second image', () => {
    const video = node('out', 'video', { prompt: 'dance', params: { duration: 13, ratio: '9:16', resolution: '720p' } });
    const nodes = [video, node('a', 'image', { mediaUrl: '/api/media/1' }), node('b', 'image', { mediaUrl: '/api/media/2' }), node('clip', 'video')];
    const images = [{ id: 'e1', from: 'a', to: 'out' }, { id: 'e2', from: 'b', to: 'out' }];
    expect(planFilmGeneration(video, nodes, images, 'task').ok).toBe(false);
    expect(planFilmGeneration(video, nodes, [{ id: 'e1', from: 'clip', to: 'out' }], 'task').ok).toBe(false);
    const one = node('out', 'video', { prompt: 'dance', params: { duration: 4, ratio: '9:16', resolution: '720p' } });
    const plan = planFilmGeneration(one, [one, nodes[1]], [{ id: 'e1', from: 'a', to: 'out' }], 'task');
    expect(plan).toMatchObject({ ok: true, kind: 'video', seconds: 4 });
  });

  it('refuses an image and more than 10 seconds for chat video', () => {
    const video = node('out', 'video', { prompt: 'dance', params: { duration: 11, ratio: '16:9', resolution: '720p' } });
    expect(planFilmGeneration(video, [video], [], 'chat').ok).toBe(false);
    const pictured = node('out', 'video', { prompt: 'dance', params: { duration: 4, ratio: '16:9', resolution: '720p' } });
    const picture = node('a', 'image', { mediaBlob: new Blob(['x']) });
    expect(planFilmGeneration(pictured, [pictured, picture], [{ id: 'e', from: 'a', to: 'out' }], 'chat').ok).toBe(false);
  });

  it('refuses a fifth image reference and warns when a video is connected', () => {
    const image = node('out', 'image', { prompt: 'look', params: { ratio: '9:16', imageSize: '1K' } });
    const pictures = [1, 2, 3, 4, 5].map(index => node(`p${index}`, 'image', { mediaUrl: `/api/media/${index}` }));
    const edges = pictures.map((picture, index) => ({ id: `e${index}`, from: picture.id, to: 'out' }));
    expect(planFilmGeneration(image, [image, ...pictures], edges, 'chat').ok).toBe(false);
    const four = pictures.slice(0, 4);
    const clip = node('clip', 'video');
    const allowed = planFilmGeneration(image, [image, ...four, clip], [...four.map((picture, index) => ({ id: `e${index}`, from: picture.id, to: 'out' })), { id: 'ev', from: 'clip', to: 'out' }], 'chat');
    expect(allowed).toMatchObject({ ok: true, kind: 'image', ratio: '9:16', imageSize: '1K' });
    if (allowed.ok && allowed.kind === 'image') expect(allowed.notice).toBeTruthy();
  });

  it('warns that text generation ignores images and fails without a prompt', () => {
    const text = node('out', 'text');
    expect(planFilmGeneration(text, [text], [], 'chat')).toMatchObject({ ok: false });
    const prompted = node('out', 'text', { prompt: 'write' });
    const picture = node('a', 'image');
    const plan = planFilmGeneration(prompted, [prompted, picture], [{ id: 'e', from: 'a', to: 'out' }], 'chat');
    expect(plan).toMatchObject({ ok: true, kind: 'text' });
    if (plan.ok && plan.kind === 'text') expect(plan.notice).toBeTruthy();
  });
});

describe('film canvas projects', () => {
  it('creates an empty version 1 project', () => {
    const project = createFilmProject('  rain  ');
    expect(project).toMatchObject({ title: 'rain', version: 1, nodes: [], edges: [] });
  });

  it('marks an interrupted run as failed and drops a node with its edges', () => {
    const running = node('a', 'text', { status: 'running' });
    const settled = settleFilmProject({ ...createFilmProject('x'), nodes: [running], edges: [] });
    expect(settled.nodes[0]).toMatchObject({ status: 'failed' });
    const graph = removeFilmNode({ nodes: [node('a', 'text'), node('b', 'text')], edges: connectFilm([], 'a', 'b') }, 'a');
    expect(graph.nodes.map(item => item.id)).toEqual(['b']);
    expect(graph.edges).toHaveLength(0);
    expect(FILM_LIMITS.nodes).toBe(80);
  });
});
