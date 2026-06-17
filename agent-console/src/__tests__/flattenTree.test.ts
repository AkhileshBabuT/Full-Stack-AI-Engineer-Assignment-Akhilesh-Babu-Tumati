import { describe, it, expect } from 'vitest';
import { diff } from '@/lib/jsonDiff';
import { flattenForVirtualization } from '@/lib/flattenTree';

describe('flattenForVirtualization', () => {
  it('renders a flat object with no diff', () => {
    const rows = flattenForVirtualization({ a: 1, b: 2 }, new Set(['root']), null);
    expect(rows.map((r) => r.id)).toEqual(['root', 'root.a', 'root.b']);
    expect(rows.every((r) => r.diffStatus === 'unchanged')).toBe(true);
  });

  it('does not walk into collapsed nodes', () => {
    const rows = flattenForVirtualization({ a: { nested: 1 } }, new Set(['root']), null);
    expect(rows.map((r) => r.id)).toEqual(['root', 'root.a']);
  });

  it('renders a removed key as a row with its old value, even though it is absent from the current value', () => {
    const prev = { a: 1, b: 2 };
    const next = { a: 1 };
    const result = diff(prev, next);
    const rows = flattenForVirtualization(next, new Set(['root']), result);

    const removedRow = rows.find((r) => r.id === 'root.b');
    expect(removedRow).toBeDefined();
    expect(removedRow?.diffStatus).toBe('removed');
    expect(removedRow?.value).toBe(2);
  });

  it('renders a removed nested object subtree, recursively, when expanded', () => {
    const prev = { a: { x: 1, y: 2 } };
    const next = {};
    const result = diff(prev, next);
    const rows = flattenForVirtualization(next, new Set(['root', 'root.a']), result);

    const removedParent = rows.find((r) => r.id === 'root.a');
    expect(removedParent?.diffStatus).toBe('removed');
    expect(removedParent?.value).toEqual({ x: 1, y: 2 });

    const removedChild = rows.find((r) => r.id === 'root.a.x');
    expect(removedChild?.diffStatus).toBe('removed');
    expect(removedChild?.value).toBe(1);
  });

  it('renders a removed array index as a row with its old value', () => {
    const prev = [1, 2, 3];
    const next = [1];
    const result = diff(prev, next);
    const rows = flattenForVirtualization(next, new Set(['root']), result);

    const removedRow = rows.find((r) => r.id === 'root.2');
    expect(removedRow?.diffStatus).toBe('removed');
    expect(removedRow?.value).toBe(3);
  });
});
