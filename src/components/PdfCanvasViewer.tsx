import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Download, Loader2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

interface PdfCanvasViewerProps {
  url?: string;
  pdfBytes?: Uint8Array | null;
  title: string;
  fileName?: string;
  onDownload: () => void;
  isDownloading: boolean;
  downloadLabel?: string;
}

const MIN_SCALE = 0.7;
const MAX_SCALE = 2.0;
const SCALE_STEP = 0.2;

export const PdfCanvasViewer: React.FC<PdfCanvasViewerProps> = ({
  url,
  pdfBytes,
  title,
  fileName,
  onDownload,
  isDownloading,
  downloadLabel = 'Baixar',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pagesHostRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1.0);
  const [numPages, setNumPages] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let activeLoadingTask: { destroy: () => Promise<void> } | null = null;
    const renderTasks: Array<{ cancel: () => void }> = [];

    const renderPdf = async () => {
      setIsLoading(true);
      setErrorMsg(null);

      try {
        let bytes: Uint8Array;
        if (pdfBytes && pdfBytes.length >= 5) {
          bytes = pdfBytes.slice();
        } else if (url) {
          const res = await fetch(url, { cache: 'no-cache' });
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          bytes = new Uint8Array(await res.arrayBuffer());
        } else {
          return;
        }
        if (
          bytes.length < 5 ||
          bytes[0] !== 0x25 ||
          bytes[1] !== 0x50 ||
          bytes[2] !== 0x44 ||
          bytes[3] !== 0x46
        ) {
          throw new Error('O arquivo retornado não é um PDF válido.');
        }

        const pdfjsLib = await import('pdfjs-dist');
        pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

        const loadingTask = pdfjsLib.getDocument({ data: bytes });
        activeLoadingTask = loadingTask;
        const pdfDoc = await loadingTask.promise;

        if (cancelled) {
          await loadingTask.destroy();
          return;
        }

        setNumPages(pdfDoc.numPages);
        const host = pagesHostRef.current;
        if (!host) return;
        host.replaceChildren();

        const availableWidth = Math.max(
          280,
          (containerRef.current?.clientWidth || 720) - 32
        );
        const outputScale = Math.min(window.devicePixelRatio || 1, 2);

        for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
          if (cancelled) break;
          const page = await pdfDoc.getPage(pageNum);
          const unscaledViewport = page.getViewport({ scale: 1 });
          const fitScale = Math.min(availableWidth / unscaledViewport.width, 1.35);
          const displayViewport = page.getViewport({ scale: fitScale * scale });

          const wrapper = document.createElement('div');
          wrapper.className = 'bg-white shadow-sm border border-slate-300 mx-auto';
          wrapper.style.width = `${Math.floor(displayViewport.width)}px`;

          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(displayViewport.width * outputScale);
          canvas.height = Math.floor(displayViewport.height * outputScale);
          canvas.style.width = `${Math.floor(displayViewport.width)}px`;
          canvas.style.height = `${Math.floor(displayViewport.height)}px`;
          canvas.className = 'block';
          canvas.setAttribute('aria-label', `${title} — página ${pageNum}`);

          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          wrapper.appendChild(canvas);
          host.appendChild(wrapper);

          const task = page.render({
            canvas,
            canvasContext: ctx,
            viewport: displayViewport,
            transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined,
          });
          renderTasks.push(task);
          await task.promise;
        }

        if (!cancelled) {
          setIsLoading(false);
        }
      } catch (err: any) {
        if (cancelled || err?.name === 'RenderingCancelledException') return;
        setErrorMsg(
          err?.message
            ? `Não foi possível exibir o PDF (${err.message}).`
            : 'Não foi possível exibir o PDF original.'
        );
        setIsLoading(false);
      }
    };

    void renderPdf();

    return () => {
      cancelled = true;
      for (const task of renderTasks) {
        try {
          task.cancel();
        } catch {
          // ignore
        }
      }
      if (activeLoadingTask) {
        void activeLoadingTask.destroy().catch(() => {});
      }
    };
  }, [url, pdfBytes, title, scale, reloadKey]);

  return (
    <div
      ref={containerRef}
      className="border border-slate-200 rounded-xl overflow-hidden bg-slate-200/70"
    >
      <div className="px-3.5 py-2.5 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-slate-700 min-w-0">
          <span className="font-mono font-semibold truncate">{fileName || 'documento.pdf'}</span>
          {numPages > 0 && !errorMsg && (
            <>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span className="text-slate-600 tabular-nums whitespace-nowrap shrink-0">
                {numPages} {numPages === 1 ? 'página' : 'páginas'}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(MIN_SCALE, Number((s - SCALE_STEP).toFixed(2))))}
            disabled={scale <= MIN_SCALE || isLoading}
            aria-label="Diminuir zoom"
            className="p-1.5 text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-45 border border-slate-300 rounded-md cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="w-11 text-center font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(MAX_SCALE, Number((s + SCALE_STEP).toFixed(2))))}
            disabled={scale >= MAX_SCALE || isLoading}
            aria-label="Aumentar zoom"
            className="p-1.5 text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-45 border border-slate-300 rounded-md cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onDownload}
            disabled={isDownloading}
            className="ml-1 inline-flex items-center gap-1.5 px-2.5 py-1.5 font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            {isDownloading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{downloadLabel}</span>
          </button>
        </div>
      </div>

      <div className="relative max-h-[820px] overflow-auto p-4">
        {isLoading && (
          <div className="py-20 flex flex-col items-center justify-center gap-2.5 text-xs text-slate-600">
            <Loader2 className="w-6 h-6 animate-spin text-red-700" />
            <span>Carregando visualização do PDF...</span>
          </div>
        )}

        {errorMsg && (
          <div className="my-10 max-w-md mx-auto p-5 bg-white border border-rose-200 rounded-xl text-center space-y-3">
            <AlertTriangle className="w-6 h-6 text-rose-600 mx-auto" />
            <p className="text-xs font-medium text-rose-900">{errorMsg}</p>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setReloadKey((k) => k + 1)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Tentar novamente</span>
              </button>
              <button
                type="button"
                onClick={onDownload}
                disabled={isDownloading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar PDF</span>
              </button>
            </div>
          </div>
        )}

        <div
          ref={pagesHostRef}
          className={`space-y-4 ${isLoading || errorMsg ? 'hidden' : 'block'}`}
        />
      </div>
    </div>
  );
};
