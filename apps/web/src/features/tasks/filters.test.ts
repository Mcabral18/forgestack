import { describe, expect, it } from 'vitest';
import { readTaskFilters, withFilterChanges } from './filters';

describe('task filters in the URL', () => {
  it('keeps only known, non-empty filters', () => {
    const params = new URLSearchParams('status=todo&q=%20%20&view=board&evil=1&sort=priority');
    expect(readTaskFilters(params)).toEqual({
      filters: { status: 'todo', sort: 'priority' },
      error: null,
    });
  });

  it('rejects what the API would reject', () => {
    expect(readTaskFilters(new URLSearchParams('status=nope')).error).toContain('status');
    expect(readTaskFilters(new URLSearchParams('assigneeId=123')).error).toContain('assigneeId');
    expect(readTaskFilters(new URLSearchParams('sort=title')).error).toContain('sort');
  });

  it('sets and removes filters', () => {
    const next = withFilterChanges(new URLSearchParams('status=todo&q=a'), {
      status: '',
      priority: '2',
    });
    expect(next.toString()).toBe('q=a&priority=2');
  });
});
