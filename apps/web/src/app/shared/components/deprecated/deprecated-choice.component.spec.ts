import { TestBed } from '@angular/core/testing';

import { toChoices } from './choices';
import { DeprecatedChoiceComponent } from './deprecated-choice.component';

describe('toChoices', () => {
  const [red, blue, navy, pink] = [{ id: 'red' }, { id: 'blue', deprecated: true }, { id: 'navy' }, { id: 'pink', deprecated: true }];
  const shown = (...args: Parameters<typeof toChoices<{ id: string; deprecated?: boolean }>>) =>
    toChoices(...args).map(it => `${it.separated ? '— ' : ''}${it.item.id}${it.disabled ? ' (disabled)' : ''}`);

  it('puts the deprecated ones last, disabled, after a separator', () => {
    expect(shown([red, blue, navy, pink])).toEqual(['red', 'navy', '— blue (disabled)', 'pink (disabled)']);
  });

  it('leaves one that is kept to be chosen, in the same place', () => {
    expect(shown([red, blue, navy, pink], it => it.id === 'pink')).toEqual(['red', 'navy', '— blue (disabled)', 'pink']);
  });

  it('needs no separator with nothing before or after it', () => {
    expect(shown([blue])).toEqual(['blue (disabled)']);
    expect(shown([red])).toEqual(['red']);
    expect(shown([])).toEqual([]);
  });
});

describe('DeprecatedChoiceComponent', () => {
  function text(inputs: Record<string, unknown>): string {
    const fixture = TestBed.createComponent(DeprecatedChoiceComponent);
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ').trim() ?? '';
  }

  it('shows the name, the badge and what to use instead, if that is known', () => {
    expect(text({ name: 'Blue', message: 'Use Navy', disabled: true })).toBe('Blue Deprecated Use Navy');
    expect(text({ name: 'Blue' })).toBe('Blue Deprecated');
  });
});
