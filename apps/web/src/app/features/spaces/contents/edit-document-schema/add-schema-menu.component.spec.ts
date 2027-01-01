import { OverlayContainer } from '@angular/cdk/overlay';
import { TestBed } from '@angular/core/testing';
import { SchemaComponent } from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import { lucideCirclePlus } from '@ng-icons/lucide';
import { toChoices } from '@shared/components/deprecated';

import { AddSchemaMenuComponent } from './add-schema-menu.component';

describe('AddSchemaMenuComponent', () => {
  const node = (name: string, over: object = {}) => ({ id: name, name, ...over }) as SchemaComponent;
  const banner = node('banner', { displayName: 'Banner', deprecated: true, deprecatedDescription: 'Use Card' });

  function create(full?: string) {
    TestBed.configureTestingModule({ providers: [provideIcons({ lucideCirclePlus })] });
    const fixture = TestBed.createComponent(AddSchemaMenuComponent);
    fixture.componentRef.setInput('label', 'Add Schema');
    fixture.componentRef.setInput('icon', 'lucideCirclePlus');
    fixture.componentRef.setInput('choices', toChoices([banner, node('card', { displayName: 'Card' }), node('hero')]));
    fixture.componentRef.setInput('full', full);
    const added: string[] = [];
    fixture.componentInstance.add.subscribe(it => added.push(it.name));
    fixture.detectChanges();
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    const open = () => {
      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[aria-label="Add Schema"]')!.click();
      fixture.detectChanges();
      return [...overlay.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    };
    return { added, open, overlay };
  }

  it('lists the deprecated schemas last, with their message, and adds none of them', () => {
    const { added, open, overlay } = create();
    const items = open();

    expect(items.map(it => it.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['Card', 'hero', 'Banner Deprecated Use Card']);
    expect(items.map(it => it.getAttribute('aria-disabled'))).toEqual([null, null, 'true']);
    expect(overlay.querySelectorAll('hlm-dropdown-menu-separator')).toHaveLength(1);
    items[2].click();
    expect(added).toEqual([]);
    // It takes the focus, for its message to be read out.
    items[2].focus();
    expect(document.activeElement).toBe(items[2]);
  });

  it('does not open while the field is full, and says why to a screen reader', () => {
    const { open } = create('The field takes at most 5.');

    expect(open()).toEqual([]);
    const button = document.querySelector<HTMLButtonElement>('[aria-label="Add Schema"]');
    expect(button?.disabled).toBe(true);
    expect(button?.getAttribute('aria-description')).toBe('The field takes at most 5.');
  });

  it('adds the schema clicked, though the menu closes with the click', () => {
    const { added, open, overlay } = create();

    open()[0].click();

    expect(added).toEqual(['card']);
    expect(overlay.querySelectorAll('[role="menuitem"]')).toHaveLength(0);
  });
});
