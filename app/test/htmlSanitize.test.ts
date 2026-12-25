// @vitest-environment jsdom
// HTML sanitization (Markdown, GitHub PR HTML) and ProseMirror DOM parsing/serialization hardening.
import createDOMPurify from 'dompurify';
import { Marked } from 'marked';
import { DOMParser, DOMSerializer } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { schema } from '../src/lib/editor/schema.ts';
import { createRender } from '../src/lib/markdownRender.ts';
import { cleanPrHtml, loadPrHtml } from '../src/lib/prHtml.ts';

describe('markdownRender sanitization', () => {
  const render = createRender(Marked, createDOMPurify(window), () => null);

  it('strips SVG links, SVG external images, MathML, and audio/video tags', () => {
    const html = render(
      '<svg><a href="https://evil.example"><text>click</text></a></svg>\n\n' +
        '<svg><image href="https://evil.example/a.png"/></svg>\n\n' +
        '<svg><feImage href="https://evil.example/fe.png"/></svg>\n\n' +
        '<math><mi>x</mi></math>\n\n' +
        '<audio autoplay src="https://evil.example/a.mp3"></audio>\n\n' +
        '<video autoplay src="https://evil.example/v.mp4"><source src="https://evil.example/v.mp4"></video>',
    );
    expect(html).not.toMatch(/<svg|<image|<feimage|<math|<audio|<video|<source|evil\.example/i);
  });

  it('keeps legitimate Markdown HTML and hardens links, images, and checkboxes', () => {
    const html = render(
      '> [!AGENT] Agent details\n> - [ ] open task\n\n' +
        '[ext](https://example.com) ![pic](https://example.com/a.png) <kbd>K</kbd>',
    );
    expect(html).toContain('<details class="callout callout-agent">');
    expect(html).toContain('<summary class="callout-title">');
    expect(html).toContain('<input disabled="" type="checkbox">');
    expect(html).toContain('<kbd>K</kbd>');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('referrerpolicy="no-referrer"');
  });
});

describe('prHtml sanitization', () => {
  it('strips SVG, MathML, audio, and video poster while preserving playable video and HTML', async () => {
    await loadPrHtml();
    const bad = cleanPrHtml(
      '<svg><a href="https://evil.example"><text>click</text></a></svg>' +
        '<svg><image href="https://evil.example/a.png"/></svg>' +
        '<math><mi>x</mi></math>' +
        '<audio autoplay src="https://evil.example/a.mp3"></audio>',
    )!;
    expect(bad).not.toMatch(/<svg|<image|<math|<audio|evil\.example/i);

    const media = cleanPrHtml(
      '<video autoplay poster="https://evil.example/p.png" src="/ghmedia/k/0"><source src="/ghmedia/k/0" type="video/mp4"></video>' +
        '<a href="https://example.com">ext</a>' +
        '<a href="#fn1" target="_top">fn</a>' +
        '<img src="https://example.com/a.png" width="100">' +
        '<details><summary>More</summary><p>text</p></details>',
    )!;
    expect(media).toContain('<video');
    expect(media).toContain('<source');
    expect(media).toContain('controls=""');
    expect(media).toContain('preload="metadata"');
    expect(media).toContain('playsinline=""');
    expect(media).not.toMatch(/autoplay|poster|evil\.example/i);
    expect(media).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">ext</a>');
    expect(media).toContain('<a href="#fn1">fn</a>');
    expect(media).toContain('referrerpolicy="no-referrer"');
    expect(media).toContain('<details><summary>More</summary><p>text</p></details>');
  });
});

describe('RichEditor schema DOM sanitization', () => {
  const parser = DOMParser.fromSchema(schema);
  const serializer = DOMSerializer.fromSchema(schema);

  const parseAndSerialize = (html: string) => {
    const input = document.createElement('div');
    input.innerHTML = html;
    const doc = parser.parse(input);
    const out = document.createElement('div');
    out.append(serializer.serializeFragment(doc.content));
    return { doc, out, html: out.innerHTML };
  };

  it('drops injected CSS in table cell align while keeping left, center, and right', () => {
    const { out, html } = parseAndSerialize(
      '<table><tbody><tr>' +
        '<td align="left; background-image: url(https://evil.example)">bad</td>' +
        '<td align="LEFT">l</td>' +
        '<td style="text-align: center">c</td>' +
        '<td align="right">r</td>' +
        '</tr></tbody></table>',
    );
    expect(html).not.toMatch(/background-image|evil\.example/i);
    const cells = [...out.querySelectorAll('td')];
    expect(cells[0]!.getAttribute('style')).toBeNull();
    expect(cells[1]!.getAttribute('style')).toBe('text-align: left;');
    expect(cells[2]!.getAttribute('style')).toBe('text-align: center;');
    expect(cells[3]!.getAttribute('style')).toBe('text-align: right;');

    // Direct node attrs (defense-in-depth in setDOMAttr)
    const malicious = schema.nodes.table.create(null, [
      schema.nodes.table_row.create(null, [
        schema.nodes.table_cell.create({ align: 'left; background-image: url(https://evil.example)' }, schema.text('x')),
      ]),
    ]);
    const box = document.createElement('div');
    box.append(serializer.serializeNode(malicious));
    expect(box.querySelector('td')!.getAttribute('style')).toBeNull();
    expect(box.innerHTML).not.toContain('background-image');
  });

  it('neutralizes unsafe link hrefs in parseDOM and toDOM while keeping safe links', () => {
    const { out, html } = parseAndSerialize(
      '<p>' +
        '<a href="javascript:alert(1)">js</a> ' +
        '<a href="data:text/html,<script>alert(1)</script>">data</a> ' +
        '<a href="//evil.example/x">proto</a> ' +
        '<a href="https://example.com">https</a> ' +
        '<a href="mailto:user@example.com">mail</a> ' +
        '<a href="/issue/SELF-1">rel</a> ' +
        '<a href="#section">frag</a>' +
        '</p>',
    );
    expect(html).not.toMatch(/javascript:|data:text\/html|evil\.example/i);
    const hrefs = [...out.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['https://example.com', 'mailto:user@example.com', '/issue/SELF-1', '#section']);
    expect(out.textContent).toContain('js');
    expect(out.textContent).toContain('data');

    // Direct mark serialization (defense-in-depth in toDOM)
    const badDoc = schema.nodes.doc.create(
      null,
      schema.nodes.paragraph.create(null, schema.text('click', [schema.marks.link.create({ href: 'javascript:alert(1)' })])),
    );
    const box = document.createElement('div');
    box.append(serializer.serializeFragment(badDoc.content));
    expect(box.querySelector('a')).toBeNull();
    expect(box.innerHTML).not.toContain('javascript:');
    expect(box.textContent).toBe('click');
  });
});
