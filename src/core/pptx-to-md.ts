import JSZip from 'jszip';

export interface PptxToMarkdownOptions {
  /** Append speaker notes as a blockquote under each slide. Defaults to true. */
  includeNotes?: boolean;
}

export interface PptxReadOptions extends PptxToMarkdownOptions {
  /** Collect images and reference them as `![alt](pptx-image-N)`. Defaults to alt text only. */
  includeImages?: boolean;
}

export interface PptxSlide {
  title: string;
  markdown: string;
}

export interface PptxContent {
  slides: PptxSlide[];
  /** Data URIs, the index matches N in `pptx-image-N`. */
  images: string[];
}

interface Relationship {
  type: string;
  target: string;
  external: boolean;
}

interface Part {
  path: string;
  root: Element;
  rels: Map<string, Relationship>;
}

interface SlideContext {
  pkg: PptxPackage;
  slide: Part;
  layout: Part | null;
  master: Part | null;
  images: ImageCollector | null;
}

type Bullet = 'ul' | 'ol' | 'none';

interface TextRun {
  text: string;
  bold: boolean;
  italic: boolean;
  href: string;
}

// Placeholders that repeat on every slide and carry no content of their own
const SKIPPED_PLACEHOLDERS = new Set(['sldNum', 'dt', 'ftr', 'hdr']);
const TITLE_PLACEHOLDERS = new Set(['title', 'ctrTitle']);

// Formats that browsers can display. EMF, WMF and TIFF are not among them.
const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  bmp: 'image/bmp',
};

// Elements are matched by local name, because transitional and strict OOXML use different namespaces.

function childrenOf(el: Element | null | undefined, name?: string): Element[] {
  if (!el) return [];
  const all = Array.from(el.children);
  return name ? all.filter((c) => c.localName === name) : all;
}

function childOf(el: Element | null | undefined, ...path: string[]): Element | null {
  let current: Element | null = el ?? null;
  for (const name of path) {
    current = childrenOf(current, name)[0] ?? null;
  }
  return current;
}

function descendants(el: Element | null | undefined, name: string): Element[] {
  return el ? Array.from(el.getElementsByTagNameNS('*', name)) : [];
}

/** Reads a relationship attribute such as r:id, ignoring a plain attribute with the same name. */
function relAttr(el: Element | null | undefined, name: string): string {
  if (!el) return '';
  return Array.from(el.attributes).find((a) => a.prefix && a.localName === name)?.value ?? '';
}

function isOn(value: string | null | undefined): boolean {
  return value === '1' || value === 'true';
}

function resolvePath(basePath: string, target: string): string {
  const segments = target.startsWith('/') ? [] : basePath.split('/').slice(0, -1);
  for (const segment of target.split('/')) {
    if (segment === '..') segments.pop();
    else if (segment && segment !== '.') segments.push(segment);
  }
  return segments.join('/');
}

class PptxPackage {
  private readonly cache = new Map<string, Promise<Part | null>>();

  private constructor(private readonly zip: JSZip) {}

