/**
 * FMOS — Films Made of Symbols
 * Core Symbol Rendering & Native-Resolution Video Export Engine
 */

(function (global) {
  'use strict';

  const ASCII_RAMP = ' .:-=+*#%@';
  const BLOCK_RAMP = ' ░▒▓█';
  const SYMBOL_RAMP = ' ·-+×÷=≠∑#';

  // Unicode Braille dot bit positions for 2x4 subgrid
  const BRAILLE_BITS = [
    [0x01, 0x08],
    [0x02, 0x10],
    [0x04, 0x20],
    [0x40, 0x80],
  ];

  // Precomputed 32-level monochrome alpha LUTs to avoid per-cell string allocation
  const LUT_STEPS = 32;
  const WHITE_LUT = Array.from({ length: LUT_STEPS + 1 }, (_, i) => `rgba(255,255,255,${(i / LUT_STEPS).toFixed(3)})`);
  const BLACK_LUT = Array.from({ length: LUT_STEPS + 1 }, (_, i) => `rgba(10,10,10,${(i / LUT_STEPS).toFixed(3)})`);

  // Reusable Web Audio pipeline per HTMLVideoElement (createMediaElementSource can only be called once)
  const audioPipelines = new WeakMap();

  function getOrCreateAudioPipeline(video) {
    if (audioPipelines.has(video)) {
      return audioPipelines.get(video);
    }
    const AudioCtx = global.AudioContext || global.webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(video);
      const monitorGain = ctx.createGain();
      monitorGain.gain.value = 1;
      const recordDest = ctx.createMediaStreamDestination();

      source.connect(monitorGain);
      monitorGain.connect(ctx.destination);
      source.connect(recordDest);

      const pipeline = { ctx, source, monitorGain, recordDest };
      audioPipelines.set(video, pipeline);
      return pipeline;
    } catch (_) {
      return null;
    }
  }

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
      const lut = invert ? BLACK_LUT : WHITE_LUT;

      targetCtx.fillStyle = bg;
      targetCtx.fillRect(0, 0, targetW, targetH);

      const cellW = targetW / cols;
      const cellH = targetH / rows;

      if (mode === 'braille') {
        this._renderBraille(source, targetCtx, cols, rows, cellW, cellH, lut, highContrast, invert);
        return;
      }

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
        this._renderDots(targetCtx, luma, cols, rows, cellW, cellH, invert ? '#0a0a0a' : '#ffffff');
        return;
      }

      const fontSize = Math.max(4, Math.min(cellW, cellH) * (mode === 'blocks' ? 1.04 : 0.94));
      targetCtx.font = `600 ${fontSize}px "JetBrains Mono", "Inter", monospace`;
      targetCtx.textAlign = 'center';
      targetCtx.textBaseline = 'middle';

      if (mode === 'arrows') {
        this._renderArrows(targetCtx, luma, cols, rows, cellW, cellH, lut);
      } else if (mode === 'ascii') {
        this._renderRamp(targetCtx, luma, cols, rows, cellW, cellH, lut, ASCII_RAMP);
      } else if (mode === 'blocks') {
        this._renderRamp(targetCtx, luma, cols, rows, cellW, cellH, lut, BLOCK_RAMP);
      } else {
        this._renderRamp(targetCtx, luma, cols, rows, cellW, cellH, lut, SYMBOL_RAMP);
      }
    }

    _renderArrows(ctx, luma, cols, rows, cellW, cellH, lut) {
      let lastBucket = -1;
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
            if (v < 0.30) ch = '↓';
            else if (v < 0.55) ch = '←';
            else if (v < 0.80) ch = '→';
            else ch = '↑';
          }

          const alpha = Math.min(1, 0.15 + v * 0.9);
          const bucket = Math.round(alpha * LUT_STEPS);
          if (bucket !== lastBucket) {
            ctx.fillStyle = lut[bucket];
            lastBucket = bucket;
          }
          ctx.fillText(ch, (x + 0.5) * cellW, cy);
        }
      }
    }

    _renderRamp(ctx, luma, cols, rows, cellW, cellH, lut, ramp) {
      const maxIdx = ramp.length - 1;
      let lastBucket = -1;
      for (let y = 0; y < rows; y++) {
        const rowOff = y * cols;
        const cy = (y + 0.5) * cellH;
        for (let x = 0; x < cols; x++) {
          const v = luma[rowOff + x];
          const idx = Math.round(v * maxIdx);
          if (idx <= 0) continue;
          const alpha = Math.min(1, 0.2 + v * 0.85);
          const bucket = Math.round(alpha * LUT_STEPS);
          if (bucket !== lastBucket) {
            ctx.fillStyle = lut[bucket];
            lastBucket = bucket;
          }
          ctx.fillText(ramp[idx], (x + 0.5) * cellW, cy);
        }
      }
    }

    _renderDots(ctx, luma, cols, rows, cellW, cellH, fgColor) {
      const maxR = Math.min(cellW, cellH) * 0.46;
      ctx.fillStyle = fgColor;
      ctx.beginPath();
      for (let y = 0; y < rows; y++) {
        const rowOff = y * cols;
        const cy = (y + 0.5) * cellH;
        for (let x = 0; x < cols; x++) {
          const v = luma[rowOff + x];
          if (v < 0.07) continue;
          const r = Math.sqrt(v) * maxR;
          const cx = (x + 0.5) * cellW;
          ctx.moveTo(cx + r, cy);
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
        }
      }
      ctx.fill();
    }

    _renderBraille(source, ctx, cols, rows, cellW, cellH, lut, highContrast, invert) {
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
      let lastBucket = -1;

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
          const bucket = Math.round(alpha * LUT_STEPS);
          if (bucket !== lastBucket) {
            ctx.fillStyle = lut[bucket];
            lastBucket = bucket;
          }
          ctx.fillText(String.fromCharCode(0x2800 + mask), (x + 0.5) * cellW, cy);
        }
      }
    }
  }

  function pickBestMimeType(hasAudio) {
    const candidates = hasAudio
      ? [
          { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
          { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
          { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
          { mime: 'video/mp4', ext: 'mp4' },
          { mime: 'video/webm', ext: 'webm' },
        ]
      : [
          { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
          { mime: 'video/webm;codecs=vp9', ext: 'webm' },
          { mime: 'video/webm;codecs=vp8', ext: 'webm' },
          { mime: 'video/mp4', ext: 'mp4' },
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
   * Export the full video at exact native resolution & original aspect ratio (both landscape and portrait).
   */
  function exportNativeVideo({ video, engine, getOptions, onProgress, onPreviewFrame }) {
    let cancelled = false;
    let finished = false;
    let recorder = null;
    let rafId = null;
    let seekFallbackTimer = null;

    const promise = new Promise((resolve, reject) => {
      const rawW = video.videoWidth;
      const rawH = video.videoHeight;
      const duration = video.duration;

      if (!rawW || !rawH || !isFinite(duration) || duration <= 0) {
        reject(new Error('無法讀取影片原生尺寸或長度'));
        return;
      }

      // Ensure even pixel dimensions for strict H.264/VP9 encoders while keeping exact native aspect ratio
      const nativeW = Math.max(2, rawW - (rawW % 2));
      const nativeH = Math.max(2, rawH - (rawH % 2));

      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = nativeW;
      exportCanvas.height = nativeH;
      const exportCtx = exportCanvas.getContext('2d', { alpha: false });

      const fps = 30;
      const canvasStream = exportCanvas.captureStream(fps);
      const tracks = [...canvasStream.getVideoTracks()];

      // Route audio cleanly through Web Audio API so muted preview never causes browser 5s throttle or lost audio
      const pipeline = getOrCreateAudioPipeline(video);
      let hasAudio = false;
      if (pipeline) {
        const audioTracks = pipeline.recordDest.stream.getAudioTracks();
        if (audioTracks.length > 0) {
          for (const t of audioTracks) tracks.push(t);
          hasAudio = true;
        }
      }

      const combinedStream = new MediaStream(tracks);
      const { mime, ext } = pickBestMimeType(hasAudio);
      const bitrate = Math.min(20_000_000, Math.max(5_000_000, Math.round(nativeW * nativeH * 5)));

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
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (seekFallbackTimer !== null) {
          clearTimeout(seekFallbackTimer);
          seekFallbackTimer = null;
        }
        video.removeEventListener('ended', finishExport);
        video.removeEventListener('seeked', onSeekReady);
        video.pause();
        video.loop = prevLoop;
        video.muted = prevMuted;
        if (pipeline) {
          pipeline.monitorGain.gain.value = 1;
        }
        try {
          video.currentTime = Math.min(prevTime, Math.max(0, duration - 0.1));
        } catch (_) {}
      };

      const finishExport = () => {
        if (finished) return;
        finished = true;
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (!cancelled && video.readyState >= 2) {
          engine.renderFrame(video, exportCtx, nativeW, nativeH, {
            ...getOptions(),
            compareOriginal: false,
          });
          if (typeof onProgress === 'function') onProgress(100);
        }
        if (recorder && recorder.state === 'recording') {
          try {
            recorder.requestData();
          } catch (_) {}
          setTimeout(() => {
            if (recorder && recorder.state !== 'inactive') {
              recorder.stop();
            }
          }, 80);
        } else if (recorder && recorder.state !== 'inactive') {
          recorder.stop();
        }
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
        finished = true;
        cleanup();
        reject(e.error || new Error('錄製失敗'));
      };

      // Persistent RAF pump: never aborts on transient buffering pauses, runs until video.ended
      const drawLoop = () => {
        if (cancelled || finished) return;
        if (video.readyState >= 2) {
          const opts = getOptions();
          engine.renderFrame(video, exportCtx, nativeW, nativeH, {
            ...opts,
            compareOriginal: false,
          });
          if (typeof onPreviewFrame === 'function') {
            onPreviewFrame(exportCanvas);
          }
          const pct = Math.min(99, Math.max(0, Math.round((video.currentTime / duration) * 100)));
          if (typeof onProgress === 'function') onProgress(pct);
        }

        if (video.ended) {
          finishExport();
          return;
        }
        rafId = requestAnimationFrame(drawLoop);
      };

      let started = false;
      const startRecording = async () => {
        if (started || cancelled) return;
        started = true;
        if (seekFallbackTimer !== null) {
          clearTimeout(seekFallbackTimer);
          seekFallbackTimer = null;
        }
        video.removeEventListener('seeked', onSeekReady);

        // Mute speakers via Web Audio monitorGain, keep video.muted=false so audio records & decoder stays active
        if (pipeline) {
          if (pipeline.ctx.state === 'suspended') {
            try { await pipeline.ctx.resume(); } catch (_) {}
          }
          pipeline.monitorGain.gain.value = 0;
          video.muted = false;
        }

        // Render initial frame at t=0 before starting MediaRecorder
        if (video.readyState >= 2) {
          engine.renderFrame(video, exportCtx, nativeW, nativeH, {
            ...getOptions(),
            compareOriginal: false,
          });
        }

        video.addEventListener('ended', finishExport, { once: true });
        recorder.start(1000);

        try {
          await video.play();
          rafId = requestAnimationFrame(drawLoop);
        } catch (err) {
          finished = true;
          if (recorder && recorder.state !== 'inactive') recorder.stop();
          reject(err);
        }
      };

      const onSeekReady = () => {
        startRecording();
      };

      video.loop = false;
      video.pause();

      if (video.currentTime <= 0.01) {
        startRecording();
      } else {
        video.addEventListener('seeked', onSeekReady, { once: true });
        video.currentTime = 0;
        seekFallbackTimer = setTimeout(startRecording, 600);
      }
    });

    return {
      promise,
      cancel() {
        cancelled = true;
        finished = true;
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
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
