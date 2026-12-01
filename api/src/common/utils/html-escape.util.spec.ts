import { escapeHtml } from './html-escape.util';

describe('escapeHtml', () => {
  it('escapes all significant characters', () => {
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  });
  it('leaves safe text untouched', () => {
    expect(escapeHtml('123456')).toBe('123456');
  });
});
