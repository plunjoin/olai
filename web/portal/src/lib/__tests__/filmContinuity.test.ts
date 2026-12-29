import { describe, expect, it } from 'vitest';
import {
  buildShotQcIssues, checkAssembledDuration, checkShotDurationSum, continuityLockLines,
  FILM_TARGET_SECONDS_MAX, isTransientPollStatus, resolveContinuousExtend, shotBridgeLines,
  shotLibraryGate, storyBeatCoverage,
} from '../filmContinuity';
import { createWorkshopElement, emptyWorkshop } from '../filmWorkshop';
import type { FilmNode } from '../filmCanvas';

function node(id: string, extra: Partial<FilmNode> = {}): FilmNode {
  return {
    id, kind: 'video', title: id, x: 0, y: 0, width: 200, height: 160,
    prompt: '', content: '', params: { duration: 4 }, ...extra,
  };
}

describe('filmContinuity', () => {
  it('locks only mounted characters into continuity lines', () => {
    const workshop = emptyWorkshop();
    workshop.styleBible!.artStyle = '写实电影感';
    const a = createWorkshopElement('character', '猪八戒');
    a.appearance = '长嘴大耳';
    const b = createWorkshopElement('character', '蜘蛛精');
    b.appearance = '不应写入';
    workshop.elements = [a, b];
    const text = continuityLockLines(workshop, [a.id]).join('\n');
    expect(text).toContain('写实电影感');
    expect(text).toContain('猪八戒');
    expect(text).not.toContain('不应写入');
  });

  it('flags first-person to third-person jumps', () => {
    const prev = node('1', { framing: '第一人称主观', prompt: '在石桥上走' });
    const curr = node('2', { framing: '中景正面', prompt: '猪八戒正对镜头', usePreviousFrame: true });
    const lines = shotBridgeLines(prev, curr);
    expect(lines.some(line => line.includes('警告'))).toBe(true);
  });

  it('blocks generation when character or scene is not mounted', () => {
    const workshop = emptyWorkshop();
    const gate = shotLibraryGate(node('1', { prompt: '走路' }), workshop);
    expect(gate.block).toBe(true);
    expect(gate.missingCharacter).toBe(true);
    expect(gate.missingScene).toBe(true);
  });

  it('passes library gate when character and scene have sheets', () => {
    const workshop = emptyWorkshop();
    const character = createWorkshopElement('character', '阿雨');
    character.referenceUrl = '/api/media/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const scene = createWorkshopElement('scene', '石桥');
    scene.referenceUrl = '/api/media/11111111-2222-3333-4444-555555555555';
    workshop.elements = [character, scene];
    const gate = shotLibraryGate(node('1', {
      prompt: '过桥',
      elementIds: [character.id, scene.id],
    }), workshop);
    expect(gate.block).toBe(false);
  });

  it('reports duration shortfall against five-minute target', () => {
    const check = checkShotDurationSum(
      Array.from({ length: 10 }, () => ({ params: { duration: 8 } })),
      300,
    );
    expect(check.plannedSeconds).toBe(80);
    expect(check.ok).toBe(false);
    expect(check.message).toContain('少');
    expect(FILM_TARGET_SECONDS_MAX).toBe(300);
  });

  it('checks assembled duration', () => {
    const ok = checkAssembledDuration(30, 30);
    expect(ok.ok).toBe(true);
    const bad = checkAssembledDuration(12, 30);
    expect(bad.ok).toBe(false);
  });

  it('checks story beats for setup development resolution', () => {
    const weak = storyBeatCoverage('两个人见面了');
    expect(weak.ok).toBe(false);
    const strong = storyBeatCoverage('起因：唐僧师徒上路。经过：盘丝洞遇险突然被困。结果：终于脱险离开。');
    expect(strong.ok).toBe(true);
  });

  it('resolves continuous extend with previous-frame fallback', () => {
    const extend = resolveContinuousExtend({
      useContinuousShot: true,
      videoMode: 'task',
      previousRemoteId: 'vid-1',
    });
    expect(extend.extendFrom).toBe('vid-1');
    const fallback = resolveContinuousExtend({
      useContinuousShot: true,
      videoMode: 'chat',
    });
    expect(fallback.fallbackToPreviousFrame).toBe(true);
    expect(fallback.note).toContain('末帧');
  });

  it('treats 502 as transient poll status', () => {
    expect(isTransientPollStatus(502)).toBe(true);
    expect(isTransientPollStatus(200)).toBe(false);
  });

  it('builds qc issues for pov drift', () => {
    const prev = node('1', { framing: '第一人称主观', prompt: '在洞口' });
    const shot = node('2', { title: '盘丝洞对峙', framing: '中景正面', prompt: '完全无关的内容', usePreviousFrame: true });
    const issues = buildShotQcIssues({ shot, previous: prev, shotIndex: 2 });
    expect(issues.some(item => item.code === 'pov-drift')).toBe(true);
  });
});

describe('frame sampling math', () => {
  it('detects dark edges and similar centers', async () => {
    const { edgeBrightnessFromRgba, centerDeltaFromRgba } = await import('../filmContinuity');
    const width = 20;
    const height = 20;
    const darkEdges = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const edge = x < 2 || x >= width - 2 || y < 2 || y >= height - 2;
        const value = edge ? 0 : 180;
        darkEdges[i] = value;
        darkEdges[i + 1] = value;
        darkEdges[i + 2] = value;
        darkEdges[i + 3] = 255;
      }
    }
    expect(edgeBrightnessFromRgba(darkEdges, width, height)).toBeLessThan(18);
    const same = new Uint8ClampedArray(darkEdges);
    expect(centerDeltaFromRgba(darkEdges, same, width, height)).toBeLessThan(0.01);
  });
});
