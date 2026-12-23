import { describe, expect, it } from 'vitest';
import {
  FILM_LIMITS, assignFilmBoard, composeFilmPrompt, connectFilm, createFilmProject, createStarterFilmProject, exportFilmGraph,
  filmCraftLines, filmHeldReason, filmReferenceMotionNotes, filmRefs, filmShotsToGenerate, filmStoryPrompt, importFilmGraph, planFilmAssembly, planFilmGeneration, removeFilmNode, reorderFilmShot, settleFilmProject, shotReadyForGeneration, vacantFilmPosition, filmNodeStackHeight, filmShotsNeedReflow, reflowFilmShotStack,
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
    const nodes = Array.from({ length: 21 }, (_, index) => ({ id: `n${String(index).padStart(2, '0')}`, kind: 'text' }));
    const edges = nodes.flatMap((from, fromIndex) => nodes
      .filter((_, toIndex) => toIndex !== fromIndex)
      .map(to => ({ id: `e${from.id}${to.id}`, from: from.id, to: to.id })));
    expect(edges.length).toBeGreaterThan(200);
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
  it('refuses a second image but keeps a video reference as motion notes', () => {
    const video = node('out', 'video', { prompt: 'dance', params: { duration: 13, ratio: '9:16', resolution: '720p' } });
    const nodes = [video, node('a', 'image', { mediaUrl: '/api/media/1' }), node('b', 'image', { mediaUrl: '/api/media/2' }), node('clip', 'video', { content: 'spin left', analysis: '镜头右横移跟随舞者', title: 'ref clip' })];
    const images = [{ id: 'e1', from: 'a', to: 'out' }, { id: 'e2', from: 'b', to: 'out' }];
    expect(planFilmGeneration(video, nodes, images, 'task').ok).toBe(false);
    const withClip = planFilmGeneration(video, nodes, [{ id: 'e1', from: 'clip', to: 'out' }], 'task');
    expect(withClip).toMatchObject({ ok: true, kind: 'video', seconds: 13 });
    if (withClip.ok && withClip.kind === 'video') {
      expect(withClip.notice).toBeTruthy();
      expect(withClip.prompt).toContain('镜头右横移跟随舞者');
      expect(withClip.prompt).toContain('spin left');
      expect(withClip.prompt).toContain('@视频1');
    }
    const one = node('out', 'video', { prompt: 'dance', params: { duration: 4, ratio: '9:16', resolution: '720p' } });
    const plan = planFilmGeneration(one, [one, nodes[1]], [{ id: 'e1', from: 'a', to: 'out' }], 'task');
    expect(plan).toMatchObject({ ok: true, kind: 'video', seconds: 4 });
  });

  it('uses the film ratio for a shot that feeds a film', () => {
    const shot = node('out', 'video', { prompt: 'dance', params: { duration: 4, ratio: '9:16', resolution: '720p' } });
    const film = node('film', 'film', { params: { ratio: '16:9' } });
    const plan = planFilmGeneration(shot, [shot, film], [{ id: 'e', from: 'out', to: 'film' }], 'task');
    expect(plan).toMatchObject({ ok: true, kind: 'video', ratio: '16:9' });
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

describe('film assembly plan', () => {
  const clip = (id: string, extra: Partial<FilmNode> = {}) => node(id, 'video', { title: id, mediaBlob: new Blob(['v']), ...extra });

  it('orders shots by incoming edges and ignores text and images', () => {
    const film = node('film', 'film', { params: { ratio: '16:9' } });
    const nodes = [film, clip('b'), clip('a'), node('note', 'text'), node('still', 'image')];
    const edges = [
      { id: 'e1', from: 'b', to: 'film' },
      { id: 'e2', from: 'note', to: 'film' },
      { id: 'e3', from: 'a', to: 'film' },
      { id: 'e4', from: 'still', to: 'film' },
    ];
    const plan = planFilmAssembly(film, nodes, edges);
    expect(plan).toMatchObject({ ok: true, ratio: '16:9', width: 1280, height: 720 });
    if (plan.ok) expect(plan.shots.map(shot => shot.node.id)).toEqual(['b', 'a']);
  });

  it('refuses fewer than two shots and names a shot that has no video', () => {
    const film = node('film', 'film');
    const one = planFilmAssembly(film, [film, clip('only')], [{ id: 'e', from: 'only', to: 'film' }]);
    expect(one.ok).toBe(false);
    const empty = node('gap', 'video', { title: '空镜' });
    const missing = planFilmAssembly(film, [film, clip('a'), empty], [{ id: 'e1', from: 'a', to: 'film' }, { id: 'e2', from: 'gap', to: 'film' }]);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.reason).toContain('空镜');
  });

  it('only queues shots that have a prompt and no video', () => {
    const film = node('film', 'film');
    const ready = clip('ready');
    const prompted = node('next', 'video', { prompt: 'walk' });
    const blank = node('blank', 'video');
    const queued = filmShotsToGenerate(film, [film, ready, prompted, blank], [
      { id: 'e1', from: 'ready', to: 'film' },
      { id: 'e2', from: 'next', to: 'film' },
      { id: 'e3', from: 'blank', to: 'film' },
    ]);
    expect(queued.map(item => item.id)).toEqual(['next']);
  });

  it('will not start while another shot has neither a prompt nor a video', () => {
    const film = node('film', 'film');
    const prompted = node('next', 'video', { title: '分镜 1', prompt: 'walk' });
    const blank = node('blank', 'video', { title: '分镜 2' });
    const edges = [{ id: 'e1', from: 'next', to: 'film' }, { id: 'e2', from: 'blank', to: 'film' }];
    expect(filmShotsToGenerate(film, [film, prompted, blank], edges).map(item => item.id)).toEqual(['next']);
    expect(filmHeldReason(film, [film, prompted, blank], edges)).toContain('分镜 2');
    expect(filmHeldReason(film, [film, prompted, node('blank', 'video', { title: '分镜 2', prompt: 'run' })], edges)).toBe('');
  });

  it('uses a portrait canvas for 9:16 and round-trips a film node', () => {
    const film = node('film', 'film', { params: { ratio: '9:16' } });
    const plan = planFilmAssembly(film, [film, clip('a'), clip('b')], [{ id: 'e1', from: 'a', to: 'film' }, { id: 'e2', from: 'b', to: 'film' }]);
    expect(plan).toMatchObject({ ok: true, width: 720, height: 1280 });
    const imported = importFilmGraph(exportFilmGraph({ nodes: [film], edges: [] }));
    expect(imported.nodes[0]).toMatchObject({ id: 'film', kind: 'film', params: { ratio: '9:16' } });
  });

  it('keeps the selected span when a shot has video, and the generate length otherwise', () => {
    const film = node('film', 'film');
    const trimmed = clip('cut', { params: { duration: 8, trimIn: 1, trimOut: 3 } });
    const plain = clip('plain', { params: { duration: 5 } });
    const plan = planFilmAssembly(film, [film, trimmed, plain], [{ id: 'e1', from: 'cut', to: 'film' }, { id: 'e2', from: 'plain', to: 'film' }]);
    if (!plan.ok) throw new Error('expected an assembly');
    expect(plan.shots[0]).toMatchObject({ duration: 2, trimIn: 1 });
    expect(plan.shots[1]).toMatchObject({ duration: 5, trimIn: 0 });
    const empty = node('gap', 'video', { params: { duration: 6, trimIn: 1, trimOut: 3 } });
    const held = planFilmAssembly(film, [film, trimmed, empty], [{ id: 'e1', from: 'cut', to: 'film' }, { id: 'e2', from: 'gap', to: 'film' }]);
    expect(held.ok).toBe(false);
  });

  it('ignores a trim that is shorter than 0.3 seconds or runs backwards', () => {
    const film = node('film', 'film');
    const backwards = clip('back', { params: { duration: 4, trimIn: 3, trimOut: 1 } });
    const tiny = clip('tiny', { params: { duration: 4, trimIn: 1, trimOut: 1.1 } });
    const plan = planFilmAssembly(film, [film, backwards, tiny], [{ id: 'e1', from: 'back', to: 'film' }, { id: 'e2', from: 'tiny', to: 'film' }]);
    if (!plan.ok) throw new Error('expected an assembly');
    expect(plan.shots.map(shot => shot.trimIn)).toEqual([0, 0]);
    expect(plan.shots.map(shot => shot.duration)).toEqual([4, 4]);
  });

  it('keeps the model, the target length and the trim across export', () => {
    const film = node('film', 'film', { content: '雨后老街', params: { ratio: '16:9', modelId: 'public-fast', targetSeconds: 20 } });
    const shot = clip('cut', { params: { duration: 6, ratio: '16:9', resolution: '720p', trimIn: 1.2, trimOut: 4.5 } });
    const imported = importFilmGraph(exportFilmGraph({ nodes: [film, shot], edges: [] }));
    expect(imported.nodes.find(item => item.id === 'film')?.params).toMatchObject({ modelId: 'public-fast', targetSeconds: 20 });
    expect(imported.nodes.find(item => item.id === 'cut')?.params).toMatchObject({ trimIn: 1.2, trimOut: 4.5 });
    const rejected = importFilmGraph({ nodes: [{ id: 'bad', kind: 'film', params: { modelId: 'not a model', targetSeconds: 2 } }], edges: [] });
    expect(rejected.nodes[0].params.modelId).toBeUndefined();
    expect(rejected.nodes[0].params.targetSeconds).toBeUndefined();
  });

  it('fills empty shots, adds the overflow and only clears surplus shots with no prompt', () => {
    const film = node('film', 'film');
    const done = clip('done', { prompt: 'already filmed' });
    const typed = node('typed', 'video', { prompt: 'keep me' });
    const empty = node('empty', 'video');
    const nodes = [film, done, typed, empty];
    const edges = [
      { id: 'e1', from: 'done', to: 'film' },
      { id: 'e2', from: 'typed', to: 'film' },
      { id: 'e3', from: 'empty', to: 'film' },
    ];
    const board = [
      { prompt: 'first', seconds: 4 },
      { prompt: 'second', seconds: 5 },
      { prompt: 'third', seconds: 4 },
    ];
    const assigned = assignFilmBoard('film', nodes, edges, board);
    expect(assigned.write.map(item => item.id)).toEqual(['typed', 'empty']);
    expect(assigned.add.map(item => item.prompt)).toEqual(['third']);
    expect(assigned.clear).toEqual([]);
    const shorter = assignFilmBoard('film', nodes, edges, [{ prompt: 'only', seconds: 4 }]);
    expect(shorter.write.map(item => item.id)).toEqual(['typed']);
    expect(shorter.clear).toEqual(['empty']);
  });

  it('carries the film sentence and the earlier shot into the next prompt', () => {
    const film = node('film', 'film', { content: '雨后老街的一封信' });
    const first = node('a', 'video', { prompt: '女孩撑伞走过' });
    const second = node('b', 'video', { prompt: '她捡起信封' });
    const edges = [{ id: 'e1', from: 'a', to: 'film' }, { id: 'e2', from: 'b', to: 'film' }];
    const prompt = filmStoryPrompt(second, [film, first, second], edges);
    expect(prompt).toContain('雨后老街的一封信');
    expect(prompt).toContain('女孩撑伞走过');
    expect(prompt).toContain('她捡起信封');
    expect(filmStoryPrompt(first, [film, first, second], edges)).not.toContain('她捡起信封');
  });


  it('reflows overlapping shot cards into a vertical stack', () => {
    const first = { id: 'a', x: 72, y: 48, height: 400, kind: 'video' as const };
    const second = { id: 'b', x: 72, y: 100, height: 400, kind: 'video' as const };
    expect(filmShotsNeedReflow([
      { x: first.x, y: first.y, height: first.height },
      { x: second.x, y: second.y, height: second.height },
    ])).toBe(true);
    const moved = reflowFilmShotStack('film', [first, second, { id: 'film', x: 400, y: 48, height: 900, kind: 'film' }], [
      { id: 'e1', from: 'a', to: 'film' },
      { id: 'e2', from: 'b', to: 'film' },
    ]);
    expect(moved).not.toBeNull();
    expect(moved![0]).toEqual({ id: 'a', x: 72, y: 48 });
    expect(moved![1].y).toBeGreaterThanOrEqual(48 + filmNodeStackHeight(first) );
    expect(FILM_LIMITS.boardShots).toBeGreaterThanOrEqual(36);
  });

  it('opens a new canvas as two shots already connected to a film', () => {
    const project = createStarterFilmProject();
    const [first, second, film] = project.nodes;
    expect(project.nodes.map(item => item.kind)).toEqual(['video', 'video', 'film']);
    expect(project.edges).toHaveLength(2);
    expect(project.edges.every(edge => edge.to === film.id)).toBe(true);
    expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
    expect(film.x).toBeGreaterThanOrEqual(first.x + first.width);
    const third = vacantFilmPosition(project.nodes.map(item => ({ position: { x: item.x, y: item.y }, data: item })), undefined, 'video');
    expect(third.y).toBeGreaterThanOrEqual(second.y + second.height);
  });

  it('moves one shot earlier and leaves a text edge in place', () => {
    const nodes = [node('a', 'video'), node('b', 'video'), node('note', 'text'), node('film', 'film')];
    const edges = [
      { id: 'e1', from: 'a', to: 'film' },
      { id: 'e2', from: 'note', to: 'film' },
      { id: 'e3', from: 'b', to: 'film' },
    ];
    expect(reorderFilmShot(nodes, edges, 'film', 'b', -1)?.map(edge => edge.from)).toEqual(['b', 'note', 'a']);
    expect(reorderFilmShot(nodes, edges, 'film', 'a', -1)).toBeUndefined();
    expect(reorderFilmShot(nodes, edges, 'film', 'b', 1)).toBeUndefined();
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

describe('film shot craft', () => {
  it('composes framing, camera movement and drama into the prompt', () => {
    const shot = node('out', 'video', {
      prompt: '她推开门',
      framing: '中近景',
      cameraMovement: '缓慢推进',
      dramaAnalysis: '建立紧张感，承接上一镜的脚步声',
    });
    const prompt = composeFilmPrompt(shot, []);
    expect(filmCraftLines(shot).join(String.fromCharCode(10))).toContain('中近景');
    expect(prompt).toContain('中近景');
    expect(prompt).toContain('缓慢推进');
    expect(prompt).toContain('建立紧张感');
    expect(prompt).toContain('她推开门');
  });

  it('turns a connected reference video into motion notes instead of rejecting', () => {
    const shot = node('out', 'video', { prompt: '跟上她', params: { duration: 4, ratio: '9:16', resolution: '720p' } });
    const clip = node('clip', 'video', { analysis: '右横移跟随主体', cameraMovement: '横移', title: '参考跟拍' });
    const refs = filmRefs([shot, clip], [{ id: 'e', from: 'clip', to: 'out' }], 'out');
    expect(filmReferenceMotionNotes(refs)[0]).toContain('右横移跟随主体');
    expect(filmReferenceMotionNotes(refs)[0]).not.toContain('参考跟拍');
    const plan = planFilmGeneration(shot, [shot, clip], [{ id: 'e', from: 'clip', to: 'out' }], 'task');
    expect(plan).toMatchObject({ ok: true, kind: 'video' });
    if (plan.ok && plan.kind === 'video') {
      expect(plan.notice).toBeTruthy();
      expect(plan.prompt).toContain('右横移跟随主体');
      expect(plan.prompt).toContain('横移');
    }
  });

  it('round-trips craft fields through import and export', () => {
    const graph = {
      nodes: [node('shot', 'video', { prompt: 'a', framing: '特写', cameraMovement: '固定', dramaAnalysis: '情绪落点' })],
      edges: [],
    };
    const exported = exportFilmGraph(graph);
    const imported = importFilmGraph(exported);
    expect(imported.nodes[0]).toMatchObject({
      framing: '特写',
      cameraMovement: '固定',
      dramaAnalysis: '情绪落点',
    });
  });

  it('loads craft fields from legacy saved top-level node fields', () => {
    const imported = importFilmGraph({
      version: 1,
      nodes: [{
        id: 'shot-1', kind: 'video', title: '分镜 1',
        x: 0, y: 0, width: 320, height: 500,
        prompt: '旧画布', content: '',
        framing: '远景', cameraMovement: '拉远', dramaAnalysis: '收束全场',
        params: { duration: 4, ratio: '9:16', resolution: '720p' },
      }],
      edges: [],
    });
    expect(imported.nodes[0]).toMatchObject({
      framing: '远景',
      cameraMovement: '拉远',
      dramaAnalysis: '收束全场',
    });
  });
});

describe('film shot attachments and readiness', () => {
  it('allows generation from craft fields or attachments without a prompt', () => {
    const craftOnly = node('out', 'video', { framing: '特写', cameraMovement: '推进', params: { duration: 4, ratio: '9:16', resolution: '720p' } });
    expect(shotReadyForGeneration(craftOnly, [])).toBe(true);
    expect(planFilmGeneration(craftOnly, [craftOnly], [], 'task')).toMatchObject({ ok: true, kind: 'video' });

    const attached = node('out', 'video', {
      params: { duration: 4, ratio: '9:16', resolution: '720p' },
      attachments: [{ id: 'ref-1', kind: 'video', mediaUrl: '/api/media/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', analysis: '缓慢推进靠近门把手' }],
    });
    const plan = planFilmGeneration(attached, [attached], [], 'task');
    expect(plan).toMatchObject({ ok: true, kind: 'video' });
    if (plan.ok && plan.kind === 'video') {
      expect(plan.prompt).toContain('缓慢推进靠近门把手');
      expect(plan.notice).toBeTruthy();
    }
  });

  it('includes attached shots in film batch generation when prompt is empty', () => {
    const film = node('film', 'film');
    const empty = node('a', 'video', { params: { duration: 4 } });
    const ready = node('b', 'video', {
      framing: '中景',
      params: { duration: 4, ratio: '9:16', resolution: '720p' },
    });
    const edges = [{ id: 'e1', from: 'a', to: 'film' }, { id: 'e2', from: 'b', to: 'film' }];
    expect(filmHeldReason(film, [film, empty, ready], edges)).toContain('提示词');
    expect(filmShotsToGenerate(film, [film, empty, ready], edges).map(item => item.id)).toEqual(['b']);
  });

  it('does not treat a title as footage analysis', () => {
    const shot = node('out', 'video', { prompt: '跟拍', params: { duration: 4, ratio: '9:16', resolution: '720p' } });
    const clip = node('clip', 'video', { title: '参考素材.mp4', mediaUrl: '/api/media/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' });
    const notes = filmReferenceMotionNotes(filmRefs([shot, clip], [{ id: 'e', from: 'clip', to: 'out' }], 'out'));
    expect(notes[0]).toContain('尚未完成画面分析');
    expect(notes[0]).not.toContain('参考素材.mp4');
  });

  it('round-trips attachments through import and export', () => {
    const graph = {
      nodes: [node('shot', 'video', {
        prompt: '',
        attachments: [{ id: 'ref-1', kind: 'image', mediaUrl: '/api/media/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', note: '包装特写' }],
      })],
      edges: [],
    };
    const imported = importFilmGraph(exportFilmGraph(graph));
    expect(imported.nodes[0].attachments?.[0]).toMatchObject({
      kind: 'image',
      mediaUrl: '/api/media/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      note: '包装特写',
    });
  });
});
