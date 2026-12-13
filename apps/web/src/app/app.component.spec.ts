import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { UserStore } from '@core/stores/user.store';

import { AppComponent, SERVER_UNAVAILABLE_MESSAGE } from './app.component';

describe('AppComponent', () => {
  const unreachable = signal(false);
  let message: HTMLElement;

  beforeEach(() => {
    unreachable.set(false);
    // The loading screen of index.html.
    document.body.insertAdjacentHTML('beforeend', '<div id="ll-boot"><p class="message" hidden></p></div>');
    message = document.querySelector<HTMLElement>('#ll-boot .message')!;
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: UserStore, useValue: { unreachable } }],
    });
  });

  afterEach(() => document.getElementById('ll-boot')?.remove());

  it('says on the loading screen that the server is unavailable while the session check is retried', () => {
    TestBed.createComponent(AppComponent);
    TestBed.tick();
    expect(message.hidden).toBe(true);
    expect(message.textContent).toBe('');

    unreachable.set(true);
    TestBed.tick();
    expect(message.hidden).toBe(false);
    expect(message.textContent).toBe(SERVER_UNAVAILABLE_MESSAGE);

    // The server answered.
    unreachable.set(false);
    TestBed.tick();
    expect(message.hidden).toBe(true);
  });
});
