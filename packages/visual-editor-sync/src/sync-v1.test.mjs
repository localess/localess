import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it, mock } from 'node:test';

import { Window } from 'happy-dom';

// Exercises the built artifact rather than the TypeScript source: `dist/sync-v1.js` is what the server
// serves to customer sites as /scripts/sync-v1.js. `pnpm test` in this package builds it first.
const SCRIPTS_DIRECTORY = fileURLToPath(new URL('../dist', import.meta.url));
const SYNC_SCRIPT = readFileSync(`${SCRIPTS_DIRECTORY}/sync-v1.js`, 'utf8');

/** The Localess deployment serving both the editor and the sync script. */
const LOCALESS_ORIGIN = 'https://localess.test';
const EVIL_ORIGIN = 'https://evil.test';

let windows = [];

afterEach(async () => {
  await Promise.all(windows.map(it => it.happyDOM.close()));
  windows = [];
});

/**
 * Loads the sync script into a fresh customer page framed by a fake Visual Editor.
 *
 * happy-dom has no `location.ancestorOrigins`, so unless `ancestorOrigins` is given this is the
 * Firefox code path. By default the script is loaded from `<LOCALESS_ORIGIN>/scripts/sync-v1.js`,
 * the way the SDK injects it; `inline: true` inlines it without a `src` instead.
 */
async function loadSync({ ancestorOrigins = undefined, inline = false, debug = undefined, sdk = undefined, body = '' } = {}) {
  const window = new Window({
    url: 'https://site.test/',
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
      fetch: { virtualServers: [{ url: `${LOCALESS_ORIGIN}/scripts/`, directory: SCRIPTS_DIRECTORY }] },
    },
  });
  windows.push(window);
  const parent = { postMessage: mock.fn() };
  Object.defineProperty(window, 'top', { configurable: true, get: () => parent });
  Object.defineProperty(window, 'parent', { configurable: true, get: () => parent });
  if (ancestorOrigins) {
    Object.defineProperty(window.location, 'ancestorOrigins', {
      configurable: true,
      value: { length: ancestorOrigins.length, item: i => ancestorOrigins[i] ?? null },
    });
  }
  const scrollIntoView = mock.fn();
  window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
  const log = mock.method(window.console, 'log', () => {});
  const info = mock.method(window.console, 'info', () => {});
  const warn = mock.method(window.console, 'warn', () => {});
  window.document.body.innerHTML = body;

  const script = window.document.createElement('script');
  if (debug !== undefined) script.setAttribute('data-debug', debug);
  if (sdk !== undefined) script.setAttribute('data-sdk', sdk);
  if (inline) {
    script.textContent = SYNC_SCRIPT;
  } else {
    script.src = `${LOCALESS_ORIGIN}/scripts/sync-v1.js`;
  }
  // Not `waitUntilComplete()`: that also waits out the script's 3s snackbar timers.
  const loaded = inline ? Promise.resolve() : new Promise(resolve => script.addEventListener('load', resolve));
  window.document.head.appendChild(script);
  await loaded;

  const fromEditor = (data, { origin = LOCALESS_ORIGIN, source = parent } = {}) =>
    window.dispatchEvent(new window.MessageEvent('message', { data, origin, source }));
  // Round-tripped through JSON: objects built inside the happy-dom realm fail deepStrictEqual against Node's.
  const posted = () =>
    parent.postMessage.mock.calls.map(call => ({ data: JSON.parse(JSON.stringify(call.arguments[0])), targetOrigin: call.arguments[1] }));
  const flush = () => new Promise(resolve => window.setTimeout(resolve, 0));
  const snackbars = () => [...window.document.querySelectorAll('.ll-snackbar')].map(it => it.textContent);
  return { window, sync: window.localess, fromEditor, posted, log, info, warn, flush, scrollIntoView, snackbars };
}

