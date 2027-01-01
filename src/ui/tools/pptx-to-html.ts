import { readFileAsUint8Array } from '../../io/file-reader';
import { downloadBlob, openBlobInNewTab } from '../../io/download';
import { convertPptxToHtml } from '../../core/pptx-to-html';
import { showError, clearError } from '../error';
import templateHtml from '../../assets/template.html?raw';

export function renderPptxToHtmlHtml(): string {
  return `
    <form class="space-y-3">
      <input name="title" placeholder="Title" class="block w-full border rounded px-2 py-1">
      <input type="file" name="file" accept=".pptx" required class="block w-full">
      <label class="flex items-center gap-2">
        <input type="checkbox" name="notes" checked>
        Include speaker notes
      </label>
      <button type="submit" name="action" value="convert" class="bg-blue-600 text-white px-4 py-2 rounded">Convert</button>
      <button type="submit" name="action" value="download" class="bg-green-600 text-white px-4 py-2 rounded">Download</button>
      <button type="reset" class="bg-gray-300 px-4 py-2 rounded">Clear</button>
    </form>
  `;
}

export function attachPptxToHtmlHandlers(form: HTMLFormElement): void {
  const titleInput = form.querySelector('input[name="title"]') as HTMLInputElement;
  const fileInput = form.querySelector('input[name="file"]') as HTMLInputElement;
  const notesInput = form.querySelector('input[name="notes"]') as HTMLInputElement;

  form.onreset = () => {
    clearError(form);
  };

  form.onsubmit = async (e) => {
    e.preventDefault();
    clearError(form);

    const file = fileInput.files?.[0];
    if (!file) {
      showError(form, 'Please select a PPTX file.');
      return;
    }

    const submitter = (e as SubmitEvent).submitter as HTMLButtonElement | null;
    const isDownload = submitter?.value === 'download';

    try {
      const fileBytes = await readFileAsUint8Array(file);
      const stem = file.name.replace(/\.[^/.]+$/, '') || 'presentation';
      const outputHtml = await convertPptxToHtml(
        fileBytes,
        titleInput.value.trim() || stem,
        templateHtml,
        { includeNotes: notesInput.checked }
      );
      const blob = new Blob([outputHtml], { type: 'text/html; charset=utf-8' });
      const filename = `${stem}.html`;

      if (isDownload) {
        downloadBlob(blob, filename);
      } else {
        openBlobInNewTab(blob, filename);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to convert PPTX to HTML.';
      showError(form, msg);
    }
  };
}
