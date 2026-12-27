import { highlightPlaceholders } from './highlight-placeholders';

describe('highlightPlaceholders', () => {
  it('shows markup in a value as text, never as HTML', () => {
    expect(highlightPlaceholders('<iframe src="https://evil.example"></iframe>')).toBe(
      '&lt;iframe src=&quot;https://evil.example&quot;&gt;&lt;/iframe&gt;',
    );
    expect(highlightPlaceholders(`<img src=x onerror='alert(1)'>`)).toBe('&lt;img src=x onerror=&#39;alert(1)&#39;&gt;');
  });

  it('escapes an ampersand once, so entities in a value stay as typed', () => {
    expect(highlightPlaceholders('Tom &amp; Jerry & co')).toBe('Tom &amp;amp; Jerry &amp; co');
  });

  it('still marks placeholders, escaping what is inside them', () => {
    expect(highlightPlaceholders('Hi {{name}} <b>{{a<b}}</b>')).toBe(
      'Hi <mark class="bg-yellow-100 dark:bg-yellow-300">{{name}}</mark> &lt;b&gt;' +
        '<mark class="bg-yellow-100 dark:bg-yellow-300">{{a&lt;b}}</mark>&lt;/b&gt;',
    );
  });

  it('doubles a trailing newline and keeps an empty value empty', () => {
    expect(highlightPlaceholders('Hello\n')).toBe('Hello\n\n');
    expect(highlightPlaceholders('')).toBe('');
  });
});
