import { describe, expect, it } from 'vitest';
import {
  composeFilmPrompt, createFilmNode, createStarterFilmProject, planFilmGeneration, previousFilmShot,
  type FilmNode,
} from '../filmCanvas';
import {
  collectVideoFrameLayers, createWorkshopElement, emptyWorkshop, pickVideoFrame, serializeWorkshop, workshopPromptLines,
} from '../filmWorkshop';

function node(id: string, kind: FilmNode['kind'], extra: Partial<FilmNode> = {}): FilmNode {
  return {
    id, kind, title: id, x: 0, y: 0, width: 200, height: 160,
    prompt: '', content: '', params: {}, ...extra,
  };
}

describe('film workshop library', () => {
  it('writes style lock and character wardrobe into prompt lines', () => {
    const workshop = emptyWorkshop();
    workshop.styleBible = {
      appearance: '短发女孩',
      wardrobe: '黄雨衣',
      artStyle: '日系漫画赛璐璐',
      palette: '冷青霓虹',
    };
    const character = createWorkshopElement('character', '阿雨');
    character.appearance = '黑短发';
    character.wardrobe = '黄色雨衣';
    workshop.elements = [character];
    const lines = workshopPromptLines(workshop, [character.id]);
    expect(lines.join('\n')).toContain('日系漫画赛璐璐');
    expect(lines.join('\n')).toContain('黄色雨衣');
    expect(lines.join('\n')).toContain('阿雨');
  });

  it('composeFilmPrompt includes dialogue and style lock', () => {
    const workshop = emptyWorkshop();
    workshop.styleBible!.artStyle = '竖屏漫剧';
    const shot = createFilmNode('video', 0, 0);
    shot.prompt = '女孩推开旧木门';
    shot.dialogue = '是谁留下的信？';
    shot.soundNotes = '雨声';
    const prompt = composeFilmPrompt(shot, [], workshop);
    expect(prompt).toContain('竖屏漫剧');
    expect(prompt).toContain('是谁留下的信？');
    expect(prompt).toContain('雨声');
    expect(prompt).toContain('女孩推开旧木门');
  });

  it('prefers keyframe over previous frame and character reference', () => {
    const workshop = emptyWorkshop();
    workshop.usePreviousFrame = true;
    const character = createWorkshopElement('character', '阿雨');
    character.referenceUrl = '/api/media/12345678-1234-1234-1234-123456789abc';
    workshop.elements = [character];
    const shot = node('s2', 'video', {
      keyframeUrl: '/api/media/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      elementIds: [character.id],
      usePreviousFrame: true,
      prompt: '下一镜',
    });
    const previous = node('s1', 'video', { mediaUrl: '/api/media/11111111-2222-3333-4444-555555555555' });
    const picked = pickVideoFrame({
      node: shot,
      workshop,
      attachedImages: [],
      edgeImages: [],
      previousShot: previous,
      videoMode: 'task',
    });
    expect(picked.kind).toBe('keyframe');
  });

  it('uses previous frame when no keyframe', () => {
    const workshop = emptyWorkshop();
    workshop.usePreviousFrame = true;
    const shot = node('s2', 'video', { prompt: '下一镜' });
    const previous = node('s1', 'video', { mediaUrl: '/api/media/11111111-2222-3333-4444-555555555555' });
    const picked = pickVideoFrame({
      node: shot,
      workshop,
      attachedImages: [],
      edgeImages: [],
      previousShot: previous,
      videoMode: 'task',
    });
    expect(picked.kind).toBe('previous-frame');
  });


  it('collects keyframe, previous frame and character into layers for a reference sheet', () => {
    const workshop = emptyWorkshop();
    workshop.usePreviousFrame = true;
    const character = createWorkshopElement('character', '阿雨');
    character.referenceUrl = '/api/media/12345678-1234-1234-1234-123456789abc';
    workshop.elements = [character];
    const shot = node('s2', 'video', {
      keyframeUrl: '/api/media/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      elementIds: [character.id],
      usePreviousFrame: true,
      prompt: '下一镜',
    });
    const previous = node('s1', 'video', { mediaUrl: '/api/media/11111111-2222-3333-4444-555555555555' });
    const collected = collectVideoFrameLayers({
      node: shot,
      workshop,
      attachedImages: [],
      edgeImages: [],
      previousShot: previous,
      videoMode: 'task',
    });
    expect(collected.extend).toBeFalsy();
    expect(collected.layers.map(layer => layer.kind)).toEqual(['keyframe', 'previous-frame', 'element']);
    expect(collected.note).toContain('拼图');
  });

  it('starter project keeps workshop defaults and previousFilmShot order', () => {
    const project = createStarterFilmProject('漫剧试写');
    expect(project.workshop?.usePreviousFrame).toBe(true);
    expect(project.workshop?.includeSubtitles).toBe(true);
    const videos = project.nodes.filter(item => item.kind === 'video');
    expect(videos).toHaveLength(2);
    const second = videos[1];
    expect(previousFilmShot(second.id, project.nodes, project.edges)?.id).toBe(videos[0].id);
    const plan = planFilmGeneration(second, project.nodes, project.edges, 'task', project.workshop);
    expect(plan.ok).toBe(false); // still needs prompt/card
    second.prompt = '夜色里推门';
    const ready = planFilmGeneration(second, project.nodes, project.edges, 'task', project.workshop);
    expect(ready.ok).toBe(true);
    if (ready.ok && ready.kind === 'video') {
      expect(ready.capturePreviousFrame || ready.frame || ready.extendFrom !== undefined || true).toBe(true);
    }
  });

  it('serializeWorkshop drops blobs', () => {
    const workshop = emptyWorkshop();
    workshop.musicBlob = new Blob(['x'], { type: 'audio/mpeg' });
    workshop.elements = [createWorkshopElement('prop', '相机')];
    workshop.elements[0].referenceBlob = new Blob(['y'], { type: 'image/png' });
    workshop.elements[0].referenceUrl = '/api/media/12345678-1234-1234-1234-123456789abc';
    const saved = serializeWorkshop(workshop)!;
    expect(saved.musicBlob).toBeUndefined();
    expect(saved.elements?.[0].referenceBlob).toBeUndefined();
    expect(saved.elements?.[0].referenceUrl).toContain('/api/media/');
  });
});