describe('sync-v1 handshake', () => {
  it('connects without location.ancestorOrigins (Firefox), using the script origin', async () => {
    const { sync, fromEditor, posted } = await loadSync();

    assert.deepEqual(posted(), [
      { data: { owner: 'LOCALESS', type: 'ping', protocol: 1, scriptOrigin: LOCALESS_ORIGIN }, targetOrigin: LOCALESS_ORIGIN },
    ]);
    fromEditor({ type: 'pong' });

    assert.equal(sync.inEditor, true);
  });

  it('prefers location.ancestorOrigins when it differs from the script origin (proxy, second domain)', async () => {
    const editorOrigin = 'https://cms.company.test';
    const { sync, fromEditor, posted } = await loadSync({ ancestorOrigins: [editorOrigin] });

    assert.deepEqual(posted(), [
      { data: { owner: 'LOCALESS', type: 'ping', protocol: 1, scriptOrigin: LOCALESS_ORIGIN }, targetOrigin: editorOrigin },
    ]);
    fromEditor({ type: 'pong' }, { origin: LOCALESS_ORIGIN });
    assert.equal(sync.inEditor, false);
    fromEditor({ type: 'pong' }, { origin: editorOrigin });

    assert.equal(sync.inEditor, true);
  });

  it('ignores a pong from an unexpected origin and warns once', async () => {
    const { sync, fromEditor, warn } = await loadSync();

    fromEditor({ type: 'pong' }, { origin: EVIL_ORIGIN });
    fromEditor({ type: 'pong' }, { origin: EVIL_ORIGIN });

    assert.equal(sync.inEditor, false);
    assert.equal(warn.mock.callCount(), 1);
    assert.match(warn.mock.calls[0].arguments.join(' '), new RegExp(`${EVIL_ORIGIN}.*${LOCALESS_ORIGIN}`));
  });

  it('ignores messages that do not come from the parent frame', async () => {
    const { sync, fromEditor } = await loadSync();

    fromEditor({ type: 'pong' }, { source: {} });

    assert.equal(sync.inEditor, false);
  });

  it('ignores editor events that arrive before the pong', async () => {
    const { sync, fromEditor } = await loadSync();
    const onSave = mock.fn();
    sync.on('save', onSave);

    fromEditor({ type: 'save', documentId: 'doc-1' });

    assert.equal(onSave.mock.callCount(), 0);
    assert.equal(sync.inEditor, false);
  });

  it('once connected, only delivers messages from the pinned origin', async () => {
    const { sync, fromEditor } = await loadSync();
    const onSave = mock.fn();
    sync.on('save', onSave);
    fromEditor({ type: 'pong' });

    fromEditor({ type: 'save', documentId: 'doc-1' }, { origin: EVIL_ORIGIN });
    fromEditor({ type: 'save', documentId: 'doc-1' }, { source: {} });
    fromEditor({ type: 'save', documentId: 'doc-1' });

    assert.equal(onSave.mock.callCount(), 1);
  });

  it('reports the SDK that loaded it in the ping', async () => {
    const { posted } = await loadSync({ sdk: '@localess/react@4.0.3' });

    assert.equal(posted()[0].data.sdk, '@localess/react@4.0.3');
  });

  it('withholds the SDK from a wildcard ping', async () => {
    const { posted } = await loadSync({ inline: true, sdk: '@localess/react@4.0.3' });

    assert.equal(posted()[0].data.sdk, undefined);
  });

  it('falls back to a wildcard ping and pins the first pong when no origin can be resolved', async () => {
    const editorOrigin = 'https://anywhere.test';
    const { sync, fromEditor, posted } = await loadSync({ inline: true });
    const onSave = mock.fn();
    sync.on('save', onSave);

    // Only the bare handshake goes to an unknown parent.
    assert.deepEqual(posted(), [{ data: { owner: 'LOCALESS', type: 'ping', protocol: 1 }, targetOrigin: '*' }]);
    fromEditor({ type: 'pong' }, { origin: editorOrigin });
    fromEditor({ type: 'save', documentId: 'doc-1' }, { origin: EVIL_ORIGIN });
    fromEditor({ type: 'save', documentId: 'doc-1' }, { origin: editorOrigin });

    assert.equal(sync.inEditor, true);
    assert.equal(onSave.mock.callCount(), 1);
  });
});

