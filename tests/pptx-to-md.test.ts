import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { convertPptxToMarkdown } from '../src/core/pptx-to-md';
import { splitMarkdown } from '../src/core/markdown';

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
  'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const rels = (...items: [id: string, type: string, target: string, external?: boolean][]): string =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
    .map(
      ([id, type, target, external]) =>
        `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`
    )
    .join('')}</Relationships>`;

const run = (text: string, rPr = ''): string => `<a:r>${rPr}<a:t>${text}</a:t></a:r>`;
const para = (content: string, pPr = ''): string => `<a:p>${pPr}${content}</a:p>`;
const shape = (content: string, ph = ''): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="1" name="s"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:txBody><a:bodyPr/>${content}</p:txBody></p:sp>`;
const title = (text: string): string => shape(para(run(text)), '<p:ph type="title"/>');
const body = (content: string): string => shape(content, '<p:ph idx="1"/>');

interface SlideSpec {
  shapes: string;
  rels?: Parameters<typeof rels>;
}

async function buildPptx(
  slides: SlideSpec[],
  extra: Record<string, string> = {}
): Promise<Uint8Array> {
  const zip = new JSZip();
  // Slide files are numbered in reverse, so tests fail if the order is taken from file names
  const fileNo = (i: number): number => slides.length - i;

  zip.file('_rels/.rels', rels(['rId1', 'officeDocument', 'ppt/presentation.xml']));
  zip.file(
    'ppt/presentation.xml',
    `<p:presentation ${NS}><p:sldIdLst>${slides
      .map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`)
      .join('')}</p:sldIdLst></p:presentation>`
  );
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    rels(
      ...slides.map(
        (_, i): [string, string, string] => [`rId${i + 1}`, 'slide', `slides/slide${fileNo(i)}.xml`]
      )
    )
  );
  slides.forEach((slide, i) => {
    zip.file(
      `ppt/slides/slide${fileNo(i)}.xml`,
      `<p:sld ${NS}><p:cSld><p:spTree>${slide.shapes}</p:spTree></p:cSld></p:sld>`
    );
    zip.file(
      `ppt/slides/_rels/slide${fileNo(i)}.xml.rels`,
      rels(['rIdL', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ...(slide.rels ?? []))
    );
  });
  zip.file(
    'ppt/slideLayouts/slideLayout1.xml',
    `<p:sldLayout ${NS}><p:cSld><p:spTree>${shape('', '<p:ph idx="1"/>')}</p:spTree></p:cSld></p:sldLayout>`
  );
  zip.file(
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    rels(['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml'])
  );
  zip.file(
    'ppt/slideMasters/slideMaster1.xml',
    `<p:sldMaster ${NS}><p:cSld><p:spTree/></p:cSld><p:txStyles><p:bodyStyle>
      <a:lvl1pPr><a:buChar char="•"/></a:lvl1pPr><a:lvl2pPr><a:buChar char="–"/></a:lvl2pPr>
    </p:bodyStyle></p:txStyles></p:sldMaster>`
  );
  for (const [path, content] of Object.entries(extra)) zip.file(path, content);

  return await zip.generateAsync({ type: 'uint8array' });
}

const convertOne = async (shapes: string, slideRels?: Parameters<typeof rels>): Promise<string> =>
  convertPptxToMarkdown(await buildPptx([{ shapes, rels: slideRels }]));

describe('convertPptxToMarkdown', () => {
  it('keeps presentation order and uses slide titles as headings', async () => {
    const bytes = await buildPptx([
      { shapes: title('Úvod') },
      { shapes: shape(para(run('No title here'))) },
      { shapes: title('Záver') },
    ]);
    const md = await convertPptxToMarkdown(bytes);

    expect(md).toBe('# Úvod\n\n# Slide 2\n\nNo title here\n\n# Záver\n');
    expect(splitMarkdown(md)).toHaveLength(3);
  });

  it('inherits bullets from the master and nests levels', async () => {
    const md = await convertOne(
      body(
        para(run('One')) +
          para(run('Nested'), '<a:pPr lvl="1"/>') +
          para(run('Two')) +
          para(run('Plain'), '<a:pPr><a:buNone/></a:pPr>')
      )
    );
    expect(md).toContain('- One\n    - Nested\n- Two\n\nPlain\n');
  });

  it('numbers ordered lists and continues after a nested list', async () => {
    const num = '<a:pPr><a:buAutoNum type="arabicPeriod" startAt="3"/></a:pPr>';
    const md = await convertOne(
      shape(
        para(run('A'), num) +
          para(run('sub'), '<a:pPr lvl="1"><a:buChar char="-"/></a:pPr>') +
          para(run('B'), num)
      )
    );
    expect(md).toContain('3. A\n    - sub\n4. B');
  });

  it('formats and joins runs, keeps links and drops unsafe ones', async () => {
    const bold = '<a:rPr b="1"/>';
    const link = (id: string): string => `<a:rPr><a:hlinkClick r:id="${id}"/></a:rPr>`;
    const md = await convertOne(
      shape(
        para(run('Im', bold) + run('portant: ', bold) + run('text ') + run('soft', '<a:rPr i="1"/>')) +
          para(run('site', link('rId8')) + run(' and ') + run('bad', link('rId9')))
      ),
      [
        ['rId8', 'hyperlink', 'https://example.com/a_(b)', true],
        ['rId9', 'hyperlink', 'javascript:alert(1)', true],
      ]
    );
    expect(md).toContain('**Important**: text *soft*');
    expect(md).toContain('[site](https://example.com/a_%28b%29) and bad');
    expect(md).not.toContain('javascript');
  });

  it('escapes text that looks like Markdown but leaves snake_case readable', async () => {
    const md = await convertOne(
      shape(
        para(run('# not heading')) +
          para(run('1. not list')) +
          para(run('a*b my_var_name &lt;div&gt;'))
      )
    );
    expect(md).toContain('\\# not heading');
    expect(md).toContain('1\\. not list');
    expect(md).toContain('a\\*b my_var_name \\<div>');
  });

  it('converts tables, including pipes and multi-line cells', async () => {
    const cell = (content: string): string => `<a:tc><a:txBody>${content}</a:txBody></a:tc>`;
    const md = await convertOne(
      `<p:graphicFrame><a:graphic><a:graphicData><a:tbl>
        <a:tr>${cell(para(run('H1')))}${cell(para(run('H2')))}</a:tr>
        <a:tr>${cell(para(run('a|b')))}${cell(para(run('x')) + para(run('y')))}</a:tr>
      </a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
    );
    expect(md).toContain('| H1 | H2 |\n| --- | --- |\n| a\\|b | x<br>y |');
  });

  it('converts chart data to a table', async () => {
    const pts = (...v: string[]): string =>
      v.map((x, i) => `<c:pt idx="${i}"><c:v>${x}</c:v></c:pt>`).join('');
    const bytes = await buildPptx(
      [
        {
          shapes: '<p:graphicFrame><a:graphic><a:graphicData><c:chart r:id="rId5"/></a:graphicData></a:graphic></p:graphicFrame>',
          rels: [['rId5', 'chart', '../charts/chart1.xml']],
        },
      ],
      {
        'ppt/charts/chart1.xml': `<c:chartSpace ${NS}><c:chart><c:plotArea><c:barChart><c:ser>
          <c:tx><c:strRef><c:strCache>${pts('Sales')}</c:strCache></c:strRef></c:tx>
          <c:cat><c:strRef><c:strCache>${pts('Q1', 'Q2')}</c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:numCache>${pts('10', '0.30000000000000004')}</c:numCache></c:numRef></c:val>
        </c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`,
      }
    );
    expect(await convertPptxToMarkdown(bytes)).toContain(
      '|  | Sales |\n| --- | --- |\n| Q1 | 10 |\n| Q2 | 0.3 |'
    );
  });

  it('reads grouped shapes and image alt text, skips slide numbers', async () => {
    const md = await convertOne(
      `<p:grpSp>${shape(para(run('Inside group')))}</p:grpSp>
       <p:pic><p:nvPicPr><p:cNvPr id="4" name="Picture" descr="Team photo"/></p:nvPicPr></p:pic>
       ${shape(para('<a:fld type="slidenum"><a:t>42</a:t></a:fld>'), '<p:ph type="sldNum"/>')}`
    );
    expect(md).toBe('# Slide 1\n\nInside group\n\n[Image: Team photo]\n');
  });

  it('adds speaker notes only when requested', async () => {
    const bytes = await buildPptx(
      [{ shapes: title('T'), rels: [['rId7', 'notesSlide', '../notesSlides/notesSlide1.xml']] }],
      {
        'ppt/notesSlides/notesSlide1.xml': `<p:notes ${NS}><p:cSld><p:spTree>${shape(
          para(run('Say hello')),
          '<p:ph type="body" idx="1"/>'
        )}</p:spTree></p:cSld></p:notes>`,
      }
    );
    expect(await convertPptxToMarkdown(bytes)).toBe('# T\n\n> **Notes:**\n>\n> Say hello\n');
    expect(await convertPptxToMarkdown(bytes, { includeNotes: false })).toBe('# T\n');
  });

  it('rejects unsupported files with a clear message', async () => {
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]);
    await expect(convertPptxToMarkdown(ole)).rejects.toThrow(/old \.ppt file or a password/);
    await expect(convertPptxToMarkdown(new Uint8Array([1, 2, 3]))).rejects.toThrow(/not a valid/);

    const otherZip = await new JSZip().file('a.txt', 'x').generateAsync({ type: 'uint8array' });
    await expect(convertPptxToMarkdown(otherZip)).rejects.toThrow(/not a valid/);
  });
});
