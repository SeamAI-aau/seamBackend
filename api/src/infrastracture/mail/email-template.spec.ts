import { buildBrandedEmailHtml } from './email-template';

describe('buildBrandedEmailHtml', () => {
  it('renders minimal email with defaults and escapes values', () => {
    const html = buildBrandedEmailHtml({ appName: 'A<b>&"', greeting: 'Hi <x>', body: 'line1\nline2\n\n\npara2 <script>' });
    expect(html).toContain('A&lt;b&gt;&amp;&quot;');
    expect(html).toContain('Hi &lt;x&gt;');
    expect(html).toContain('line1<br />line2');
    expect(html).toContain('para2 &lt;script&gt;');
    expect(html).toContain('If you did not request this');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<h1');
    expect(html).not.toContain('<a href');
  });
  it('renders logo, headline, action, raw html and footer note', () => {
    const html = buildBrandedEmailHtml({
      appName: 'Seam',
      logoUrl: 'https://x/logo.png?a=1&b=2',
      greeting: 'Hi',
      headline: 'Head',
      body: 'b',
      rawHtmlInsert: '<b id="raw">raw</b>',
      action: { label: 'Go "now"', href: 'https://x/?a=1&b=2' },
      footerNote: 'custom note',
    });
    expect(html).toContain('<img src="https://x/logo.png?a=1&amp;b=2"');
    expect(html).toContain('>Head</h1>');
    expect(html).toContain('href="https://x/?a=1&amp;b=2"');
    expect(html).toContain('Go &quot;now&quot;');
    expect(html).toContain('<b id="raw">raw</b>');
    expect(html).toContain('custom note');
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
  });
});