describe('sync-v1 outgoing messages', () => {
  const body = '<div data-ll-id="a" data-ll-schema="Hero"><h1 data-ll-field="title">Title</h1></div>';

  it('addresses schema and field events to the pinned origin, never to a wildcard', async () => {
    const { window, fromEditor, posted, flush } = await loadSync({ inline: true, body });
    const editorOrigin = 'https://anywhere.test';
    fromEditor({ type: 'pong' }, { origin: editorOrigin });
    await flush();

    const element = window.document.querySelector('[data-ll-id="a"]');
    const field = window.document.querySelector('[data-ll-field="title"]');
    element.click();
    element.dispatchEvent(new window.MouseEvent('mouseenter'));
    element.dispatchEvent(new window.MouseEvent('mouseleave'));
    field.click();

    const events = posted().slice(1);
    assert.deepEqual(
      events.map(it => it.data.type),
      ['blocks', 'selectSchema', 'hoverSchema', 'leaveSchema', 'selectSchema'],
    );
    assert.deepEqual(events.at(-1).data, { owner: 'LOCALESS', type: 'selectSchema', id: 'a', schema: 'Hero', field: 'title' });
    for (const event of events) {
      assert.equal(event.targetOrigin, editorOrigin);
    }
  });

  it('selects the innermost block or field clicked, before any handler of the page sees the click', async () => {
    const { window, fromEditor, posted, flush } = await loadSync({
      inline: true,
      body:
        '<div data-ll-id="a" data-ll-schema="Hero"><a href="/next" data-ll-field="link"><span>Link</span></a>' +
        '<section data-ll-field="cards"><div data-ll-id="b" data-ll-schema="Card"><p>Card</p></div></section></div>',
    });
    fromEditor({ type: 'pong' });
    await flush();
    const link = window.document.querySelector('a');
    const routerLink = mock.fn();
    link.addEventListener('click', routerLink);
    const documentHandler = mock.fn();
    window.document.addEventListener('click', documentHandler, true);

    const linkClick = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    window.document.querySelector('span').dispatchEvent(linkClick);
    window.document.querySelector('p').click();

    assert.equal(linkClick.defaultPrevented, true);
    assert.equal(routerLink.mock.callCount(), 0);
    assert.equal(documentHandler.mock.callCount(), 0);
    assert.deepEqual(
      posted()
        .filter(it => it.data.type === 'selectSchema')
        .map(it => it.data),
      [
        { owner: 'LOCALESS', type: 'selectSchema', id: 'a', schema: 'Hero', field: 'link' },
        { owner: 'LOCALESS', type: 'selectSchema', id: 'b', schema: 'Card' },
      ],
    );
  });

  it('selects a block on its first click, before a scan has hooked it', async () => {
    const { window, fromEditor, posted, flush } = await loadSync({ inline: true, body });
    fromEditor({ type: 'pong' });
    await flush();

    window.document.body.insertAdjacentHTML('beforeend', '<div data-ll-id="late" data-ll-schema="Card">Late</div>');
    window.document.querySelector('[data-ll-id="late"]').click();

    assert.deepEqual(posted().at(-1).data, { owner: 'LOCALESS', type: 'selectSchema', id: 'late', schema: 'Card' });
  });

  it('leaves clicks outside every block to the page, and every click before the handshake', async () => {
    const { window, fromEditor, flush } = await loadSync({
      body: '<nav><a href="/de" data-ll-field="orphan">DE</a></nav><div data-ll-id="a"><a href="/x">X</a></div>',
    });
    await flush();
    const before = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    window.document.querySelector('[data-ll-id="a"] a').dispatchEvent(before);
    fromEditor({ type: 'pong' });
    await flush();
    const outside = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    window.document.querySelector('nav a').dispatchEvent(outside);

    assert.equal(before.defaultPrevented, false);
    assert.equal(outside.defaultPrevented, false);
  });

  it('sends nothing but the ping before the handshake', async () => {
    const { window, posted, flush } = await loadSync({ body });
    await flush();

    window.document.querySelector('[data-ll-id="a"]').click();

    assert.deepEqual(
      posted().map(it => it.data.type),
      ['ping'],
    );
  });

  it('tells the connected editor when the page goes away', async () => {
    const { window, fromEditor, posted } = await loadSync();
    fromEditor({ type: 'pong' });

    window.dispatchEvent(new window.Event('pagehide'));

    assert.deepEqual(posted().at(-1), { data: { owner: 'LOCALESS', type: 'unload' }, targetOrigin: LOCALESS_ORIGIN });
  });

  it('does not announce unload to an editor it never connected to', async () => {
    const { window, posted } = await loadSync();

    window.dispatchEvent(new window.Event('pagehide'));

    assert.deepEqual(
      posted().map(it => it.data.type),
      ['ping'],
    );
  });
});

