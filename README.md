# PDF App

Pure client-side static web application for PDF and document conversion. All processing runs entirely inside the user's browser in Web Workers. Files never leave the computer.

## Security & Architecture

- **Zero-knowledge**: Processing happens locally in the browser memory using Web Workers.
- **Strict Content Security Policy (CSP)**: Technical enforcement via `<meta http-equiv="Content-Security-Policy" content="connect-src 'none'; ...">`. All network requests (`fetch`, `XMLHttpRequest`, `WebSocket`) are blocked by the browser.
- **No CDN dependencies**: All libraries and styles (Tailwind CSS) are bundled locally.
- **No backend**: Output consists of pure static files (HTML, CSS, JS) deployable to any static hosting service.

## Tech stack

- **Vite**: Build tool and bundler
- **TypeScript**: Strict type system (`strict: true`, no `any`)
- **Tailwind CSS**: Utility-first styles bundled offline
- **pdf-lib**: In-memory PDF merging and splitting
- **pdfjs-dist**: Client-side text extraction from PDFs
- **JSZip**: In-memory ZIP archive generation and PPTX reading
- **marked** + **DOMPurify**: Markdown to sanitized HTML
- **Turndown**: HTML to Markdown conversion
- **Vitest**: Unit testing framework

## Commands

Requires Node.js 18+.

### Development

Install dependencies:

```bash
npm install
```

Start the development server:

```bash
npm run dev
```

Open `http://localhost:5173`.

### Tests & Typecheck

Run unit tests:

```bash
npm test
```

Run TypeScript verification:

```bash
npm run typecheck
```

### Build

Create an optimized production build in `dist/`:

```bash
npm run build
```

Preview the production build locally:

```bash
npm run preview
```

### Deployment

Deploy the contents of the `dist/` directory to any static web hosting:
- **GitHub Pages / GitLab Pages**
- **Cloudflare Pages**
- **Netlify / Vercel**
- **Nginx / Apache / AWS S3**

No server-side runtime, database, or API backend is required.

## Project structure

```text
src/
  core/      Pure business logic functions (Uint8Array/string in -> out, fully testable)
  io/        File API readers, download handlers, object URL lifecycle management
  ui/        DOM event handlers, tool forms, routing, error displays, theme toggle
  workers/   Heavy PDF operations offloaded to Web Workers
  main.ts    Application bootstrap
tests/       Vitest unit tests for core modules
```

## User guide

The home page lists all tools. Filter them by `pdf`, `pptx`, `md` or `html`, then click a card to open a tool.

On a tool page the sidebar groups all tools by category (`pdf`, `pptx`, `html`, `md`). Click a category name to collapse or expand it. A tool with several tags appears in each category. The search box filters the tools by name.

Top right: **User Guide** opens this document, **Light / Dark** switches the theme and remembers it in `localStorage`.

Results of Merge PDF, Split PDF, PDF to Markdown, PPTX to Markdown, PPTX to HTML, and MD to HTML open in a new tab. Click **Download** instead to save the result directly to your downloads folder. Merge MD, Split MD and HTML to MD download a file. **Clear** resets a form.

### Merge PDF

1. Click the file input and pick PDFs. Repeat to add more.
2. Reorder with the up/down arrows. Remove a file with the x button.
3. Click **Merge**. The result opens in a new tab.

**Clear** empties the list.

### Split PDF

1. Pick one PDF.
2. Enter page ranges, e.g. `3-5, 8-10` or `4`. Pages are 1-based.
3. Click **Split**. One PDF with the selected pages, in the given order, opens in a new tab.

An out-of-range value returns an error displayed in the UI.

### PDF to Markdown

1. Pick one PDF.
2. Click **Convert**. The Markdown text opens in a new tab.

Only text PDFs work. Scanned PDFs without OCR return empty text.

### PPTX to Markdown

1. Pick one `.pptx` file.
2. Untick **Include speaker notes** to leave the notes out.
3. Click **Convert**. The Markdown text opens in a new tab.

Each slide starts with its title as `# title`, or `# Slide 3` when it has none, so Split MD can cut the result into one file per slide. Lists, tables, links, bold and italic text, chart data and SmartArt text are kept. Hidden slides are included. Images are not exported, only their alt text. Old `.ppt` and password-protected files are not supported.

### PPTX to HTML

1. Optionally enter a title. The file name is used when it is empty.
2. Pick one `.pptx` file.
3. Untick **Include speaker notes** to leave the notes out.
4. Click **Convert**. One HTML page opens in a new tab, with a section and a navigation link for each slide.

Images are embedded in the page, so the HTML file works on its own. The page shows the slide content, not the original design: colors, positions, backgrounds and animations are not kept. EMF, WMF and TIFF images are replaced by their alt text. The other rules of PPTX to Markdown apply here too.

### MD to HTML

1. Optionally enter a title.
2. Pick one or more `.md` files.
3. Click **Convert**. One HTML page opens in a new tab, built from `template.html`. Each file becomes a section with a link in the navigation.

### HTML to MD

1. Pick an HTML file generated by MD to HTML.
2. Click **Convert (ZIP)**. A ZIP downloads with one `.md` file per section, e.g. `01_name.md`.

An HTML file without sections is converted to a single `.md`.

### Merge MD

1. Pick two or more `.md` files.
2. Click **Merge**. `merged.md` downloads with the files joined in the selected order. Each file keeps its own `# title`.

### Split MD

1. Pick one `.md` file.
2. Click **Split (ZIP)**. A ZIP downloads with one `.md` file per top-level `# title`, e.g. `01_title.md`.

Text before the first `# title` is dropped. `#` lines inside code blocks are ignored.

### MD to PDF

1. Pick one or more `.md` files.
2. Click **Convert** or **Download**. Opens the formatted document and prompts the native print-to-PDF dialog (`window.print()`). Each file starts on a new page.