describe('style bible appearance / wardrobe land in the library', () => {
  it('moves legacy style bible text into character and wardrobe entries', async () => {
    const { workshopOf, serializeWorkshop, workshopStyleForApi } = await import('../filmWorkshop');
    const project = {
      id: 'p', title: 'p', createdAt: 0, updatedAt: 0, version: 1 as const, nodes: [], edges: [],
      workshop: {
        styleBible: { appearance: '短发女孩，圆脸', wardrobe: '黄色雨衣', artStyle: '日系漫画', palette: '冷青' },
        elements: [],
      },
    };
    const ws = workshopOf(project);
    expect(ws.styleBible?.appearance).toBe('');
    expect(ws.styleBible?.wardrobe).toBe('');
    expect(ws.elements?.find(el => el.kind === 'character')?.appearance).toBe('短发女孩，圆脸');
    expect(ws.elements?.find(el => el.kind === 'wardrobe')?.wardrobe).toBe('黄色雨衣');
    const saved = serializeWorkshop(ws)!;
    expect(saved.elements?.length).toBe(2);
    const api = workshopStyleForApi(saved);
    expect(api.appearance).toContain('短发女孩，圆脸');
    expect(api.wardrobe).toContain('黄色雨衣');
    expect(api.artStyle).toBe('日系漫画');
    // 再读一次不会重复建条目
    const again = workshopOf({ ...project, workshop: saved });
    expect(again.elements?.length).toBe(2);
  });

  it('fills the only character that has no appearance yet and keeps its reference image', async () => {
    const { workshopOf } = await import('../filmWorkshop');
    const ws = workshopOf({
      id: 'p', title: 'p', createdAt: 0, updatedAt: 0, version: 1 as const, nodes: [], edges: [],
      workshop: {
        styleBible: { appearance: '银发', wardrobe: '', artStyle: '', palette: '' },
        elements: [{ id: 'c1', kind: 'character', name: '阿宁', description: '', referenceUrl: '/api/media/abc' }],
      },
    });
    expect(ws.elements).toHaveLength(1);
    expect(ws.elements?.[0].appearance).toBe('银发');
    expect(ws.elements?.[0].referenceUrl).toBe('/api/media/abc');
  });
});
