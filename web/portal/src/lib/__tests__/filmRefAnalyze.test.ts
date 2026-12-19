import { describe, expect, it } from 'vitest';
import { analysisSampleTimes } from '../filmRefAnalyze';

describe('analysisSampleTimes', () => {
  it('spreads samples across the clip', () => {
    expect(analysisSampleTimes(10, 3)).toEqual([0, 4.97, 9.95]);
  });

  it('handles empty duration', () => {
    expect(analysisSampleTimes(0, 3)).toEqual([0.1]);
  });
});
