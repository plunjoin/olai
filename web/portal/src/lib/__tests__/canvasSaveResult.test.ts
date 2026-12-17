import { describe, expect, it } from 'vitest';
import { afterSuccessfulCanvasWrite } from '../canvasSaveResult';

describe('afterSuccessfulCanvasWrite', () => {
  it('applies local state when the write is still current', () => {
    expect(afterSuccessfulCanvasWrite({ isCurrent: true, writing: 4, revision: 4 })).toEqual({
      ok: true,
      applyLocal: true,
    });
  });

  it('still reports success when revision advanced during the PUT', () => {
    // Explicit save before generation: graph mutations schedule another revision
    // while canvases.save/put is awaiting. Callers must not treat that as failure.
    expect(afterSuccessfulCanvasWrite({ isCurrent: true, writing: 4, revision: 5 })).toEqual({
      ok: true,
      applyLocal: false,
    });
  });

  it('fails when the user switched canvases mid-write', () => {
    expect(afterSuccessfulCanvasWrite({ isCurrent: false, writing: 4, revision: 4 })).toEqual({
      ok: false,
      applyLocal: false,
    });
  });
});
