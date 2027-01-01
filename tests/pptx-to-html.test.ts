import { describe, it, expect } from 'vitest';
import { convertPptxToHtml } from '../src/core/pptx-to-html';
import { convertPptxToMarkdown } from '../src/core/pptx-to-md';
import { convertHtmlToMarkdownFiles } from '../src/core/html-to-md';
import { buildPptx, body, para, run, title } from './pptx-fixture';

const TEMPLATE = '<title>{{TITLE}}</title><nav>{{NAV}}</nav><main>{{CONTENT}}</main>';
const picture = (relId: string, alt: string): string =>
  `<p:pic><p:nvPicPr><p:cNvPr id="4" name="Picture" descr="${alt}"/></p:nvPicPr><p:blipFill><a:blip r:embed="${relId}"/></p:blipFill></p:pic>`;

describe('convertPptxToHtml', () => {
  it('builds a section and a navigation link for each slide', async () => {
    const bytes = await buildPptx([
      { shapes: title('Version 2.0 &amp; *more*') + body(para(run('Point'))) },
      { shapes: title('Záver') },
    ]);
    const html = await convertPptxToHtml(bytes, 'Deck <1>', TEMPLATE);
    const doc = new DOMParser().parseFromString(html, 'text/html');

    expect(doc.title).toBe('Deck <1>');
    expect(Array.from(doc.querySelectorAll('nav a')).map((a) => a.textContent)).toEqual([
      'Version 2.0 & *more*',
      'Záver',
    ]);
    expect(doc.querySelectorAll('section.doc')).toHaveLength(2);
    expect(doc.querySelector('#doc-0 h1')?.textContent).toBe('Version 2.0 & *more*');
    expect(doc.querySelector('#doc-0 li')?.textContent).toBe('Point');
    expect(convertHtmlToMarkdownFiles(html)).toHaveLength(2);
  });

  it('embeds displayable images and falls back to alt text for others', async () => {
    const bytes = await buildPptx(
      [
        {
          shapes: picture('rId5', 'Logo [x]') + picture('rId6', 'Old drawing') + picture('rId5', ''),
          rels: [
            ['rId5', 'image', '../media/image1.png'],
            ['rId6', 'image', '../media/image2.emf'],
          ],
        },
      ],
      {
        'ppt/media/image1.png': new Uint8Array([1, 2, 3]),
        'ppt/media/image2.emf': new Uint8Array([4]),
      }
    );
    const html = await convertPptxToHtml(bytes, 'T', TEMPLATE);
    const images = Array.from(
      new DOMParser().parseFromString(html, 'text/html').querySelectorAll('img')
    );

    expect(images.map((i) => i.getAttribute('src'))).toEqual([
      'data:image/png;base64,AQID',
      'data:image/png;base64,AQID',
    ]);
    expect(images[0].alt).toBe('Logo [x]');
    expect(html).toContain('[Image: Old drawing]');
    // Markdown output stays free of image data
    expect(await convertPptxToMarkdown(bytes)).not.toContain('pptx-image');
  });

  it('does not let slide text inject HTML', async () => {
    const bytes = await buildPptx([
      { shapes: title('&lt;script&gt;x&lt;/script&gt;') + body(para(run('&lt;img src=x onerror=y&gt;'))) },
    ]);
    const doc = new DOMParser().parseFromString(
      await convertPptxToHtml(bytes, 'T', TEMPLATE),
      'text/html'
    );
    expect(doc.querySelector('script, img')).toBeNull();
  });
});
