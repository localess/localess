import { TestBed } from '@angular/core/testing';
import { EntryLimits } from '@localess/shared';
import { describe, expect, it } from 'vitest';

import { EntryCountComponent, fullReason, roomFor } from './entry-count.component';

describe('EntryCountComponent', () => {
  const textOf = (count: number, limits: EntryLimits, required = false) => {
    const fixture = TestBed.createComponent(EntryCountComponent);
    fixture.componentRef.setInput('count', count);
    fixture.componentRef.setInput('limits', limits);
    fixture.componentRef.setInput('required', required);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent;
  };

  it.each([
    [3, { max: 5 }, '3 of 5'],
    [6, { max: 5 }, '6 of 5'],
    [0, { min: 2, max: 5 }, '0 of 5'],
    [0, { min: 2 }, ''],
    [1, { min: 2, max: 5 }, '1 of 5, at least 2'],
    [2, { min: 2, max: 5 }, '2 of 5'],
    [1, { min: 2 }, 'at least 2'],
    [2, { min: 2 }, ''],
    [7, {}, ''],
  ])('%d with %o: "%s"', (count, limits, text) => {
    expect(textOf(count, limits)).toBe(text);
  });

  it('asks an empty field that must have a value for its minimum', () => {
    expect(textOf(0, { min: 2, max: 5 }, true)).toBe('0 of 5, at least 2');
    expect(textOf(0, { min: 2 }, true)).toBe('at least 2');
  });

  it('says to screen readers why nothing can be added', () => {
    const fixture = TestBed.createComponent(EntryCountComponent);
    fixture.componentRef.setInput('count', 3);
    fixture.componentRef.setInput('limits', { max: 3 });
    fixture.componentRef.setInput('full', fullReason(3, { max: 3 }));
    fixture.detectChanges();
    const reason = (fixture.nativeElement as HTMLElement).querySelector('.sr-only');
    expect(reason?.textContent).toBe('The field takes at most 3. Remove one to add another.');
  });
});

describe('fullReason and roomFor', () => {
  it('say nothing while there is room, and why there is none', () => {
    expect(fullReason(4, { max: 5 })).toBeUndefined();
    expect(fullReason(99, {})).toBeUndefined();
    expect(fullReason(5, { max: 5 })).toBe('The field takes at most 5. Remove one to add another.');
  });

  it('count what still fits, never less than none', () => {
    expect([roomFor(3, { max: 5 }), roomFor(6, { max: 5 }), roomFor(3, {})]).toEqual([2, 0, undefined]);
  });
});