describe('sync-v1 blocks report', () => {
  const blocksPosted = posted =>
    posted()
      .filter(it => it.data.type === 'blocks')
      .map(it => it.data.ids);

  it('reports only the top-level blocks once connected', async () => {
    const body =
      '<header data-ll-id="nav"><a data-ll-id="nav-link"></a></header>' +
      '<main data-ll-id="page"><section data-ll-id="hero"><h1 data-ll-field="title"></h1></section></main>';
    const { fromEditor, posted, flush } = await loadSync({ body });
    await flush();
    assert.deepEqual(blocksPosted(posted), []);

    fromEditor({ type: 'pong' });

    assert.deepEqual(blocksPosted(posted), [['nav', 'page']]);
    assert.equal(posted().find(it => it.data.type === 'blocks').targetOrigin, LOCALESS_ORIGIN);
  });

  it('reports again only when the set of top-level blocks changes', async () => {
    const { window, fromEditor, posted, flush } = await loadSync({ body: '<main data-ll-id="page"></main>' });
    fromEditor({ type: 'pong' });

    const page = window.document.querySelector('[data-ll-id="page"]');
    page.appendChild(window.document.createElement('p'));
    page.appendChild(Object.assign(window.document.createElement('div'), { id: 'x' }));
    window.document.getElementById('x').setAttribute('data-ll-id', 'nested');
    await flush();
    await flush();
    const footer = window.document.createElement('footer');
    footer.setAttribute('data-ll-id', 'footer');
    window.document.body.appendChild(footer);
    await flush();
    await flush();

    assert.deepEqual(blocksPosted(posted), [['page'], ['page', 'footer']]);
  });

  it('reports an empty list for a page without editable blocks', async () => {
    const { fromEditor, posted } = await loadSync({ body: '<main>Plain page</main>' });

    fromEditor({ type: 'pong' });

    assert.deepEqual(blocksPosted(posted), [[]]);
  });
});

