import JSZip from 'jszip';

export const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
  'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export const rels = (...items: [id: string, type: string, target: string, external?: boolean][]): string =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
    .map(
      ([id, type, target, external]) =>
        `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`
    )
    .join('')}</Relationships>`;

export const run = (text: string, rPr = ''): string => `<a:r>${rPr}<a:t>${text}</a:t></a:r>`;
export const para = (content: string, pPr = ''): string => `<a:p>${pPr}${content}</a:p>`;
export const shape = (content: string, ph = ''): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="1" name="s"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:txBody><a:bodyPr/>${content}</p:txBody></p:sp>`;
export const title = (text: string): string => shape(para(run(text)), '<p:ph type="title"/>');
export const body = (content: string): string => shape(content, '<p:ph idx="1"/>');

export interface SlideSpec {
  shapes: string;
  rels?: Parameters<typeof rels>;
}

export async function buildPptx(
  slides: SlideSpec[],
  extra: Record<string, string | Uint8Array> = {}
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
