import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { vi } from 'vitest';

import { DocumentTitleService } from './document-title.service';

describe('DocumentTitleService', () => {
  function setup() {
    const setTitle = vi.fn();
    TestBed.configureTestingModule({ providers: [{ provide: Title, useValue: { setTitle } }] });
    return { service: TestBed.inject(DocumentTitleService), setTitle };
  }

  it("leads the page's title with the activity while one runs", () => {
    const { service, setTitle } = setup();

    service.setPage('Localess - Contents');
    expect(setTitle).toHaveBeenLastCalledWith('Localess - Contents');

    service.setActivity('42% Translate Locale');
    expect(setTitle).toHaveBeenLastCalledWith('42% Translate Locale · Localess - Contents');

    service.setPage('Localess - Translations');
    expect(setTitle).toHaveBeenLastCalledWith('42% Translate Locale · Localess - Translations');

    service.setActivity(undefined);
    expect(setTitle).toHaveBeenLastCalledWith('Localess - Translations');
  });
});