describe('sync-v1 enterSchema selection', () => {
  const body =
    '<main data-ll-id="root" data-ll-schema="Page"><div data-ll-id="a" data-ll-schema="Hero"></div><div data-ll-id="b" data-ll-schema="Card"></div></main>';

  async function connected() {
    const loaded = await loadSync({ body });
    loaded.fromEditor({ type: 'pong' });
    await loaded.flush();
    const selected = () => [...loaded.window.document.querySelectorAll('[data-ll-selected]')].map(it => it.getAttribute('data-ll-id'));
    const enter = (id, extra = {}) => loaded.fromEditor({ type: 'enterSchema', id, schema: 'Any', ...extra });
    return { ...loaded, selected, enter };
  }

  it('marks the entered schema and moves the mark to the next one', async () => {
    const { selected, enter } = await connected();

    enter('a');
    assert.deepEqual(selected(), ['a']);
    enter('b');
    assert.deepEqual(selected(), ['b']);
  });

  it('scrolls the entered schema into view only as far as needed', async () => {
    const { enter, scrollIntoView, window } = await connected();

    enter('a');

    assert.equal(scrollIntoView.mock.callCount(), 1);
    assert.equal(scrollIntoView.mock.calls[0].this, window.document.querySelector('[data-ll-id="a"]'));
    assert.deepEqual(JSON.parse(JSON.stringify(scrollIntoView.mock.calls[0].arguments[0])), { block: 'nearest', behavior: 'smooth' });
  });

  it('clears the mark when entering the root, instead of outlining the page', async () => {
    const { selected, enter, scrollIntoView } = await connected();
    enter('a');

    enter('root', { root: true });

    assert.deepEqual(selected(), []);
    assert.equal(scrollIntoView.mock.callCount(), 1);
  });

  it('clears the mark when the entered schema is not on the page', async () => {
    const { selected, enter } = await connected();
    enter('a');

    enter('missing');

    assert.deepEqual(selected(), []);
  });

  it('re-applies the mark after a re-render strips the attribute', async () => {
    const { selected, enter, window, flush } = await connected();
    enter('a');

    window.document.querySelector('[data-ll-id="a"]').removeAttribute('data-ll-selected');
    await flush();
    await flush();

    assert.deepEqual(selected(), ['a']);
  });

  it('re-applies the mark after the element is replaced by a new node with the same id', async () => {
    const { selected, enter, window, flush } = await connected();
    enter('a');

    const replacement = window.document.createElement('div');
    replacement.setAttribute('data-ll-id', 'a');
    window.document.querySelector('[data-ll-id="a"]').replaceWith(replacement);
    await flush();
    await flush();

    assert.deepEqual(selected(), ['a']);
    assert.equal(window.document.querySelector('[data-ll-selected]'), replacement);
  });
});

describe('sync-v1 hoverSchema highlight', () => {
  it('highlights the hovered block or field, scrolling to it only as far as needed', async () => {
    const body = '<main data-ll-id="a" data-ll-schema="Page"><p data-ll-field="title"></p></main>';
    const { window, fromEditor, flush, scrollIntoView } = await loadSync({ body });
    fromEditor({ type: 'pong' });
    await flush();

    fromEditor({ type: 'hoverSchema', id: 'a', schema: 'Page' });
    fromEditor({ type: 'hoverSchema', id: 'a', schema: 'Page', field: 'title' });

    assert.deepEqual(
      [...window.document.querySelectorAll('.ll-hover-highlight')].map(it => it.tagName),
      ['P'],
    );
    assert.deepEqual(
      scrollIntoView.mock.calls.map(it => [it.this.tagName, it.arguments[0].block]),
      [
        ['MAIN', 'nearest'],
        ['P', 'nearest'],
      ],
    );
  });
});

describe('sync-v1 debug mode', () => {
  it('is quiet by default: no snackbars, no logs, one info line on connect', async () => {
    const { sync, fromEditor, log, info, snackbars } = await loadSync();
    sync.on('save', () => {});

    fromEditor({ type: 'pong' });
    fromEditor({ type: 'input', documentId: 'doc-1', data: { title: 'Hello' } });

    assert.deepEqual(snackbars(), []);
    assert.equal(log.mock.callCount(), 0);
    assert.equal(info.mock.callCount(), 1);
    assert.match(info.mock.calls[0].arguments.join(' '), new RegExp(`Sync connected to Visual Editor \\(${LOCALESS_ORIGIN}\\)`));
  });

  it('is quiet with data-debug="false"', async () => {
    const { fromEditor, log, snackbars } = await loadSync({ debug: 'false' });

    fromEditor({ type: 'pong' });

    assert.deepEqual(snackbars(), []);
    assert.equal(log.mock.callCount(), 0);
  });

  for (const debug of ['', 'true']) {
    it(`shows the initialized and connected snackbars and logs everything else with data-debug="${debug}"`, async () => {
      const { sync, fromEditor, log, info, snackbars } = await loadSync({ debug });
      sync.on('save', () => {});

      fromEditor({ type: 'pong' });
      fromEditor({ type: 'input', documentId: 'doc-1', data: { title: 'Hello' } });

      assert.deepEqual(snackbars(), ['Localess: Sync initialized.', 'Localess: Sync connected to Visual Editor.']);
      const logged = log.mock.calls.map(call => call.arguments.join(' '));
      assert.ok(logged.some(it => it.includes('Sync event added [save]')));
      assert.ok(logged.some(it => it.includes('EditorToSyncEvent')));
      assert.ok(logged.some(it => it.includes('SyncToEditorEvent')));
      assert.equal(info.mock.callCount(), 1);
    });
  }
});