  static async open(bytes: Uint8Array): Promise<PptxPackage> {
    // OLE container: legacy .ppt, or a .pptx encrypted with a password
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
      throw new Error(
        'This is an old .ppt file or a password-protected presentation. Save it as .pptx without a password and try again.'
      );
    }

    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(bytes);
    } catch {
      throw new Error('The file is not a valid .pptx presentation.');
    }
    return new PptxPackage(zip);
  }

  part(path: string): Promise<Part | null> {
    let cached = this.cache.get(path);
    if (!cached) {
      cached = this.load(path);
      this.cache.set(path, cached);
    }
    return cached;
  }

  async base64(path: string): Promise<string | null> {
    return (await this.zip.file(path)?.async('base64')) ?? null;
  }

  async related(part: Part | null, type: string): Promise<Part | null> {
    if (!part) return null;
    const rel = Array.from(part.rels.values()).find(
      (r) => !r.external && r.type.endsWith(`/${type}`)
    );
    return rel ? this.part(rel.target) : null;
  }

  async byRelId(part: Part, id: string): Promise<Part | null> {
    const rel = part.rels.get(id);
    return rel && !rel.external ? this.part(rel.target) : null;
  }

  private async load(path: string): Promise<Part | null> {
    const root = await this.xml(path);
    if (!root) return null;

    const slash = path.lastIndexOf('/');
    const relsRoot = await this.xml(
      `${path.slice(0, slash + 1)}_rels/${path.slice(slash + 1)}.rels`
    );

    const rels = new Map<string, Relationship>();
    for (const rel of childrenOf(relsRoot, 'Relationship')) {
      const external = rel.getAttribute('TargetMode') === 'External';
      const target = rel.getAttribute('Target') ?? '';
      rels.set(rel.getAttribute('Id') ?? '', {
        type: rel.getAttribute('Type') ?? '',
        target: external ? target : resolvePath(path, target),
        external,
      });
    }

    return { path, root, rels };
  }

  private async xml(path: string): Promise<Element | null> {
    const file = this.zip.file(path);
    if (!file) return null;

    const text = (await file.async('string')).replace(/^\uFEFF/, '');
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) {
      throw new Error(`The presentation is damaged (cannot read ${path}).`);
    }
    return doc.documentElement;
  }
}

class ImageCollector {
  readonly dataUris: string[] = [];
  private readonly indexByPath = new Map<string, number>();

  constructor(private readonly pkg: PptxPackage) {}

  /** Returns the image reference, or null when the image is missing or not displayable. */
  async add(path: string): Promise<string | null> {
    let index = this.indexByPath.get(path);
    if (index === undefined) {
      const mime = IMAGE_TYPES[path.split('.').pop()?.toLowerCase() ?? ''];
      const data = mime ? await this.pkg.base64(path) : null;
      if (!data) return null;
      index = this.dataUris.push(`data:${mime};base64,${data}`) - 1;
      this.indexByPath.set(path, index);
    }
    return `pptx-image-${index}`;
  }
}

// --- Inline text ---

