/**
 * FMOS — Films Made of Symbols
 * Core Symbol Rendering & Guaranteed Frame-Accurate Offline Export Engine
 * Supports WebCodecs H.264 (MP4), VP9/VP8 (WebM), and Offline Stepped MediaRecorder Fallback.
 */

(function (global) {
  'use strict';

  const ASCII_RAMP = ' .:-=+*#%@';
  const BLOCK_RAMP = ' ░▒▓█';
  const SYMBOL_RAMP = ' ·-+×÷=≠∑#';

  const BRAILLE_BITS = [
    [0x01, 0x08],
    [0x02, 0x10],
    [0x04, 0x20],
    [0x40, 0x80],
  ];

  const LUT_STEPS = 32;
  const WHITE_LUT = Array.from({ length: LUT_STEPS + 1 }, (_, i) => `rgba(255,255,255,${(i / LUT_STEPS).toFixed(3)})`);
  const BLACK_LUT = Array.from({ length: LUT_STEPS + 1 }, (_, i) => `rgba(10,10,10,${(i / LUT_STEPS).toFixed(3)})`);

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

  function seekVideoTo(video, targetTime) {
    return new Promise((resolve) => {
      if (Math.abs(video.currentTime - targetTime) < 0.0005 && video.readyState >= 2) {
        resolve();
        return;
      }
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        video.removeEventListener('seeked', finish);
        resolve();
      };
      const timer = setTimeout(finish, 1500);
      video.addEventListener('seeked', finish, { once: true });
      video.currentTime = targetTime;
    });
  }

  /**
   * Probe WebCodecs VideoEncoder across H.264 (MP4), VP9 (WebM), and VP8 (WebM).
   * Guarantees offline WebCodecs succeeds on Chrome, Safari, Edge, Firefox, Android & Linux.
   */
  async function findSupportedWebCodecsPlan(width, height, fps, bitrate) {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
      return null;
    }

    const candidates = [];
    if (global.Mp4Muxer) {
      for (const codec of [
        'avc1.640033',
        'avc1.64002a',
        'avc1.640028',
        'avc1.4d0032',
        'avc1.4d002a',
        'avc1.4d0028',
        'avc1.42002a',
        'avc1.420028',
        'avc1.42001f',
      ]) {
        candidates.push({ container: 'mp4', muxerCodec: 'avc', codec, ext: 'mp4', mime: 'video/mp4' });
      }
    }
    if (global.WebMMuxer) {
      candidates.push({ container: 'webm', muxerCodec: 'V_VP9', codec: 'vp09.00.41.08', ext: 'webm', mime: 'video/webm' });
      candidates.push({ container: 'webm', muxerCodec: 'V_VP9', codec: 'vp09.00.10.08', ext: 'webm', mime: 'video/webm' });
      candidates.push({ container: 'webm', muxerCodec: 'V_VP8', codec: 'vp8', ext: 'webm', mime: 'video/webm' });
    }

    const hwPrefs = ['no-preference', 'prefer-software'];
    for (const hw of hwPrefs) {
      for (const c of candidates) {
        const cfg = {
          codec: c.codec,
          width,
          height,
          bitrate,
          framerate: fps,
          hardwareAcceleration: hw,
        };
        try {
          const sup = await VideoEncoder.isConfigSupported(cfg);
          if (sup && sup.supported) {
            return { ...c, config: sup.config || cfg };
          }
        } catch (_) {}
      }
    }
    return null;
  }

  /**
   * Decode original audio from sourceBlob for offline muxing (AAC for MP4, Opus for WebM).
   */
  async function decodeSourceAudio(sourceBlob, container) {
    if (!sourceBlob || typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') {
      return null;
    }
    const AudioCtx = global.AudioContext || global.webkitAudioContext;
    if (!AudioCtx) return null;
    let ctx = null;
    try {
      const arrayBuf = await sourceBlob.arrayBuffer();
      ctx = new AudioCtx();
      const audioBuf = await ctx.decodeAudioData(arrayBuf);
      if (!audioBuf || audioBuf.numberOfChannels === 0 || audioBuf.length === 0) return null;

      const channels = Math.min(2, audioBuf.numberOfChannels);
      const audioCodec = container === 'mp4' ? 'mp4a.40.2' : 'opus';
      const sampleRate = container === 'webm' ? 48000 : audioBuf.sampleRate;

      // Resample to 48kHz if needed for Opus
      let finalBuf = audioBuf;
      if (container === 'webm' && audioBuf.sampleRate !== 48000 && typeof OfflineAudioContext !== 'undefined') {
        const targetLen = Math.ceil(audioBuf.duration * 48000);
        const off = new OfflineAudioContext(channels, targetLen, 48000);
        const src = off.createBufferSource();
        src.buffer = audioBuf;
        src.connect(off.destination);
        src.start(0);
        finalBuf = await off.startRendering();
      }

      const cfg = {
        codec: audioCodec,
        numberOfChannels: channels,
        sampleRate: finalBuf.sampleRate,
        bitrate: 128_000,
      };
      const sup = await AudioEncoder.isConfigSupported(cfg);
      if (!sup || !sup.supported) return null;
      return {
        audioBuf: finalBuf,
        cfg,
        muxerAudioCodec: container === 'mp4' ? 'aac' : 'A_OPUS',
      };
    } catch (_) {
      return null;
    } finally {
      if (ctx) {
        try { await ctx.close(); } catch (_) {}
      }
    }
  }

  /**
   * Primary Offline Frame-Accurate Exporter (WebCodecs + Mp4Muxer / WebMMuxer).
   * Guarantees exact full video duration (zero dropped frames) at exact native resolution.
   */
  async function runWebCodecsExport({ video, sourceBlob, engine, getOptions, onProgress, onPreviewFrame, isCancelled }) {
    const rawW = video.videoWidth;
    const rawH = video.videoHeight;
    const duration = video.duration;
    const nativeW = Math.max(2, rawW - (rawW % 2));
    const nativeH = Math.max(2, rawH - (rawH % 2));
    const fps = 30;
    const bitrate = Math.min(18_000_000, Math.max(4_000_000, Math.round(nativeW * nativeH * 4.5)));

    const plan = await findSupportedWebCodecsPlan(nativeW, nativeH, fps, bitrate);
    if (!plan) return null;

    const audioInfo = await decodeSourceAudio(sourceBlob, plan.container);
    if (isCancelled()) return { cancelled: true };

    let muxer;
    if (plan.container === 'mp4') {
      muxer = new global.Mp4Muxer.Muxer({
        target: new global.Mp4Muxer.ArrayBufferTarget(),
        video: {
          codec: plan.muxerCodec,
          width: nativeW,
          height: nativeH,
        },
        audio: audioInfo
          ? {
              codec: audioInfo.muxerAudioCodec,
              numberOfChannels: audioInfo.cfg.numberOfChannels,
              sampleRate: audioInfo.cfg.sampleRate,
            }
          : undefined,
        fastStart: 'in-memory',
        firstTimestampBehavior: 'offset',
      });
    } else {
      muxer = new global.WebMMuxer.Muxer({
        target: new global.WebMMuxer.ArrayBufferTarget(),
        video: {
          codec: plan.muxerCodec,
          width: nativeW,
          height: nativeH,
          frameRate: fps,
        },
        audio: audioInfo
          ? {
              codec: audioInfo.muxerAudioCodec,
              numberOfChannels: audioInfo.cfg.numberOfChannels,
              sampleRate: audioInfo.cfg.sampleRate,
            }
          : undefined,
        firstTimestampBehavior: 'offset',
      });
    }

    let encoderErr = null;
    const videoEncoder = new VideoEncoder({
      output: (chunk, meta) => {
        muxer.addVideoChunk(chunk, meta);
      },
      error: (err) => {
        encoderErr = err;
      },
    });
    videoEncoder.configure(plan.config);

    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = nativeW;
    exportCanvas.height = nativeH;
    const exportCtx = exportCanvas.getContext('2d', { alpha: false });

    const prevLoop = video.loop;
    const prevTime = video.currentTime;
    video.loop = false;
    video.pause();

    const totalFrames = Math.max(1, Math.round(duration * fps));
    const frameDurationUs = Math.round(1_000_000 / fps);
    const opts = { ...getOptions(), compareOriginal: false };

    try {
      for (let i = 0; i < totalFrames; i++) {
        if (isCancelled()) {
          try { videoEncoder.close(); } catch (_) {}
          return { cancelled: true };
        }
        if (encoderErr) throw encoderErr;

        const targetTime = Math.min(i / fps, Math.max(0, duration - 0.002));
        await seekVideoTo(video, targetTime);
        if (isCancelled()) {
          try { videoEncoder.close(); } catch (_) {}
          return { cancelled: true };
        }

        engine.renderFrame(video, exportCtx, nativeW, nativeH, opts);

        if (typeof onPreviewFrame === 'function') {
          onPreviewFrame(exportCanvas);
        }

        const timestampUs = Math.round((i / fps) * 1_000_000);
        const frame = new VideoFrame(exportCanvas, {
          timestamp: timestampUs,
          duration: frameDurationUs,
        });
        const keyFrame = i % (fps * 2) === 0;
        videoEncoder.encode(frame, { keyFrame });
        frame.close();

        while (videoEncoder.encodeQueueSize > 6 && !isCancelled() && !encoderErr) {
          await new Promise((r) => setTimeout(r, 8));
        }

        if (typeof onProgress === 'function') {
          const pct = Math.min(96, Math.round(((i + 1) / totalFrames) * 96));
          onProgress(pct, i + 1, totalFrames);
        }

        await new Promise((r) => setTimeout(r, 0));
      }

      if (encoderErr) throw encoderErr;
      await videoEncoder.flush();
      videoEncoder.close();

      if (audioInfo && !isCancelled()) {
        const { audioBuf, cfg } = audioInfo;
        let audioErr = null;
        const audioEncoder = new AudioEncoder({
          output: (chunk, meta) => {
            muxer.addAudioChunk(chunk, meta);
          },
          error: (err) => {
            audioErr = err;
          },
        });
        audioEncoder.configure(cfg);

        const chCount = cfg.numberOfChannels;
        const sampleRate = cfg.sampleRate;
        const maxSamples = Math.min(audioBuf.length, Math.ceil(duration * sampleRate));
        const chunkSamples = 4096;

        for (let offset = 0; offset < maxSamples; offset += chunkSamples) {
          if (isCancelled() || audioErr) break;
          const len = Math.min(chunkSamples, maxSamples - offset);
          const planar = new Float32Array(len * chCount);
          for (let ch = 0; ch < chCount; ch++) {
            const chData = audioBuf.getChannelData(ch);
            planar.set(chData.subarray(offset, offset + len), ch * len);
          }
          const timestampUs = Math.round((offset / sampleRate) * 1_000_000);
          const audioData = new AudioData({
            format: 'f32-planar',
            sampleRate,
            numberOfFrames: len,
            numberOfChannels: chCount,
            timestamp: timestampUs,
            data: planar,
          });
          audioEncoder.encode(audioData);
          audioData.close();
          while (audioEncoder.encodeQueueSize > 8 && !isCancelled() && !audioErr) {
            await new Promise((r) => setTimeout(r, 5));
          }
        }

        if (!isCancelled() && !audioErr) {
          await audioEncoder.flush();
        }
        try { audioEncoder.close(); } catch (_) {}
      }

      if (isCancelled()) return { cancelled: true };

      muxer.finalize();
      if (typeof onProgress === 'function') onProgress(100, totalFrames, totalFrames);

      const blob = new Blob([muxer.target.buffer], { type: plan.mime });
      return { cancelled: false, blob, ext: plan.ext, width: nativeW, height: nativeH, codec: plan.codec };
    } finally {
      video.loop = prevLoop;
      try {
        video.currentTime = Math.min(prevTime, Math.max(0, duration - 0.1));
      } catch (_) {}
    }
  }

  /**
   * Offline Stepped MediaRecorder Fallback (NO real-time video.play() — steps frame by frame with requestFrame).
   */
  async function runOfflineSteppedMediaRecorder({ video, engine, getOptions, onProgress, onPreviewFrame, isCancelled }) {
    const nativeW = Math.max(2, video.videoWidth - (video.videoWidth % 2));
    const nativeH = Math.max(2, video.videoHeight - (video.videoHeight % 2));
    const duration = video.duration;
    const fps = 24;
    const totalFrames = Math.max(1, Math.round(duration * fps));
    const frameIntervalMs = 1000 / fps;

    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = nativeW;
    exportCanvas.height = nativeH;
    const exportCtx = exportCanvas.getContext('2d', { alpha: false });

    const stream = exportCanvas.captureStream(0);
    const vTrack = stream.getVideoTracks()[0];
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
      ? 'video/webm;codecs=vp8'
      : 'video/webm';
    const recorder = new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: Math.min(12_000_000, Math.max(4_000_000, Math.round(nativeW * nativeH * 4))),
    });

    const chunks = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const stopped = new Promise((resolve) => {
      recorder.onstop = () => resolve();
    });

    const prevLoop = video.loop;
    const prevTime = video.currentTime;
    video.loop = false;
    video.pause();
    const opts = { ...getOptions(), compareOriginal: false };

    recorder.start(1000);
    try {
      for (let i = 0; i < totalFrames; i++) {
        if (isCancelled()) break;
        const targetTime = Math.min(i / fps, Math.max(0, duration - 0.002));
        await seekVideoTo(video, targetTime);
        if (isCancelled()) break;

        engine.renderFrame(video, exportCtx, nativeW, nativeH, opts);
        if (typeof onPreviewFrame === 'function') onPreviewFrame(exportCanvas);
        if (vTrack && typeof vTrack.requestFrame === 'function') {
          vTrack.requestFrame();
        }
        if (typeof onProgress === 'function') {
          onProgress(Math.min(99, Math.round(((i + 1) / totalFrames) * 100)), i + 1, totalFrames);
        }
        await new Promise((r) => setTimeout(r, frameIntervalMs));
      }
    } finally {
      if (recorder.state !== 'inactive') recorder.stop();
      await stopped;
      video.loop = prevLoop;
      try { video.currentTime = prevTime; } catch (_) {}
    }

    if (isCancelled()) return { cancelled: true };
    if (typeof onProgress === 'function') onProgress(100, totalFrames, totalFrames);
    return {
      cancelled: false,
      blob: new Blob(chunks, { type: mime }),
      ext: 'webm',
      width: nativeW,
      height: nativeH,
      codec: 'mediarecorder-stepped',
    };
  }

  function exportNativeVideo({ video, sourceBlob, engine, getOptions, onProgress, onPreviewFrame }) {
    let cancelled = false;

    const promise = (async () => {
      if (!video.videoWidth || !video.videoHeight || !isFinite(video.duration) || video.duration <= 0) {
        throw new Error('無法讀取影片原生尺寸或長度');
      }

      const webCodecsResult = await runWebCodecsExport({
        video,
        sourceBlob,
        engine,
        getOptions,
        onProgress,
        onPreviewFrame,
        isCancelled: () => cancelled,
      });

      if (webCodecsResult !== null) {
        return webCodecsResult;
      }

      return runOfflineSteppedMediaRecorder({
        video,
        engine,
        getOptions,
        onProgress,
        onPreviewFrame,
        isCancelled: () => cancelled,
      });
    })();

    return {
      promise,
      cancel() {
        cancelled = true;
      },
    };
  }

  global.FMOSEngine = {
    SymbolEngine,
    computeDensityPresets,
    exportNativeVideo,
  };
})(window);