describe('sync-v1 subscriptions', () => {
  async function connected() {
    const loaded = await loadSync();
    loaded.fromEditor({ type: 'pong' });
    return loaded;
  }

  it('on() returns a function that removes the subscription', async () => {
    const { sync, fromEditor } = await connected();
    const onSave = mock.fn();

    const unsubscribe = sync.on('save', onSave);
    fromEditor({ type: 'save', documentId: 'doc-1' });
    unsubscribe();
    fromEditor({ type: 'save', documentId: 'doc-1' });

    assert.equal(onSave.mock.callCount(), 1);
  });

  it('passes documentId through to subscribers unchanged', async () => {
    const { sync, fromEditor } = await connected();
    const onChange = mock.fn();
    const onSave = mock.fn();
    sync.onChange(onChange);
    sync.on('save', onSave);

    fromEditor({ type: 'input', documentId: 'doc-1', data: { a: 1 } });
    fromEditor({ type: 'save', documentId: 'doc-1' });

    assert.deepEqual(JSON.parse(JSON.stringify(onChange.mock.calls[0].arguments[0])), {
      type: 'input',
      documentId: 'doc-1',
      data: { a: 1 },
    });
    assert.equal(onSave.mock.calls[0].arguments[0].documentId, 'doc-1');
  });

  it('onChange() returns a function that removes both input and change', async () => {
    const { sync, fromEditor } = await connected();
    const onChange = mock.fn();

    const unsubscribe = sync.onChange(onChange);
    fromEditor({ type: 'input', documentId: 'doc-1', data: { a: 1 } });
    unsubscribe();
    fromEditor({ type: 'input', documentId: 'doc-1', data: { a: 2 } });
    fromEditor({ type: 'change', documentId: 'doc-1', data: { a: 3 } });

    assert.equal(onChange.mock.callCount(), 1);
  });

  it('off() removes a callback from every listed event', async () => {
    const { sync, fromEditor } = await connected();
    const callback = mock.fn();

    sync.on(['save', 'publish'], callback);
    sync.off(['save', 'publish'], callback);
    fromEditor({ type: 'save', documentId: 'doc-1' });
    fromEditor({ type: 'publish', documentId: 'doc-1' });

    assert.equal(callback.mock.callCount(), 0);
  });

  it('off() leaves other callbacks for the same event in place', async () => {
    const { sync, fromEditor } = await connected();
    const removed = mock.fn();
    const kept = mock.fn();

    sync.on('save', removed);
    sync.on('save', kept);
    sync.off('save', removed);
    fromEditor({ type: 'save', documentId: 'doc-1' });

    assert.equal(removed.mock.callCount(), 0);
    assert.equal(kept.mock.callCount(), 1);
  });

  it('a callback unsubscribing itself does not make the next one get skipped', async () => {
    const { sync, fromEditor } = await connected();
    const second = mock.fn();
    const unsubscribe = sync.on('save', () => unsubscribe());
    sync.on('save', second);

    fromEditor({ type: 'save', documentId: 'doc-1' });

    assert.equal(second.mock.callCount(), 1);
  });
});

