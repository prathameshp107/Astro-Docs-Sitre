import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  ZoomIn,
  ZoomOut,
  RotateCw,
  Download,
  ExternalLink,
  Maximize,
  Minimize,
  Copy,
  Check,
  ChevronLeft,
  ChevronRight,
  BookOpen,
  FileText,
  RefreshCw,
  AlertTriangle
} from 'lucide-react';
import { loadPdfDocument, renderPdfPage } from './pdfLoader.js';
import { trackPdfViewed, trackPdfDownloaded } from '../../lib/analytics.js';

export default function ModernPdfViewer({ note, allNotes = [], onClose, onSelectNote }) {
  const [zoom, setZoom] = useState(100);
  const [rotation, setRotation] = useState(0);
  const [viewMode, setViewMode] = useState('default'); // 'default', 'dark', 'sepia'
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [copied, setCopied] = useState(false);

  const [isLoading, setIsLoading] = useState(true);
  const [isRenderingPage, setIsRenderingPage] = useState(false);
  const [error, setError] = useState(null);
  const [retryCount, setRetryCount] = useState(0);

  const [pdfDoc, setPdfDoc] = useState(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [viewportWidth, setViewportWidth] = useState(900);

  const containerRef = useRef(null);
  const viewportRef = useRef(null);
  const canvasRef = useRef(null);
  const renderTaskRef = useRef(null);

  if (!note) return null;

  const downloadUrl = note.url || '';
  const openTabUrl = note.viewerUrl || note.url || '';

  // Previous & Next note navigation
  const currentIndex = allNotes.findIndex(n => n.id === note.id);
  const prevNote = currentIndex > 0 ? allNotes[currentIndex - 1] : null;
  const nextNote = currentIndex >= 0 && currentIndex < allNotes.length - 1 ? allNotes[currentIndex + 1] : null;

  const goToPage = useCallback((nextPage) => {
    setPageNumber(prev => {
      const max = numPages || 1;
      const clamped = Math.max(1, Math.min(max, nextPage));
      if (clamped !== prev) {
        setPageInput(String(clamped));
      }
      return clamped;
    });
  }, [numPages]);

  // Sync title and URL history
  useEffect(() => {
    const isHubPath = window.location.pathname === '/notes' || window.location.pathname === '/notes/';
    if (isHubPath) {
      const url = new URL(window.location.href);
      url.searchParams.set('doc', note.id);
      window.history.replaceState({}, '', url.toString());
    }

    const originalTitle = document.title;
    document.title = `${note.title} | Notes Hub - Interview Prep Buddy`;

    return () => {
      document.title = originalTitle;
      if (isHubPath) {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('doc');
        window.history.replaceState({}, '', cleanUrl.toString());
      }
    };
  }, [note.id, note.title]);

  // Track viewport width for crisp fit-to-width rendering
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const updateWidth = () => {
      const w = el.clientWidth;
      if (w > 0) setViewportWidth(w);
    };
    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  // Load PDF document via range-enabled PDF.js loader
  useEffect(() => {
    let active = true;
    let currentTask = null;
    const controller = new AbortController();

    setIsLoading(true);
    setError(null);
    setPdfDoc(null);
    setNumPages(0);
    setPageNumber(1);
    setPageInput('1');
    setZoom(100);
    setRotation(0);

    loadPdfDocument(note, { signal: controller.signal })
      .then(({ pdfDoc: doc, loadingTask }) => {
        if (!active) {
          loadingTask.destroy().catch(() => {});
          return;
        }
        currentTask = loadingTask;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setIsLoading(false);
        trackPdfViewed(note, 'viewer');
      })
      .catch((err) => {
        if (!active || err?.name === 'AbortError') return;
        console.error('PDF viewer load failed:', err);
        setError(err?.message || 'Unable to load PDF preview in browser.');
        setIsLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {}
        renderTaskRef.current = null;
      }
      if (currentTask) {
        currentTask.destroy().catch(() => {});
      }
    };
  }, [note.id, retryCount]);

  // Render active page to canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!pdfDoc || !canvas) return;

    let cancelled = false;
    setIsRenderingPage(true);

    if (renderTaskRef.current) {
      try {
        renderTaskRef.current.cancel();
      } catch {}
      renderTaskRef.current = null;
    }

    const fitWidth = Math.max(280, Math.min(viewportWidth - 36, 980));

    (async () => {
      try {
        const task = await renderPdfPage(pdfDoc, pageNumber, canvas, {
          targetWidth: fitWidth,
          scaleMultiplier: zoom / 100,
          rotation,
        });
        if (cancelled) {
          task.cancel();
          return;
        }
        renderTaskRef.current = task;
        await task.promise;
        if (!cancelled) {
          setIsRenderingPage(false);
          if (viewportRef.current) {
            viewportRef.current.scrollTop = 0;
          }
          // Warm next page metadata in background for snappy paging
          if (pageNumber < pdfDoc.numPages) {
            pdfDoc.getPage(pageNumber + 1).catch(() => {});
          }
        }
      } catch (err) {
        if (!cancelled && err?.name !== 'RenderingCancelledException') {
          console.error('PDF page render error:', err);
          setIsRenderingPage(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {}
      }
    };
  }, [pdfDoc, pageNumber, zoom, rotation, viewportWidth]);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen?.();
      setIsFullscreen(true);
    } else {
      document.exitFullscreen?.();
      setIsFullscreen(false);
    }
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        if (e.key === 'Escape') e.target.blur();
        return;
      }

      if (e.key === 'Escape') {
        if (isFullscreen) {
          document.exitFullscreen?.();
        } else {
          onClose();
        }
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        goToPage(pageNumber + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        goToPage(pageNumber - 1);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoom(z => Math.min(250, z + 20));
      } else if (e.key === '-') {
        e.preventDefault();
        setZoom(z => Math.max(50, z - 20));
      } else if (e.key === '0') {
        e.preventDefault();
        setZoom(100);
        setRotation(0);
      } else if (e.key === 'r' || e.key === 'R') {
        setRotation(r => (r + 90) % 360);
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFullscreen, onClose, pageNumber, goToPage, toggleFullscreen]);

  const handleCopyLink = () => {
    const shareUrl = `${window.location.origin}/notes/${note.id}/`;
    navigator.clipboard.writeText(shareUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handlePageInputCommit = () => {
    const parsed = parseInt(pageInput, 10);
    if (!Number.isNaN(parsed) && numPages > 0) {
      goToPage(parsed);
    } else {
      setPageInput(String(pageNumber));
    }
  };

  // Filter effect style based on reading mode
  const getFilterStyle = () => {
    if (viewMode === 'dark') {
      return 'invert(92%) hue-rotate(180deg) contrast(110%) brightness(95%)';
    }
    if (viewMode === 'sepia') {
      return 'sepia(45%) contrast(95%) brightness(98%)';
    }
    return 'none';
  };

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-50 flex flex-col bg-zinc-950/95 backdrop-blur-2xl text-zinc-100 overflow-hidden animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-label={`PDF Viewer: ${note.title}`}
    >
      {/* ── Top Modern Glass Navigation Bar ── */}
      <header className="flex items-center justify-between px-3 sm:px-6 py-2.5 bg-zinc-900/90 border-b border-zinc-800/80 backdrop-blur-xl z-20 shrink-0 gap-3">
        {/* Left: Document Info & Back */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onClose}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800/80 hover:bg-zinc-700/80 text-zinc-200 text-xs font-medium transition-all hover:scale-105 active:scale-95 shrink-0 border border-zinc-700/50 shadow-sm"
            title="Back to Notes Library (Esc)"
          >
            <ChevronLeft size={16} />
            <span className="hidden sm:inline">Back</span>
          </button>

          <div className="min-w-0 flex items-center gap-2">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0 shadow-sm"
              style={{ backgroundColor: note.color || '#6366f1' }}
            />
            <div className="truncate">
              <h2 className="text-xs sm:text-sm font-bold text-zinc-100 truncate tracking-tight">
                {note.title}
              </h2>
              <div className="flex items-center gap-2 text-[10px] text-zinc-400">
                <span className="truncate">{note.categoryLabel}</span>
                <span>•</span>
                <span className="font-mono text-zinc-300 font-semibold">{note.sizeFormatted}</span>
                {numPages > 0 && (
                  <>
                    <span>•</span>
                    <span className="font-mono text-indigo-300 font-semibold">{numPages} pages</span>
                  </>
                )}
                {note.badge && (
                  <>
                    <span className="hidden sm:inline">•</span>
                    <span className="text-amber-400 font-medium hidden sm:inline">{note.badge}</span>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Center: Document Switcher (Previous / Next) */}
        <div className="hidden lg:flex items-center gap-1 bg-zinc-950/60 p-1 rounded-xl border border-zinc-800/80">
          <button
            onClick={() => prevNote && onSelectNote(prevNote)}
            disabled={!prevNote}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-zinc-300 hover:text-white hover:bg-zinc-800/80 disabled:opacity-30 disabled:pointer-events-none transition-all"
            title={prevNote ? `Previous: ${prevNote.title}` : 'First document'}
          >
            <ChevronLeft size={14} />
            <span className="text-[11px]">Prev</span>
          </button>
          <span className="text-[11px] text-zinc-500 px-2 font-mono">
            {currentIndex + 1} / {allNotes.length}
          </span>
          <button
            onClick={() => nextNote && onSelectNote(nextNote)}
            disabled={!nextNote}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-zinc-300 hover:text-white hover:bg-zinc-800/80 disabled:opacity-30 disabled:pointer-events-none transition-all"
            title={nextNote ? `Next: ${nextNote.title}` : 'Last document'}
          >
            <span className="text-[11px]">Next</span>
            <ChevronRight size={14} />
          </button>
        </div>

        {/* Right: Actions & Tools */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {/* Zoom controls */}
          <div className="flex items-center bg-zinc-950/60 rounded-xl border border-zinc-800/80 p-0.5">
            <button
              onClick={() => setZoom(z => Math.max(50, z - 20))}
              className="p-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-zinc-800/80 transition-all active:scale-90"
              title="Zoom out (-)"
              aria-label="Zoom out"
            >
              <ZoomOut size={14} />
            </button>
            <button
              onClick={() => setZoom(100)}
              className="px-2 py-1 text-[11px] font-mono text-zinc-300 hover:text-white hover:bg-zinc-800/80 rounded-lg transition-all"
              title="Click to reset zoom (0)"
            >
              {zoom}%
            </button>
            <button
              onClick={() => setZoom(z => Math.min(250, z + 20))}
              className="p-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-zinc-800/80 transition-all active:scale-90"
              title="Zoom in (+)"
              aria-label="Zoom in"
            >
              <ZoomIn size={14} />
            </button>
          </div>

          {/* Rotate */}
          <button
            onClick={() => setRotation(r => (r + 90) % 360)}
            className="p-2 rounded-xl bg-zinc-800/80 hover:bg-zinc-700/80 text-zinc-300 hover:text-white transition-all border border-zinc-700/50 hidden md:flex items-center justify-center active:scale-90"
            title="Rotate 90° clockwise (R)"
            aria-label="Rotate"
          >
            <RotateCw size={14} />
          </button>

          {/* Reading Mode Toggle */}
          <div className="hidden sm:flex items-center bg-zinc-950/60 rounded-xl border border-zinc-800/80 p-0.5">
            <button
              onClick={() => setViewMode('default')}
              className={`px-2 py-1 rounded-lg text-[11px] font-medium transition-all ${
                viewMode === 'default'
                  ? 'bg-zinc-800 text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title="Default Day Mode"
            >
              Day
            </button>
            <button
              onClick={() => setViewMode('dark')}
              className={`px-2 py-1 rounded-lg text-[11px] font-medium transition-all ${
                viewMode === 'dark'
                  ? 'bg-zinc-800 text-amber-300 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title="Dark Eye-Comfort Mode"
            >
              Dark
            </button>
            <button
              onClick={() => setViewMode('sepia')}
              className={`px-2 py-1 rounded-lg text-[11px] font-medium transition-all ${
                viewMode === 'sepia'
                  ? 'bg-amber-900/50 text-amber-200 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title="Sepia Warm Mode"
            >
              Sepia
            </button>
          </div>

          {/* Copy link */}
          <button
            onClick={handleCopyLink}
            className="p-2 rounded-xl bg-zinc-800/80 hover:bg-zinc-700/80 text-zinc-300 hover:text-white transition-all border border-zinc-700/50 hidden md:flex items-center justify-center active:scale-90"
            title="Copy link to this document"
            aria-label="Copy link"
          >
            {copied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
          </button>

          {/* Open in new tab */}
          <a
            href={openTabUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackPdfViewed(note, 'open_tab')}
            className="p-2 rounded-xl bg-zinc-800/80 hover:bg-zinc-700/80 text-zinc-300 hover:text-white transition-all border border-zinc-700/50 hidden sm:flex items-center justify-center active:scale-90"
            title="Open PDF in new browser tab"
            aria-label="Open in new tab"
          >
            <ExternalLink size={14} />
          </a>

          {/* Download button */}
          <a
            href={downloadUrl}
            download={note.fileName}
            onClick={() => trackPdfDownloaded(note, 'viewer_header')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-600 hover:to-purple-700 text-white text-xs font-semibold shadow-lg shadow-indigo-500/20 transition-all hover:scale-105 active:scale-95"
            title="Download PDF"
          >
            <Download size={14} />
            <span className="hidden md:inline">Download</span>
          </a>

          {/* Fullscreen */}
          <button
            onClick={toggleFullscreen}
            className="p-2 rounded-xl bg-zinc-800/80 hover:bg-zinc-700/80 text-zinc-300 hover:text-white transition-all border border-zinc-700/50 hidden sm:flex items-center justify-center active:scale-90"
            title="Toggle fullscreen (F)"
            aria-label="Fullscreen"
          >
            {isFullscreen ? <Minimize size={14} /> : <Maximize size={14} />}
          </button>

          {/* Close */}
          <button
            onClick={onClose}
            className="p-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 hover:text-white border border-rose-500/40 transition-all active:scale-90"
            title="Close viewer (Esc)"
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>
      </header>

      {/* ── Main Viewport Area ── */}
      <main
        ref={viewportRef}
        className="relative flex-1 w-full bg-zinc-950 overflow-auto flex justify-center items-start p-3 sm:p-6 pb-20"
      >
        {/* Loading Indicator */}
        {isLoading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-zinc-950/85 backdrop-blur-md z-10 pointer-events-none transition-opacity duration-300">
            <div className="relative">
              <div className="w-14 h-14 rounded-2xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center animate-pulse">
                <FileText size={28} className="text-indigo-400" />
              </div>
              <div className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-indigo-500 flex items-center justify-center text-white text-[10px] animate-spin">
                <RefreshCw size={10} />
              </div>
            </div>
            <p className="mt-4 text-xs font-medium text-zinc-300">
              Loading <span className="text-indigo-400 font-semibold">{note.title}</span>...
            </p>
            <p className="text-[11px] text-zinc-500 mt-1">
              Streaming pages on demand ({note.sizeFormatted})
            </p>
          </div>
        )}

        {/* Error Fallback */}
        {error && !isLoading && (
          <div className="my-auto max-w-md w-full p-6 rounded-2xl bg-zinc-900 border border-zinc-800 text-center shadow-2xl">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center mx-auto mb-3">
              <AlertTriangle size={22} className="text-rose-400" />
            </div>
            <h3 className="text-sm font-bold text-zinc-100">Could not render PDF preview</h3>
            <p className="text-xs text-zinc-400 mt-1.5 leading-relaxed">{error}</p>
            <div className="mt-5 flex items-center justify-center gap-2.5">
              <button
                onClick={() => setRetryCount(c => c + 1)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold border border-zinc-700 transition-colors"
              >
                <RefreshCw size={13} />
                <span>Retry</span>
              </button>
              <a
                href={downloadUrl}
                download={note.fileName}
                onClick={() => trackPdfDownloaded(note, 'viewer_error')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors"
              >
                <Download size={13} />
                <span>Download PDF ({note.sizeFormatted})</span>
              </a>
            </div>
          </div>
        )}

        {/* Rendered PDF Page Canvas */}
        {!error && pdfDoc && (
          <div className="relative my-auto flex flex-col items-center">
            <div
              className="rounded-xl overflow-hidden shadow-2xl border border-zinc-800/90 bg-white transition-all duration-200"
              style={{
                filter: getFilterStyle(),
              }}
            >
              <canvas ref={canvasRef} className="block" />
            </div>
            {isRenderingPage && (
              <div className="mt-2 px-3 py-1 rounded-full bg-zinc-900/90 border border-zinc-800 text-[10px] text-zinc-400 flex items-center gap-1.5">
                <RefreshCw size={10} className="animate-spin text-indigo-400" />
                <span>Rendering page {pageNumber}...</span>
              </div>
            )}
          </div>
        )}

        {/* Floating Page Navigation Pill */}
        {!error && numPages > 0 && (
          <div className="fixed bottom-14 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-2.5 py-1.5 rounded-2xl bg-zinc-900/95 border border-zinc-700/70 shadow-2xl backdrop-blur-xl">
            <button
              onClick={() => goToPage(pageNumber - 1)}
              disabled={pageNumber <= 1}
              className="p-1.5 rounded-xl text-zinc-200 hover:bg-zinc-800 disabled:opacity-30 disabled:pointer-events-none transition-colors"
              title="Previous page (Left Arrow)"
              aria-label="Previous page"
            >
              <ChevronLeft size={15} />
            </button>

            <div className="flex items-center gap-1.5 px-1 text-xs font-mono text-zinc-300">
              <span className="text-zinc-500 text-[11px]">Page</span>
              <input
                type="text"
                inputMode="numeric"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value.replace(/[^0-9]/g, ''))}
                onBlur={handlePageInputCommit}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handlePageInputCommit();
                    e.currentTarget.blur();
                  }
                }}
                aria-label="Current page number"
                className="w-12 text-center px-1.5 py-0.5 rounded-lg bg-zinc-950 border border-zinc-700/80 text-zinc-100 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
              <span className="text-zinc-500 text-[11px]">/ {numPages}</span>
            </div>

            <button
              onClick={() => goToPage(pageNumber + 1)}
              disabled={pageNumber >= numPages}
              className="p-1.5 rounded-xl text-zinc-200 hover:bg-zinc-800 disabled:opacity-30 disabled:pointer-events-none transition-colors"
              title="Next page (Right Arrow)"
              aria-label="Next page"
            >
              <ChevronRight size={15} />
            </button>
          </div>
        )}

        {/* Floating Quick Action Badge */}
        {copied && (
          <div className="fixed bottom-28 left-1/2 -translate-x-1/2 px-4 py-2 rounded-xl bg-emerald-600/95 text-white text-xs font-semibold shadow-2xl flex items-center gap-2 border border-emerald-400/40 backdrop-blur-md animate-in slide-in-from-bottom duration-200 z-30">
            <Check size={14} />
            <span>Direct link copied to clipboard!</span>
          </div>
        )}
      </main>

      {/* ── Bottom Mini Quick Switcher Bar ── */}
      <footer className="px-4 py-2 bg-zinc-900/80 border-t border-zinc-800/60 backdrop-blur-md text-[11px] text-zinc-400 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 truncate">
          <BookOpen size={13} className="text-indigo-400 shrink-0" />
          <span className="truncate">
            Tip: Use <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200 font-mono text-[10px] border border-zinc-700">←</kbd> / <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200 font-mono text-[10px] border border-zinc-700">→</kbd> for pages, <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200 font-mono text-[10px] border border-zinc-700">+</kbd> / <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200 font-mono text-[10px] border border-zinc-700">-</kbd> to zoom, <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200 font-mono text-[10px] border border-zinc-700">R</kbd> to rotate, <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200 font-mono text-[10px] border border-zinc-700">F</kbd> for fullscreen.
          </span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span className="hidden sm:inline text-zinc-500">Document ID: {note.id}</span>
          <a
            href={downloadUrl}
            download={note.fileName}
            onClick={() => trackPdfDownloaded(note, 'viewer_footer')}
            className="text-indigo-400 hover:text-indigo-300 font-medium hover:underline flex items-center gap-1"
          >
            <Download size={12} />
            <span>Save Offline</span>
          </a>
        </div>
      </footer>
    </div>
  );
}
