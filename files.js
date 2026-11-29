// files.js — hand a generated file to the person. Inside a Claude artifact the page may not start
// a download itself, so the platform's save dialog is used; everywhere else, an ordinary download.
export async function saveFile(filename, data, type = 'application/octet-stream') {
  const inViewer = globalThis.claude && typeof globalThis.claude.use === 'function';
  if (inViewer) {
    try {
      const downloads = await Promise.race([globalThis.claude.use('downloads'), new Promise((r) => setTimeout(() => r(null), 2500))]);
      if (downloads) { await downloads.save({ filename, data }); return { ok: true, message: `Saved ${filename}` }; }
    } catch (e) {
      return { ok: false, message: e && e.code === 'declined' ? 'Save cancelled.' : 'This viewer could not save the file.' };
    }
  }
  try {
    const blob = data instanceof Blob ? data : new Blob([data], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return { ok: true, message: inViewer ? `Asked the browser to save ${filename}. If nothing arrived, this viewer blocks downloads: use the deployed site.` : `Saved ${filename}` };
  } catch {
    return { ok: false, message: 'This viewer blocks downloads. Open the deployed site to export.' };
  }
}