function escapeMarkdown(text: string): string {
  return text
    .replace(/[\\`*]/g, '\\$&')
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_')
    .replace(/~~/g, '\\~\\~')
    .replace(/<(?=[a-z/!?])/gi, '\\<')
    .replace(/&(?=#?\w+;)/g, '\\&')
    .replace(/\](?=[(:])/g, '\\]');
}

/** Escapes characters that would turn a plain line into a heading, list or quote. */
function escapeLineStart(line: string): string {
  return line
    .replace(/^(#{1,6}(?=\s|$)|[-+](?=\s|$)|>|={2,}\s*$|-{2,}\s*$)/, '\\$1')
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2')
    .replace(/^\[(?=[ xX]\]\s)/, '\\[');
}

function formatRun(run: TextRun): string {
  const marker = (run.bold ? '**' : '') + (run.italic ? '*' : '');
  let body = escapeMarkdown(run.text);

  if (marker) {
    // Whitespace and punctuation stay outside the markers, otherwise CommonMark may not close them
    const match = run.text.match(/^([\s\p{P}\p{S}]*)(.*?)([\s\p{P}\p{S}]*)$/su);
    if (match && match[2]) {
      const [, before, inner, after] = match;
      body =
        escapeMarkdown(before) + marker + escapeMarkdown(inner) + marker + escapeMarkdown(after);
    }
  }

  if (run.href && run.text.trim()) {
    const label = body.trim().replace(/(?<!\\)[[\]]/g, '\\$&');
    const lead = /^\s/.test(body) ? ' ' : '';
    const tail = /\s$/.test(body) ? ' ' : '';
    return `${lead}[${label}](${run.href})${tail}`;
  }
  return body;
}

function externalHref(rPr: Element | null, part: Part): string {
  const rel = part.rels.get(relAttr(childOf(rPr, 'hlinkClick'), 'id'));
  if (!rel?.external || !/^(https?|mailto):/i.test(rel.target)) return '';
  return rel.target
    .replace(/[\s<>]/g, encodeURIComponent)
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
}

/** Returns the lines of a paragraph. More than one line means the author used a soft line break. */
function paragraphLines(p: Element, part: Part, plain = false): string[] {
  const lines: TextRun[][] = [[]];

  const addText = (text: string, rPr: Element | null): void => {
    const run: TextRun = {
      text: text.replace(/\s+/g, ' '),
      bold: !plain && isOn(rPr?.getAttribute('b')),
      italic: !plain && isOn(rPr?.getAttribute('i')),
      href: plain ? '' : externalHref(rPr, part),
    };
    if (!run.text) return;

    // PowerPoint splits text into many runs, so equal neighbours are joined back together
    const line = lines[lines.length - 1];
    const last = line[line.length - 1];
    if (
      last &&
      last.bold === run.bold &&
      last.italic === run.italic &&
      last.href === run.href
    ) {
      last.text += run.text;
    } else {
      line.push(run);
    }
  };

  const walk = (parent: Element): void => {
    for (const node of childrenOf(parent)) {
      switch (node.localName) {
        case 'r':
        case 'fld': {
          const rPr = childOf(node, 'rPr');
          // A vertical tab is how some exporters store a soft line break
          (childOf(node, 't')?.textContent ?? '').split('\v').forEach((text, i) => {
            if (i > 0) lines.push([]);
            addText(text, rPr);
          });
          break;
        }
        case 'br':
          lines.push([]);
          break;
        case 'm':
          // Equation: keep its characters, the layout cannot be expressed in Markdown
          addText(descendants(node, 't').map((t) => t.textContent ?? '').join(''), null);
          break;
        case 'AlternateContent': {
          const choice = childOf(node, 'Choice') ?? childOf(node, 'Fallback');
          if (choice) walk(choice);
          break;
        }
      }
    }
  };
  walk(p);

  return lines.map((runs) => runs.map(formatRun).join('').trim()).filter(Boolean);
}

// --- Bullets ---

function placeholderOf(shape: Element): Element | null {
  const nonVisual = childrenOf(shape).find((c) => /^nv\w*Pr$/.test(c.localName));
  return childOf(nonVisual, 'nvPr', 'ph');
}

function findPlaceholder(part: Part | null, matches: (ph: Element) => boolean): Element | null {
  return (
    descendants(part?.root, 'sp').find((sp) => {
      const ph = placeholderOf(sp);
      return ph !== null && matches(ph);
    }) ?? null
  );
}

/**
 * List style sources for a text shape, most specific first. Most slides do not store bullets
 * themselves, they inherit them: shape -> layout placeholder -> master placeholder -> master style.
 */
function listStyles(shape: Element, ctx: SlideContext): Element[] {
  const sources: (Element | null)[] = [childOf(shape, 'txBody', 'lstStyle')];
  const ph = placeholderOf(shape);

  if (ph) {
    const type = ph.getAttribute('type') ?? 'obj';
    const idx = ph.getAttribute('idx');
    const masterType = TITLE_PLACEHOLDERS.has(type) ? 'title' : 'body';

    const layoutShape =
      (idx !== null ? findPlaceholder(ctx.layout, (p) => p.getAttribute('idx') === idx) : null) ??
      findPlaceholder(ctx.layout, (p) => (p.getAttribute('type') ?? 'obj') === type);
    const masterShape = findPlaceholder(ctx.master, (p) => p.getAttribute('type') === masterType);

    sources.push(
      childOf(layoutShape, 'txBody', 'lstStyle'),
      childOf(masterShape, 'txBody', 'lstStyle'),
      childOf(ctx.master?.root, 'txStyles', `${masterType}Style`)
    );
  }

  return sources.filter((s): s is Element => s !== null);
}

function bulletIn(pPr: Element | null): Bullet | null {
  for (const child of childrenOf(pPr)) {
    if (child.localName === 'buNone') return 'none';
    if (child.localName === 'buAutoNum') return 'ol';
    if (child.localName === 'buChar' || child.localName === 'buBlip') return 'ul';
  }
  return null;
}

function resolveBullet(pPr: Element | null, level: number, styles: Element[]): Bullet {
  const own = bulletIn(pPr);
  if (own) return own;
  for (const style of styles) {
    const inherited = bulletIn(childOf(style, `lvl${level + 1}pPr`));
    if (inherited) return inherited;
  }
  return 'none';
}

// --- Blocks ---

function textBodyToMarkdown(txBody: Element | null, part: Part, styles: Element[]): string[] {
  const blocks: string[] = [];
  let listLines: string[] = [];
  let stack: { level: number; kind: Bullet; count: number }[] = [];

  const closeList = (): void => {
    if (listLines.length > 0) blocks.push(listLines.join('\n'));
    listLines = [];
    stack = [];
  };

  for (const p of childrenOf(txBody, 'p')) {
    const lines = paragraphLines(p, part).map(escapeLineStart);
    if (lines.length === 0) continue;

    const pPr = childOf(p, 'pPr');
    const level = Number(pPr?.getAttribute('lvl') ?? 0) || 0;
    const kind = resolveBullet(pPr, level, styles);

    if (kind === 'none') {
      closeList();
      blocks.push(lines.join('  \n'));
      continue;
    }

    while (stack.length > 0 && stack[stack.length - 1].level > level) stack.pop();
    let item = stack[stack.length - 1];
    if (item?.level === level && item.kind === kind) {
      item.count++;
    } else {
      if (item?.level === level) stack.pop();
      const startAt = Number(childOf(pPr, 'buAutoNum')?.getAttribute('startAt') ?? 1) || 1;
      item = { level, kind, count: startAt };
      stack.push(item);
    }

    // Indent by actual nesting, so a list that starts at a deeper level does not become a code block
    const indent = '    '.repeat(stack.length - 1);
    const marker = kind === 'ol' ? `${item.count}. ` : '- ';
    const continuation = `  \n${indent}${' '.repeat(marker.length)}`;
    listLines.push(indent + marker + lines.join(continuation));
  }

  closeList();
  return blocks;
}

function buildTable(rows: string[][]): string {
  const width = Math.max(0, ...rows.map((r) => r.length));
  if (width === 0) return '';

  const toLine = (cells: string[]): string =>
    `| ${Array.from({ length: width }, (_, i) => (cells[i] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`;

  const [header, ...body] = rows;
  return [toLine(header), toLine(Array<string>(width).fill('---')), ...body.map(toLine)].join('\n');
}

function tableToMarkdown(tbl: Element, part: Part): string {
  const rows = childrenOf(tbl, 'tr').map((tr) =>
    childrenOf(tr, 'tc').map((tc) => {
      if (isOn(tc.getAttribute('hMerge')) || isOn(tc.getAttribute('vMerge'))) return '';
      return childrenOf(childOf(tc, 'txBody'), 'p')
        .flatMap((p) => paragraphLines(p, part))
        .join('<br>');
    })
  );
  return buildTable(rows);
}

function cachedPoints(source: Element | null): Map<number, string> {
  const scope = descendants(source, 'lvl')[0] ?? source;
  const points = new Map<number, string>();
  for (const pt of descendants(scope, 'pt')) {
    const raw = childOf(pt, 'v')?.textContent ?? '';
    points.set(Number(pt.getAttribute('idx') ?? points.size), raw);
  }
  return points;
}

/** 0.30000000000000004 -> 0.3 */
function tidyNumber(raw: string): string {
  const value = Number(raw);
  return raw.trim() && Number.isFinite(value) ? String(Number(value.toPrecision(12))) : raw;
}

function chartToMarkdown(chart: Element): string[] {
  const series = descendants(chart, 'ser').map((ser, i) => ({
    name: descendants(childOf(ser, 'tx'), 'v')[0]?.textContent || `Series ${i + 1}`,
    categories: cachedPoints(childOf(ser, 'cat') ?? childOf(ser, 'xVal')),
    values: cachedPoints(childOf(ser, 'val') ?? childOf(ser, 'yVal')),
  }));

  const title = descendants(childOf(chart, 'chart', 'title'), 't')
    .map((t) => t.textContent ?? '')
    .join('')
    .trim();
  const blocks = title ? [`**${escapeMarkdown(title)}**`] : [];
  if (series.length === 0) return blocks;

  const categories = new Map<number, string>();
  const indexes = new Set<number>();
  for (const s of series) {
    s.categories.forEach((label, idx) => {
      if (!categories.has(idx)) categories.set(idx, label);
    });
    [...s.categories.keys(), ...s.values.keys()].forEach((idx) => indexes.add(idx));
  }

  blocks.push(
    buildTable([
      ['', ...series.map((s) => escapeMarkdown(s.name))],
      ...Array.from(indexes)
        .sort((a, b) => a - b)
        .map((idx) => [
          escapeMarkdown(categories.get(idx) ?? String(idx + 1)),
          ...series.map((s) => tidyNumber(s.values.get(idx) ?? '')),
        ]),
    ])
  );
  return blocks;
}

function smartArtToMarkdown(data: Element): string {
  return descendants(data, 'pt')
    .map((pt) =>
      descendants(childOf(pt, 't'), 'p')
        .map((p) => descendants(p, 't').map((t) => t.textContent ?? '').join(''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter(Boolean)
    .map((text) => `- ${escapeLineStart(escapeMarkdown(text))}`)
    .join('\n');
}

async function graphicToMarkdown(frame: Element, ctx: SlideContext): Promise<string[]> {
  const data = childOf(frame, 'graphic', 'graphicData');

  const tbl = childOf(data, 'tbl');
  if (tbl) return [tableToMarkdown(tbl, ctx.slide)];

  const chartRef = childOf(data, 'chart');
  if (chartRef) {
    const chart = await ctx.pkg.byRelId(ctx.slide, relAttr(chartRef, 'id'));
    return chart ? chartToMarkdown(chart.root) : [];
  }

  const diagramRef = childOf(data, 'relIds');
  if (diagramRef) {
    const diagram = await ctx.pkg.byRelId(ctx.slide, relAttr(diagramRef, 'dm'));
    return diagram ? [smartArtToMarkdown(diagram.root)] : [];
  }

  return [];
}

async function pictureToMarkdown(pic: Element, ctx: SlideContext): Promise<string> {
  const descr = childOf(pic, 'nvPicPr', 'cNvPr')?.getAttribute('descr') ?? '';
  const alt = escapeMarkdown(descr.replace(/\s+/g, ' ').trim());

  const rel = ctx.slide.rels.get(relAttr(childOf(pic, 'blipFill', 'blip'), 'embed'));
  const src = rel && !rel.external ? await ctx.images?.add(rel.target) : null;
  if (src) return `![${alt.replace(/(?<!\\)[[\]]/g, '\\$&')}](${src})`;

  return alt ? `[Image: ${alt}]` : '';
}

async function shapesToMarkdown(
  tree: Element | null,
  ctx: SlideContext,
  titleShape: Element | null
): Promise<string[]> {
  const blocks: string[] = [];

  for (const shape of childrenOf(tree)) {
    if (shape === titleShape) continue;
    if (SKIPPED_PLACEHOLDERS.has(placeholderOf(shape)?.getAttribute('type') ?? '')) continue;

    switch (shape.localName) {
      case 'sp':
        blocks.push(
          ...textBodyToMarkdown(childOf(shape, 'txBody'), ctx.slide, listStyles(shape, ctx))
        );
        break;
      case 'grpSp':
        blocks.push(...(await shapesToMarkdown(shape, ctx, titleShape)));
        break;
      case 'graphicFrame':
        blocks.push(...(await graphicToMarkdown(shape, ctx)));
        break;
      case 'pic':
        blocks.push(await pictureToMarkdown(shape, ctx));
        break;
      case 'AlternateContent':
        blocks.push(
          ...(await shapesToMarkdown(
            childOf(shape, 'Choice') ?? childOf(shape, 'Fallback'),
            ctx,
            titleShape
          ))
        );
        break;
    }
  }

  return blocks.filter(Boolean);
}

function notesToMarkdown(notes: Part): string {
  const body = findPlaceholder(notes, (ph) => ph.getAttribute('type') === 'body');
  const blocks = textBodyToMarkdown(childOf(body, 'txBody'), notes, []);
  if (blocks.length === 0) return '';

  return ['**Notes:**', ...blocks]
    .join('\n\n')
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}

async function slideToMarkdown(
  pkg: PptxPackage,
  slide: Part,
  slideNumber: number,
  includeNotes: boolean,
  images: ImageCollector | null
): Promise<PptxSlide> {
  const layout = await pkg.related(slide, 'slideLayout');
  const master = await pkg.related(layout, 'slideMaster');
  const ctx: SlideContext = { pkg, slide, layout, master, images };

  const titleShape = findPlaceholder(slide, (ph) =>
    TITLE_PLACEHOLDERS.has(ph.getAttribute('type') ?? '')
  );
  const heading =
    childrenOf(childOf(titleShape, 'txBody'), 'p')
      .flatMap((p) => paragraphLines(p, slide, true))
      .join(' ') || `Slide ${slideNumber}`;

  const blocks = [
    `# ${heading}`,
    ...(await shapesToMarkdown(childOf(slide.root, 'cSld', 'spTree'), ctx, titleShape)),
  ];

  if (includeNotes) {
    const notes = await pkg.related(slide, 'notesSlide');
    const text = notes ? notesToMarkdown(notes) : '';
    if (text) blocks.push(text);
  }

  return {
    // Undo the Markdown escaping to get the plain title
    title: heading.replace(/\\([^\p{L}\p{N}\s])/gu, '$1'),
    markdown: blocks.join('\n\n'),
  };
}

export async function readPptx(
  pptxBytes: Uint8Array,
  options: PptxReadOptions = {}
): Promise<PptxContent> {
  const { includeNotes = true, includeImages = false } = options;
  const pkg = await PptxPackage.open(pptxBytes);
  const images = includeImages ? new ImageCollector(pkg) : null;

  const packageRels = await pkg.part('_rels/.rels');
  const mainRel = childrenOf(packageRels?.root, 'Relationship').find((r) =>
    (r.getAttribute('Type') ?? '').endsWith('/officeDocument')
  );
  const presentation = await pkg.part(
    resolvePath('', mainRel?.getAttribute('Target') ?? 'ppt/presentation.xml')
  );
  if (presentation?.root.localName !== 'presentation') {
    throw new Error('The file is not a valid .pptx presentation.');
  }

  const slides: PptxSlide[] = [];
  // File names do not reflect the slide order, sldIdLst does
  for (const sldId of childrenOf(childOf(presentation.root, 'sldIdLst'), 'sldId')) {
    const slide = await pkg.byRelId(presentation, relAttr(sldId, 'id'));
    if (slide) {
      slides.push(await slideToMarkdown(pkg, slide, slides.length + 1, includeNotes, images));
    }
  }

  if (slides.length === 0) {
    throw new Error('The presentation has no slides.');
  }
  return { slides, images: images?.dataUris ?? [] };
}

/**
 * Converts a .pptx presentation to Markdown. Each slide starts with a top-level `# title`,
 * so the result can be passed to Split MD to get one file per slide.
 */
export async function convertPptxToMarkdown(
  pptxBytes: Uint8Array,
  options: PptxToMarkdownOptions = {}
): Promise<string> {
  const { slides } = await readPptx(pptxBytes, { includeNotes: options.includeNotes });
  return slides.map((s) => s.markdown).join('\n\n') + '\n';
}
