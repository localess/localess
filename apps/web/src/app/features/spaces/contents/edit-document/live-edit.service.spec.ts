import { TestBed } from '@angular/core/testing';
import { ContentService } from '@core/services/content.service';
import { ContentData, ContentResolved } from '@localess/shared';
import { Subject } from 'rxjs';
import { vi } from 'vitest';

import { LiveEditEvent } from './edit-document.model';
import { LiveEditService } from './live-edit.service';

describe('LiveEditService', () => {
  const NOTHING: ContentResolved = { assets: {}, links: {}, references: {} };
  const about = { id: 'about', name: 'About' } as unknown as ContentResolved['links'][string];
  const pricing = { id: 'pricing', name: 'Pricing' } as unknown as ContentResolved['links'][string];

  function setup() {
    const requests: Subject<ContentResolved>[] = [];
    const resolve = vi.fn(() => {
      const request = new Subject<ContentResolved>();
      requests.push(request);
      return request;
    });
    TestBed.configureTestingModule({ providers: [LiveEditService, { provide: ContentService, useValue: { resolve } }] });
    const service = TestBed.inject(LiveEditService);
    const sent: LiveEditEvent[] = [];
    const edit = (values: Record<string, unknown>, type: 'input' | 'change' = 'input', locale = 'en') =>
      service.send({
        spaceId: 's1',
        locale,
        event: { type, documentId: 'doc1', data: { _id: 'root', _schema: 'page', ...values } as ContentData },
        send: event => sent.push(event),
      });
    const answer = (found: Partial<ContentResolved>) => {
      const request = requests.at(-1)!;
      request.next({ ...NOTHING, ...found });
      request.complete();
    };
    return { service, resolve, requests, sent, edit, answer };
  }

  const linkTo = (uri: string) => ({ kind: 'link', type: 'content', target: '_self', uri });

  afterEach(() => vi.useRealTimers());

  it('sends an edit that points to nothing at once, with empty lists and no request', () => {
    const { resolve, sent, edit } = setup();
    edit({ title: 'A' });
    expect(sent).toEqual([{ type: 'input', documentId: 'doc1', data: { _id: 'root', _schema: 'page', title: 'A' }, ...NOTHING }]);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('holds an edit until what it points to is read, then asks no more for the same ids', () => {
    const { resolve, sent, edit, answer } = setup();
    edit({ cta: linkTo('about'), image: { kind: 'asset', uri: 'a1' }, author: { kind: 'reference', uri: 'r1' } });
    expect(sent).toEqual([]);
    expect(resolve).toHaveBeenCalledExactlyOnceWith('s1', { locale: 'en', links: ['about'], assets: ['a1'], references: ['r1'] });

    // `a1` was deleted: asked for once, and simply not there.
    answer({ links: { about } });
    expect(sent.at(-1)).toMatchObject({ links: { about }, assets: {}, references: {} });

    edit({ cta: linkTo('about'), image: { kind: 'asset', uri: 'a1' }, title: 'Typed' });
    expect(sent).toHaveLength(2);
    expect(sent.at(-1)).toMatchObject({ data: { title: 'Typed' }, links: { about } });
    expect(resolve).toHaveBeenCalledOnce();
  });

  it('asks only for the new id, and sends only what the data still points to', () => {
    const { resolve, sent, edit, answer } = setup();
    edit({ cta: linkTo('about') });
    answer({ links: { about } });
    edit({ cta: linkTo('pricing') });
    expect(resolve).toHaveBeenLastCalledWith('s1', { locale: 'en', links: ['pricing'], assets: [], references: [] });
    answer({ links: { pricing } });
    expect(sent.at(-1)!.links).toEqual({ pricing });
  });

  it('sends only the latest of the edits held, as a change when one of them was, after reading what it points to', () => {
    const { resolve, sent, edit, answer } = setup();
    edit({ cta: linkTo('about') }, 'change');
    edit({ cta: linkTo('about'), title: 'T' });
    edit({ cta: linkTo('pricing'), title: 'Typed' });
    expect(resolve).toHaveBeenCalledOnce();

    answer({ links: { about } });
    expect(sent).toEqual([]);
    expect(resolve).toHaveBeenCalledTimes(2);
    answer({ links: { pricing } });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'change', data: { title: 'Typed' }, links: { pricing } });
  });

  it('sends the edit without the lists when they cannot be read, and asks again with the next one', () => {
    const { resolve, requests, sent, edit, answer } = setup();
    edit({ cta: linkTo('about') });
    requests[0].error(new Error('offline'));
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty('links');

    edit({ cta: linkTo('about') });
    expect(resolve).toHaveBeenCalledTimes(2);
    answer({ links: { about } });
    expect(sent.at(-1)!.links).toEqual({ about });
  });

  it('does not hold an edit for longer than 3 seconds', () => {
    vi.useFakeTimers();
    const { sent, edit } = setup();
    edit({ cta: linkTo('about') });
    vi.advanceTimersByTime(2999);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty('links');
  });

  it('reads everything again in another locale, dropping the answer of the previous one', () => {
    const { resolve, requests, sent, edit, answer } = setup();
    edit({ author: { kind: 'reference', uri: 'r1' } });
    edit({ author: { kind: 'reference', uri: 'r1' } }, 'input', 'de');
    expect(requests[0].observed).toBe(false);
    expect(resolve).toHaveBeenLastCalledWith('s1', { locale: 'de', links: [], assets: [], references: ['r1'] });
    answer({});
    expect(sent).toHaveLength(1);
  });

  it('forget() reads everything again, and still sends the edit it holds', () => {
    const { service, resolve, sent, edit, answer } = setup();
    edit({ cta: linkTo('about') });
    service.forget();
    expect(resolve).toHaveBeenCalledTimes(2);
    answer({ links: { about } });
    expect(sent).toHaveLength(1);

    service.forget();
    expect(resolve).toHaveBeenCalledTimes(2);
    edit({ cta: linkTo('about') });
    expect(resolve).toHaveBeenCalledTimes(3);
  });
});
