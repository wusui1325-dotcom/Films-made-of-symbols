/**
 * FMOS — Films Made of Symbols
 * Core Symbol Rendering & Native-Resolution Video Export Engine
 */

(function (global) {
  'use strict';

  const ASCII_RAMP = ' .:-=+*#%@';
  const BLOCK_RAMP = ' ░▒▓█';
  const SYMBOL_RAMP = ' ·-+×÷=≠∑#';

  // Unicode Braille dot bit positions for 2x4 subgrid:
  // (0,0)=0x01, (0,1)=0x02, (0,2)=0x04, (0,3)=0x40
  // (1,0)=0x08, (1,1)=0x10, (1,2)=0x20, (1,3)=0x80
  const BRAILLE_BITS = [
    [0x01, 0x08],
    [0x02, 0x10],
    [0x04, 0x20],
    [0x40, 0x80],
  ];

  /**
   * Compute aspect-ratio-matched xx×xx grid presets from video dimensions.
   */
  function computeDensityPresets(videoWidth, videoHeight) {
    const w = Math.max(1, videoWidth || 16);
    const h = Math.max(1, videoHeight || 9);
    const steps = [32, 48, 64, 96, 128, 160];
    const isLandscape = w >= h;
    const seen = new Set();
    const presets = [];

    for (const s of steps) {
      let cols, rows;
      if (isLandscape) {
        cols = s;
        rows = Math.max(8, Math.round((s * h) / w));
      } else {
        rows = s;
        cols = Math.max(8, Math.round((s * w) / h));
      }
      const key = `${cols}x${rows}`;
      if (!seen.has(key)) {
        seen.add(key);
        presets.push({ cols, rows, label: `${cols}×${rows}` });
      }
    }
    return presets;
  }

  /**
   * Apply optional contrast boost & inversion to normalized luminance [0..1].
   */
  function adjustLuma(luma, highContrast, invert) {
    let v = luma;
    if (highContrast) {
      v = (v - 0.5) * 1.75 + 0.5;
      if (v < 0) v = 0;
      else if (v > 1) v = 1;
    }
    return invert ? 1 - v : v;
  }

  class SymbolEngine {
    constructor() {
      this.sampleCanvas = document.createElement('canvas');
      this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
      this.lumaBuf = new Float32Array(0);
    }

    _ensureSampleSize(w, h) {
      if (this.sampleCanvas.width !== w || this.sampleCanvas.height !== h) {
        this.sampleCanvas.width = w;
        this.sampleCanvas.height = h;
      }
    }

    /**
     * Render one frame from source (HTMLVideoElement or Canvas) onto targetCtx.
     */
    renderFrame(source, targetCtx, targetW, targetH, opts) {
      const {
        mode = 'arrows',
        cols = 64,
        rows = 36,
        invert = false,
        highContrast = false,
        compareOriginal = false,
      } = opts;

      if (compareOriginal) {
        targetCtx.drawImage(source, 0, 0, targetW, targetH);
        return;
      }

      const bg = invert ? '#ffffff' : '#0a0a0a';
      const fgRGB = invert ? '10,10,10' : '255,255,255';

      targetCtx.fillStyle = bg;
      targetCtx.fillRect(0, 0, targetW, targetH);

      const cellW = targetW / cols;
      const cellH = targetH / rows;

      if (mode === 'braille') {
        this._renderBraille(source, targetCtx, cols, rows, cellW, cellH, fgRGB, highContrast, invert);
        return;
      }

      // Sample source at exact (cols x rows)
      this._ensureSampleSize(cols, rows);
      this.sampleCtx.drawImage(source, 0, 0, cols, rows);
      const imgData = this.sampleCtx.getImageData(0, 0, cols, rows).data;

      const total = cols * rows;
      if (this.lumaBuf.length < total) {
        this.lumaBuf = new Float32Array(total);
      }
      const luma = this.lumaBuf;

      for (let i = 0, p = 0; i < total; i++, p += 4) {
        const raw = (0.299 * imgData[p] + 0.587 * imgData[p + 1] + 0.114 * imgData[p + 2]) / 255;
        luma[i] = adjustLuma(raw, highContrast, invert);
      }

      if (mode === 'dots') {
        this._renderDots(targetCtx, luma, cols, rows, cellW, cellH, fgRGB);
        return;
      }

      const fontSize = Math.max(4, Math.min(cellW, cellH) * (mode === 'blocks' ? 1.04 : 0.94));
      targetCtx.font = `600 ${fontSize}px "JetBrains Mono", "Inter", monospace`;
      targetCtx.textAlign = 'center';
      targetCtx.textBaseline = 'middle';

      if (mode === 'arrows') {
        this._renderArrows(targetCtx, luma, cols, rows, cellW, cellH, fgRGB);
      } else if (mode === 'ascii') {
        this._renderRamp(targetCtx, luma, cols, rows, cellW, cellH, fgRGB, ASCII_RAMP);
      } else if (mode === 'blocks') {
        this._renderRamp(targetCtx, luma, cols, rows, cellW, cellH, fgRGB, BLOCK_RAMP);
      } else {
        this._renderRamp(targetCtx, luma, cols, rows, cellW, cellH, fgRGB, SYMBOL_RAMP);
      }
    }

    _renderArrows(ctx, luma, cols, rows, cellW, cellH, fgRGB) {
      for (let y = 0; y < rows; y++) {
        const yUp = y > 0 ? y - 1 : y;
        const yDn = y < rows - 1 ? y + 1 : y;
        const rowOff = y * cols;
        const cy = (y + 0.5) * cellH;

        for (let x = 0; x < cols; x++) {
          const v = luma[rowOff + x];
          if (v < 0.06) continue;

          const xLt = x > 0 ? x - 1 : x;
          const xRt = x < cols - 1 ? x + 1 : x;

          // Local gradient determines arrow direction (← ↑ ↓ →)
          const gx = luma[rowOff + xRt] - luma[rowOff + xLt];
          const gy = luma[yDn * cols + x] - luma[yUp * cols + x];
          const mag = Math.abs(gx) + Math.abs(gy);

          let ch;
          if (mag > 0.04) {
            if (Math.abs(gx) >= Math.abs(gy)) {
              ch = gx > 0 ? '→' : '←';
            } else {
              ch = gy > 0 ? '↓' : '↑';
            }
          } else {
            // Deterministic tonal flow for smooth regions
            if (v < 0.30) ch = '↓';
            else if (v < 0.55) ch = '←';
            else if (v < 0.80) ch = '→';
            else ch = '↑';
          }

          const alpha = Math.min(1, 0.15 + v * 0.9);
          ctx.fillStyle = `rgba(${fgRGB},${alpha.toFixed(2)})`;
          ctx.fillText(ch, (x + 0.5) * cellW, cy);
        }
      }
    }

    _renderRamp(ctx, luma, cols, rows, cellW, cellH, fgRGB, ramp) {
      const maxIdx = ramp.length - 1;
      for (let y = 0; y < rows; y++) {
        const rowOff = y * cols;
        const cy = (y + 0.5) * cellH;
        for (let x = 0; x < cols; x++) {
          const v = luma[rowOff + x];
          const idx = Math.round(v * maxIdx);
          if (idx <= 0) continue;
          const alpha = Math.min(1, 0.2 + v * 0.85);
          ctx.fillStyle = `rgba(${fgRGB},${alpha.toFixed(2)})`;
          ctx.fillText(ramp[idx], (x + 0.5) * cellW, cy);
        }
      }
    }

    _renderDots(ctx, luma, cols, rows, cellW, cellH, fgRGB) {
      const maxR = Math.min(cellW, cellH) * 0.46;
      ctx.fillStyle = `rgb(${fgRGB})`;
      for (let y = 0; y < rows; y++) {
        const rowOff = y * cols;
        const cy = (y + 0.5) * cellH;
        for (let x = 0; x < cols; x++) {
          const v = luma[rowOff + x];
          if (v < 0.07) continue;
          const r = Math.sqrt(v) * maxR;
          ctx.beginPath();
          ctx.arc((x + 0.5) * cellW, cy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    _renderBraille(source, ctx, cols, rows, cellW, cellH, fgRGB, highContrast, invert) {
      const sw = cols * 2;
      const sh = rows * 4;
      this._ensureSampleSize(sw, sh);
      this.sampleCtx.drawImage(source, 0, 0, sw, sh);
      const data = this.sampleCtx.getImageData(0, 0, sw, sh).data;

      const fontSize = Math.max(5, Math.min(cellW * 1.45, cellH * 0.98));
      ctx.font = `400 ${fontSize}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const threshold = highContrast ? 0.46 : 0.42;

      for (let y = 0; y < rows; y++) {
        const cy = (y + 0.5) * cellH;
        const baseY = y * 4;
        for (let x = 0; x < cols; x++) {
          const baseX = x * 2;
          let mask = 0;
          let sum = 0;

          for (let dy = 0; dy < 4; dy++) {
            const py = baseY + dy;
            const bitsRow = BRAILLE_BITS[dy];
            for (let dx = 0; dx < 2; dx++) {
              const p = (py * sw + (baseX + dx)) * 4;
              const raw = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) / 255;
              const v = adjustLuma(raw, highContrast, invert);
              sum += v;
              if (v >= threshold) {
                mask |= bitsRow[dx];
              }
            }
          }

          if (mask === 0) continue;
          const avg = sum / 8;
          const alpha = Math.min(1, 0.35 + avg * 0.75);
          ctx.fillStyle = `rgba(${fgRGB},${alpha.toFixed(2)})`;
          ctx.fillText(String.fromCharCode(0x2800 + mask), (x + 0.5) * cellW, cy);
        }
      }
    }
  }

  /**
   * Pick the highest-quality MediaRecorder MIME type supported by the browser.
   */
  function pickBestMimeType() {
    const candidates = [
      { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
      { mime: 'video/mp4', ext: 'mp4' },
      { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
      { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
      { mime: 'video/webm', ext: 'webm' },
    ];
    for (const c of candidates) {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c.mime)) {
        return c;
      }
    }
    return { mime: '', ext: 'webm' };
  }

  /**
   * Export the loaded video at exact native resolution & original aspect ratio.
   */
  function exportNativeVideo({ video, engine, getOptions, onProgress, onPreviewFrame }) {
    let cancelled = false;
    let recorder = null;
    let rafId = null;
    let vfcId = null;

    const promise = new Promise((resolve, reject) => {
      const nativeW = video.videoWidth;
      const nativeH = video.videoHeight;
      const duration = video.duration;

      if (!nativeW || !nativeH || !isFinite(duration) || duration <= 0) {
        reject(new Error('無法讀取影片原生尺寸或長度'));
        return;
      }

      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = nativeW;
      exportCanvas.height = nativeH;
      const exportCtx = exportCanvas.getContext('2d', { alpha: false });

      const fps = 30;
      const canvasStream = exportCanvas.captureStream(fps);
      const tracks = [...canvasStream.getVideoTracks()];

      // Preserve original audio tracks if available
      try {
        const capFn = video.captureStream || video.mozCaptureStream;
        if (typeof capFn === 'function') {
          const mediaStream = capFn.call(video);
          const audioTracks = mediaStream.getAudioTracks();
          for (const t of audioTracks) tracks.push(t);
        }
      } catch (_) {
        // Silent export fallback if audio capture is restricted
      }

      const combinedStream = new MediaStream(tracks);
      const { mime, ext } = pickBestMimeType();
      const bitrate = Math.min(24_000_000, Math.max(6_000_000, Math.round(nativeW * nativeH * 6)));

      const recOpts = { videoBitsPerSecond: bitrate };
      if (mime) recOpts.mimeType = mime;

      try {
        recorder = new MediaRecorder(combinedStream, recOpts);
      } catch (err) {
        reject(err);
        return;
      }

      const chunks = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      const prevLoop = video.loop;
      const prevMuted = video.muted;
      const prevTime = video.currentTime;

      const cleanup = () => {
        if (rafId !== null) cancelAnimationFrame(rafId);
        if (vfcId !== null && typeof video.cancelVideoFrameCallback === 'function') {
          video.cancelVideoFrameCallback(vfcId);
        }
        video.onended = null;
        video.pause();
        video.loop = prevLoop;
        video.muted = prevMuted;
        try {
          video.currentTime = prevTime;
        } catch (_) {}
      };

      recorder.onstop = () => {
        cleanup();
        if (cancelled) {
          resolve({ cancelled: true });
          return;
        }
        const blob = new Blob(chunks, { type: mime || 'video/webm' });
        resolve({ cancelled: false, blob, ext, width: nativeW, height: nativeH });
      };

      recorder.onerror = (e) => {
        cleanup();
        reject(e.error || new Error('錄製失敗'));
      };

      const drawStep = () => {
        if (cancelled) return;
        const opts = getOptions();
        engine.renderFrame(video, exportCtx, nativeW, nativeH, {
          ...opts,
          compareOriginal: false,
        });
        if (typeof onPreviewFrame === 'function') {
          onPreviewFrame(exportCanvas);
        }
        const pct = Math.min(99, Math.round((video.currentTime / duration) * 100));
        if (typeof onProgress === 'function') onProgress(pct);

        if (!video.ended && !video.paused) {
          if (typeof video.requestVideoFrameCallback === 'function') {
            vfcId = video.requestVideoFrameCallback(drawStep);
          } else {
            rafId = requestAnimationFrame(drawStep);
          }
        }
      };

      video.loop = false;
      video.pause();

      const startRecording = () => {
        video.onseeked = null;
        if (cancelled) {
          cleanup();
          resolve({ cancelled: true });
          return;
        }
        recorder.start(250);
        video.onended = () => {
          if (typeof onProgress === 'function') onProgress(100);
          if (recorder && recorder.state !== 'inactive') {
            recorder.stop();
          }
        };
        video.play().then(() => {
          drawStep();
        }).catch((err) => {
          if (recorder && recorder.state !== 'inactive') recorder.stop();
          reject(err);
        });
      };

      video.onseeked = startRecording;
      if (video.currentTime === 0) {
        startRecording();
      } else {
        video.currentTime = 0;
      }
    });

    return {
      promise,
      cancel() {
        cancelled = true;
        if (recorder && recorder.state !== 'inactive') {
          recorder.stop();
        }
      },
    };
  }

  global.FMOSEngine = {
    SymbolEngine,
    computeDensityPresets,
    exportNativeVideo,
  };
})(window);
