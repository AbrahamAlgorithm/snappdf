import { describe, expect, it } from 'vitest';
import { boxPixels, pictureName } from '@/lib/redactImage';

describe('boxPixels', () => {
  it('rounds outwards, so everything under the box is covered', () => {
    expect(boxPixels({ x: 0.105, y: 0.205, w: 0.1, h: 0.1 }, 100, 100)).toEqual({ x: 10, y: 20, w: 11, h: 11 });
  });

  it('stays inside the picture', () => {
    expect(boxPixels({ x: 0.5, y: 0, w: 0.5, h: 1 }, 333, 77)).toEqual({ x: 166, y: 0, w: 167, h: 77 });
  });
});

describe('pictureName', () => {
  it('drops the extension', () => {
    expect(pictureName('Screenshot 2026-12-26 at 09.41.10.png')).toBe('Screenshot 2026-12-26 at 09.41.10');
  });

  it('names pasted pictures', () => {
    expect(pictureName('image.png')).toBe('screenshot');
  });
});
