import { describe, it, expect } from 'vitest';
import { diff, isDiffChanged, countChangedKeys } from '@/lib/jsonDiff';

describe('diff', () => {
  it('1. identical primitives', () => {
    expect(diff(1, 1)).toEqual({ status: 'unchanged' });
  });

  it('2. changed primitive', () => {
    expect(diff(1, 2)).toEqual({ status: 'changed', before: 1, after: 2 });
  });

  it('3. added key', () => {
    const result = diff({ a: 1 }, { a: 1, b: 2 });
    expect(result.status).toBe('changed');
    expect(result.children?.a).toEqual({ status: 'unchanged' });
    expect(result.children?.b).toEqual({ status: 'added', after: 2 });
  });

  it('4. removed key', () => {
    const result = diff({ a: 1, b: 2 }, { a: 1 });
    expect(result.status).toBe('changed');
    expect(result.children?.a).toEqual({ status: 'unchanged' });
    expect(result.children?.b).toEqual({ status: 'removed', before: 2 });
  });

  it('4b. removed nested object captures full subtree, recursively tagged', () => {
    const result = diff({ a: { x: 1, y: { z: 2 } } }, {});
    const removed = result.children?.a;
    expect(removed?.status).toBe('removed');
    expect(removed?.before).toEqual({ x: 1, y: { z: 2 } });
    expect(removed?.children?.x).toEqual({ status: 'removed', before: 1 });
    expect(removed?.children?.y).toMatchObject({ status: 'removed', before: { z: 2 } });
    expect(removed?.children?.y.children?.z).toEqual({ status: 'removed', before: 2 });
  });

  it('5. unchanged object', () => {
    expect(diff({ a: 1 }, { a: 1 })).toEqual({
      status: 'unchanged',
      children: { a: { status: 'unchanged' } },
    });
  });

  it('6. nested change', () => {
    const result = diff({ a: { b: 1 } }, { a: { b: 2 } });
    expect(result.status).toBe('changed');
    expect(result.children?.a.status).toBe('changed');
    expect(result.children?.a.children?.b).toEqual({
      status: 'changed',
      before: 1,
      after: 2,
    });
  });

  it('7. array positional diff', () => {
    const result = diff([1, 2, 3], [1, 2, 4]);
    expect(result.status).toBe('changed');
    expect(result.children?.[0]).toEqual({ status: 'unchanged' });
    expect(result.children?.[1]).toEqual({ status: 'unchanged' });
    expect(result.children?.[2]).toEqual({ status: 'changed', before: 3, after: 4 });
  });

  it('8. array length increase', () => {
    const result = diff([1], [1, 2]);
    expect(result.status).toBe('changed');
    expect(result.children?.[0]).toEqual({ status: 'unchanged' });
    expect(result.children?.[1]).toEqual({ status: 'added', after: 2 });
  });

  it('9. array length decrease', () => {
    const result = diff([1, 2], [1]);
    expect(result.status).toBe('changed');
    expect(result.children?.[0]).toEqual({ status: 'unchanged' });
    expect(result.children?.[1]).toEqual({ status: 'removed', before: 2 });
  });

  it('10. type change object -> array', () => {
    const result = diff({ a: 1 }, [1]);
    expect(result.status).toBe('changed');
  });

  it('11. null handling', () => {
    expect(diff(null, null)).toEqual({ status: 'unchanged' });
    expect(diff(null, 1)).toEqual({ status: 'changed', before: null, after: 1 });
  });

  it('12. deeply nested unchanged', () => {
    const result = diff({ a: { b: { c: 1 } } }, { a: { b: { c: 1 } } });
    expect(result.status).toBe('unchanged');
    expect(result.children?.a.status).toBe('unchanged');
    expect(result.children?.a.children?.b.status).toBe('unchanged');
    expect(result.children?.a.children?.b.children?.c).toEqual({ status: 'unchanged' });
  });

  it('13. isDiffChanged', () => {
    expect(isDiffChanged(diff(1, 2))).toBe(true);
    expect(isDiffChanged(diff(1, 1))).toBe(false);
  });

  describe('countChangedKeys', () => {
    it('counts a top-level key once even with multiple nested changes', () => {
      const result = diff({ a: { x: 1, y: 2 } }, { a: { x: 9, y: 9 } });
      expect(countChangedKeys(result)).toBe(1);
    });

    it('counts each independently-changed top-level key', () => {
      const result = diff({ a: 1, b: 2, c: 3 }, { a: 9, b: 2, c: 9 });
      expect(countChangedKeys(result)).toBe(2);
    });

    it('counts 0 for no changes', () => {
      const result = diff({ a: 1 }, { a: 1 });
      expect(countChangedKeys(result)).toBe(0);
    });

    it('counts 1 for a changed root primitive (no children)', () => {
      const result = diff(1, 2);
      expect(countChangedKeys(result)).toBe(1);
    });
  });
});
