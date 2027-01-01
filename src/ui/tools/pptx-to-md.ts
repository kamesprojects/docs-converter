import { readFileAsUint8Array } from '../../io/file-reader';
import { downloadBlob, openBlobInNewTab } from '../../io/download';
import { convertPptxToMarkdown } from '../../core/pptx-to-md';
import { showError, clearError } from '../error';

export function renderPptxToMdHtml(): string {
  return `
    <form class="space-y-3">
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

export function attachPptxToMdHandlers(form: HTMLFormElement): void {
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
      const markdownText = await convertPptxToMarkdown(fileBytes, {
        includeNotes: notesInput.checked,
      });
      const blob = new Blob([markdownText], { type: 'text/plain; charset=utf-8' });
      const filename = `${file.name.replace(/\.[^/.]+$/, '') || 'document'}.md`;

      if (isDownload) {
        downloadBlob(blob, filename);
      } else {
        openBlobInNewTab(blob, filename);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to convert PPTX to Markdown.';
      showError(form, msg);
    }
  };
}
