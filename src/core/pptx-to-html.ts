import { buildMultiDocHtml } from './markdown';
import { readPptx, PptxToMarkdownOptions } from './pptx-to-md';

/** Converts a .pptx presentation to one self-contained HTML page with a section per slide. */
export async function convertPptxToHtml(
  pptxBytes: Uint8Array,
  title: string,
  templateHtml: string,
  options: PptxToMarkdownOptions = {}
): Promise<string> {
  const { slides, images } = await readPptx(pptxBytes, {
    includeNotes: options.includeNotes,
    includeImages: true,
  });

  const html = buildMultiDocHtml(
    // buildMultiDocHtml strips a file extension, without one "Version 2.0" would lose its ".0"
    slides.map((s) => ({ name: `${s.title}.md`, markdown: s.markdown })),
    title,
    templateHtml
  );

  // Image data is inserted last, so megabytes of base64 do not go through the Markdown parser
  return html.replace(
    /src="pptx-image-(\d+)"/g,
    (match, index: string) => (images[Number(index)] ? `src="${images[Number(index)]}"` : match)
  );
}
