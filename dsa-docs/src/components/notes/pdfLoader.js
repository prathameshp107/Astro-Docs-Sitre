const PDFJS_VERSION = '6.5.438';
const CMAP_URL = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/cmaps/`;
const STANDARD_FONT_URL = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/standard_fonts/`;
const INITIAL_CHUNK_BYTES = 65536;
const RANGE_CHUNK_SIZE = 262144;

let workerConfigured = false;

async function getPdfJs() {
  const pdfjsLib = await import('pdfjs-dist');
  if (!workerConfigured) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
    workerConfigured = true;
  }
  return pdfjsLib;
}

function parseTotalLength(res, fallbackLength) {
  const contentRange = res.headers.get('content-range');
  if (contentRange) {
    const match = /\/(\d+)$/.exec(contentRange);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  const contentLength = res.headers.get('content-length');
  if (contentLength) {
    const parsed = Number(contentLength);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallbackLength || 0;
}

/**
 * Loads a PDF document using PDF.js with HTTP Range requests when supported,
 * avoiding full-file downloads for massive 100MB+ handbooks.
 */
export async function loadPdfDocument(note, { signal } = {}) {
  const pdfjsLib = await getPdfJs();
  const candidates = [note.viewerUrl || note.url];
  if (import.meta.env?.DEV && note.localUrl && !candidates.includes(note.localUrl)) {
    candidates.push(note.localUrl);
  }

  let sourceUrl = candidates[0];
  let firstRes = null;
  let lastError = null;

  for (const candidate of candidates) {
    try {
      const res = await fetch(candidate, {
        headers: { Range: `bytes=0-${INITIAL_CHUNK_BYTES - 1}` },
        signal,
      });
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if ((res.ok || res.status === 206) && !ct.includes('text/html')) {
        sourceUrl = candidate;
        firstRes = res;
        break;
      }
      lastError = new Error(`Unable to fetch PDF (HTTP ${res.status})`);
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      lastError = err;
    }
  }

  if (!firstRes) {
    throw lastError || new Error('Unable to fetch PDF');
  }

  const firstBuf = new Uint8Array(await firstRes.arrayBuffer());
  const commonOpts = {
    cMapUrl: CMAP_URL,
    cMapPacked: true,
    standardFontDataUrl: STANDARD_FONT_URL,
    verbosity: 0,
  };

  // If server returned 200 (full body already received), open from memory directly
  if (firstRes.status === 200) {
    const loadingTask = pdfjsLib.getDocument({
      data: firstBuf,
      ...commonOpts,
    });
    const pdfDoc = await loadingTask.promise;
    return { pdfDoc, loadingTask };
  }

  const totalLength = parseTotalLength(firstRes, note.sizeBytes);
  if (!totalLength) {
    throw new Error('Could not determine PDF byte length');
  }

  let rejectRange;
  const rangeFailurePromise = new Promise((_, reject) => {
    rejectRange = reject;
  });

  class HttpRangeTransport extends pdfjsLib.PDFDataRangeTransport {
    constructor(length, initialData) {
      super(length, initialData, false);
      this.inFlight = new Set();
    }

    async requestDataRange(begin, end) {
      const controller = new AbortController();
      this.inFlight.add(controller);

      const onOuterAbort = () => controller.abort();
      if (signal) {
        if (signal.aborted) {
          controller.abort();
        } else {
          signal.addEventListener('abort', onOuterAbort, { once: true });
        }
      }

      try {
        const res = await fetch(sourceUrl, {
          headers: { Range: `bytes=${begin}-${end - 1}` },
          signal: controller.signal,
        });
        if (!res.ok && res.status !== 206) {
          throw new Error(`Range request failed (HTTP ${res.status})`);
        }
        const buf = await res.arrayBuffer();
        this.onDataRange(begin, new Uint8Array(buf));
      } catch (err) {
        if (err?.name !== 'AbortError') {
          rejectRange?.(err);
          this.abort();
        }
      } finally {
        this.inFlight.delete(controller);
        if (signal) {
          signal.removeEventListener('abort', onOuterAbort);
        }
      }
    }

    abort() {
      for (const c of this.inFlight) {
        c.abort();
      }
      this.inFlight.clear();
    }
  }

  const transport = new HttpRangeTransport(totalLength, firstBuf);
  const loadingTask = pdfjsLib.getDocument({
    range: transport,
    rangeChunkSize: RANGE_CHUNK_SIZE,
    disableAutoFetch: true,
    disableStream: true,
    ...commonOpts,
  });

  try {
    const pdfDoc = await Promise.race([loadingTask.promise, rangeFailurePromise]);
    return { pdfDoc, loadingTask };
  } catch (err) {
    loadingTask.destroy().catch(() => {});
    throw err;
  }
}

/**
 * Computes the viewport dimensions and renders a PDF page onto a canvas.
 */
export async function renderPdfPage(
  pdfDoc,
  pageNumber,
  canvas,
  { targetWidth, targetHeight, scaleMultiplier = 1, rotation = 0 } = {}
) {
  const page = await pdfDoc.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1, rotation });

  let fitScale = 1;
  if (targetWidth && targetHeight) {
    fitScale = Math.min(targetWidth / baseViewport.width, targetHeight / baseViewport.height);
  } else if (targetWidth) {
    fitScale = targetWidth / baseViewport.width;
  }

  const cssScale = Math.max(0.2, fitScale * scaleMultiplier);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const viewport = page.getViewport({ scale: cssScale * dpr, rotation });

  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
  canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;

  const ctx = canvas.getContext('2d');
  const renderTask = page.render({
    canvasContext: ctx,
    viewport,
  });

  return renderTask;
}