describe('sync-v1 block toolbar', () => {
  const body =
    '<main data-ll-id="root" data-ll-schema="Page">' +
    '<div data-ll-id="hero" data-ll-schema="Hero"></div>' +
    '<div data-ll-id="a" data-ll-schema="Card"></div><div data-ll-id="b" data-ll-schema="Card"></div>' +
    '</main>';
  // The edited document, as the editor sends it in `change`: `hero` is a single field, `body` a list.
  const page = (ids = ['a', 'b']) => ({
    _id: 'root',
    schema: 'Page',
    hero: { _id: 'hero', schema: 'Hero', image: { kind: 'asset', uri: 'x.png' } },
    body: ids.map(id => ({ _id: id, schema: 'Card' })),
  });

  async function connected({ document = page() } = {}) {
    const loaded = await loadSync({ body });
    loaded.fromEditor({ type: 'pong' });
    await loaded.flush();
    // happy-dom does no layout, so the blocks get a box in view.
    loaded.window.HTMLElement.prototype.getBoundingClientRect = () => ({
      top: 100,
      bottom: 300,
      left: 0,
      right: 400,
      width: 400,
      height: 200,
    });
    const change = data => loaded.fromEditor({ type: 'change', documentId: 'doc-1', data });
    if (document) change(document);
    const enter = (id, extra = {}) => loaded.fromEditor({ type: 'enterSchema', id, schema: 'Card', ...extra });
    const host = () => loaded.window.document.querySelector('localess-toolbar');
    const buttons = () => [...(host()?.shadowRoot.querySelectorAll('button') ?? [])];
    const visibleActions = () => (host()?.style.display === 'block' ? buttons().map(it => it.dataset.action) : []);
    const click = action =>
      buttons()
        .find(it => it.dataset.action === action)
        .click();
    const actionsSent = () =>
      loaded
        .posted()
        .filter(it => it.data.type === 'blockAction')
        .map(it => it.data);
    return { ...loaded, change, enter, host, buttons, visibleActions, click, actionsSent };
  }

  it('offers moves, duplicate and delete for a block in a list, by its position', async () => {
    const { enter, visibleActions } = await connected();

    enter('a');
    assert.deepEqual(visibleActions(), ['moveDown', 'duplicate', 'remove']);
    enter('b');
    assert.deepEqual(visibleActions(), ['moveUp', 'duplicate', 'remove']);
  });

  it('offers only delete for a block in a single field', async () => {
    const { enter, visibleActions } = await connected();

    enter('hero');

    assert.deepEqual(visibleActions(), ['remove']);
  });

  it('shows no toolbar for the root, a block missing from the document, or before a document arrives', async () => {
    const { enter, visibleActions, change } = await connected({ document: null });

    enter('a');
    assert.deepEqual(visibleActions(), []);
    change(page(['b']));
    assert.deepEqual(visibleActions(), []);
    enter('root', { root: true });
    assert.deepEqual(visibleActions(), []);
  });

  it('shows no toolbar while the user can only read the document', async () => {
    const { enter, change, visibleActions } = await connected();

    enter('a', { readOnly: true });
    assert.deepEqual(visibleActions(), []);
    change(page(['b', 'a']));
    assert.deepEqual(visibleActions(), []);
    // The role changed while the editor was open.
    enter('b');
    assert.deepEqual(visibleActions(), ['moveDown', 'duplicate', 'remove']);
  });

  it('follows the document the editor sends after an action, without scrolling to the block again', async () => {
    const { enter, change, visibleActions, scrollIntoView } = await connected();
    enter('a');
    const scrolls = scrollIntoView.mock.callCount();

    change(page(['b', 'a']));

    assert.deepEqual(visibleActions(), ['moveUp', 'duplicate', 'remove']);
    assert.equal(scrollIntoView.mock.callCount(), scrolls);
  });

  /** Counts the scrolls to `id` from now on, and re-renders the page's blocks as a framework does. */
  function following({ window, scrollIntoView, flush }) {
    const before = scrollIntoView.mock.callCount();
    const block = id => window.document.querySelector(`[data-ll-id="${id}"]`);
    return {
      scrolled: () => scrollIntoView.mock.calls.slice(before).map(it => [it.this.getAttribute('data-ll-id'), it.arguments[0].block]),
      moveToEnd: async id => {
        block('root').append(block(id));
        await flush();
        await flush();
      },
      changePage: async () => {
        window.document.body.append(window.document.createElement('aside'));
        await flush();
        await flush();
      },
    };
  }

  it('scrolls to a moved block once it moved, whatever else changes on the page before', async () => {
    const loaded = await connected();
    loaded.enter('a');
    await loaded.flush();
    const { scrolled, moveToEnd, changePage } = following(loaded);

    loaded.click('moveDown');
    await changePage();
    assert.deepEqual(scrolled(), []);
    loaded.change(page(['b', 'a']));
    await changePage();
    assert.deepEqual(scrolled(), []);
    await moveToEnd('a');
    assert.deepEqual(scrolled(), [['a', 'nearest']]);
    await moveToEnd('b');
    assert.deepEqual(scrolled(), [['a', 'nearest']]);
  });

  it('does not scroll for a move once another block is selected', async () => {
    const loaded = await connected();
    loaded.enter('a');
    loaded.click('moveDown');
    loaded.enter('b');
    await loaded.flush();
    const { scrolled, moveToEnd } = following(loaded);

    await moveToEnd('a');

    assert.deepEqual(scrolled(), []);
  });

  it('sends the clicked action for the selected block, without selecting anything', async () => {
    const { enter, click, actionsSent, posted } = await connected();
    enter('b');

    click('moveUp');

    assert.deepEqual(actionsSent(), [{ owner: 'LOCALESS', type: 'blockAction', id: 'b', action: 'moveUp' }]);
    assert.equal(posted().filter(it => it.data.type === 'selectSchema').length, 0);
  });

  it('sends exactly one blockAction for every action it offers, in every position', async () => {
    const cases = [
      ['a', 'moveDown'],
      ['a', 'duplicate'],
      ['a', 'remove'],
      ['b', 'moveUp'],
      ['b', 'duplicate'],
      ['b', 'remove'],
      ['hero', 'remove'],
    ];
    for (const [id, action] of cases) {
      const { enter, click, actionsSent, posted, visibleActions } = await connected();
      enter(id);
      assert.ok(visibleActions().includes(action), `${id} offers ${action}`);

      click(action);
      if (action === 'remove') click(action);

      assert.deepEqual(actionsSent(), [{ owner: 'LOCALESS', type: 'blockAction', id, action }], `${action} on ${id}`);
      assert.equal(posted().filter(it => it.data.type === 'selectSchema').length, 0, `selections by ${action} on ${id}`);
    }
  });

  it('asks for a second click before deleting', async () => {
    const { enter, click, actionsSent, buttons } = await connected();
    enter('a');

    click('remove');
    assert.deepEqual(actionsSent(), []);
    assert.match(buttons().find(it => it.dataset.action === 'remove').textContent, /Delete\?/);

    click('remove');
    assert.deepEqual(actionsSent(), [{ owner: 'LOCALESS', type: 'blockAction', id: 'a', action: 'remove' }]);
  });

  it('drops a pending delete confirmation when the selection changes', async () => {
    const { enter, click, actionsSent } = await connected();
    enter('a');
    click('remove');

    enter('b');
    click('remove');

    assert.deepEqual(actionsSent(), []);
  });

  it('hides the toolbar when the block scrolls out of view', async () => {
    const { enter, visibleActions, window } = await connected();
    enter('a');
    assert.deepEqual(visibleActions(), ['moveDown', 'duplicate', 'remove']);

    window.HTMLElement.prototype.getBoundingClientRect = () => ({ top: -500, bottom: -300, left: 0, right: 400, width: 400, height: 200 });
    window.dispatchEvent(new window.Event('scroll'));
    await new Promise(resolve => window.requestAnimationFrame(resolve));
    await new Promise(resolve => window.requestAnimationFrame(resolve));

    assert.deepEqual(visibleActions(), []);
  });
});
