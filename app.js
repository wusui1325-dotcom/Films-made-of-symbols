/**
 * FMOS — Films Made of Symbols
 * UI Controller for Video & Photo Symbol Conversion, Demo Generator & Export Orchestrator
 */

(function () {
  'use strict';

  const { SymbolEngine, computeDensityPresets, exportNativeVideo } = window.FMOSEngine;

  // DOM References
  const fileInput = document.getElementById('file-input');
  const video = document.getElementById('source-video');
  const dropzone = document.getElementById('dropzone');
  const stage = document.getElementById('stage');
  const canvasFrame = document.getElementById('canvas-frame');
  const previewCanvas = document.getElementById('preview-canvas');
  const previewCtx = previewCanvas.getContext('2d', { alpha: false });

  const btnImportTop = document.getElementById('btn-import-top');
  const btnImportMain = document.getElementById('btn-import-main');
  const btnDemoTop = document.getElementById('btn-demo-top');
  const btnDemoMain = document.getElementById('btn-demo-main');
  const btnTheme = document.getElementById('btn-theme');

  const btnPlay = document.getElementById('btn-play');
  const iconPlay = document.getElementById('icon-play');
  const iconPause = document.getElementById('icon-pause');
  const seekSlider = document.getElementById('seek-slider');
  const timeReadout = document.getElementById('time-readout');
  const btnMute = document.getElementById('btn-mute');
  const iconVolOff = document.getElementById('icon-vol-off');
  const iconVolOn = document.getElementById('icon-vol-on');
  const btnCompare = document.getElementById('btn-compare');
  const specBadge = document.getElementById('spec-badge');

  const videoOnlyEls = document.querySelectorAll('.video-only');
  const imageOnlyEls = document.querySelectorAll('.image-only');

  const modeGroup = document.getElementById('mode-group');
  const densityGroup = document.getElementById('density-group');
  const btnInvert = document.getElementById('btn-invert');
  const btnContrast = document.getElementById('btn-contrast');
  const btnSnapshot = document.getElementById('btn-snapshot');
  const btnExport = document.getElementById('btn-export');
  const btnExportLabel = document.getElementById('btn-export-label');

  const exportOverlay = document.getElementById('export-overlay');
  const exportStatusText = document.getElementById('export-status-text');
  const exportPct = document.getElementById('export-pct');
  const exportBar = document.getElementById('export-bar');
  const btnCancelExport = document.getElementById('btn-cancel-export');

  const helpPopover = document.getElementById('help-popover');
  const helpTitle = document.getElementById('help-title');
  const helpBody = document.getElementById('help-body');
  const helpClose = document.getElementById('help-close');

  const engine = new SymbolEngine();

  // App State
  const state = {
    loaded: false,
    mediaType: null, // 'video' | 'image'
    sourceBlob: null,
    sourceImage: null,
    lastMediaW: 0,
    lastMediaH: 0,
    mode: 'arrows',
    presets: computeDensityPresets(16, 9),
    densityIndex: 2,
    invert: false,
    highContrast: false,
    compareOriginal: false,
    exporting: false,
    objectUrl: null,
    activeExporter: null,
    activeHelpBtn: null,
  };

  // Concise Help Popover Copy (shown only when user clicks '?')
  const HELP_CONTENT = {
    app: {
      title: 'FMOS',
      html: '<ul><li>支援拖放、選擇或 Ctrl+V 貼上本地影片與照片，全程於瀏覽器運算，不上傳伺服器。</li><li>空白鍵：影片播放 / 暫停；點擊眼睛圖示可對照原片或原圖。</li></ul>',
    },
    mode: {
      title: '製作方式',
      html: '<ul><li><b>←↑↓→</b>：依畫面亮度梯度自動決定箭頭流向。</li><li><b>ASCII</b>：經典字元明暗階調。</li><li><b>盲文</b>：2×4 細點矩陣，保留最高輪廓細節。</li><li><b>區塊 / 網點 / 符號</b>：半色調色塊、圓點與數學符號。</li></ul>',
    },
    density: {
      title: '精細度（密度）',
      html: '依匯入影片或照片的原始長寬比（橫向 / 豎向 / 方形）自動換算 <code>欄×列</code> 網格。數值越高細節越銳利，數值越低符號越具張力。',
    },
    export: {
      title: '原生畫質匯出',
      html: '影片採離線逐格精準編碼，輸出原始解析度與完整秒數（含原音訊）；照片則直接以原始像素解析度輸出無損 PNG。',
    },
  };

  function densityIconSvg(levelIdx) {
    if (levelIdx <= 1) {
      return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/></svg>';
    }
    return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/><rect x="3" y="3" width="18" height="18" rx="2"/></svg>';
  }

  function formatTime(sec) {
    if (!isFinite(sec) || sec < 0) return '00:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function currentPreset() {
    return state.presets[state.densityIndex] || state.presets[0];
  }

  function getRenderOptions() {
    const p = currentPreset();
    return {
      mode: state.mode,
      cols: p.cols,
      rows: p.rows,
      invert: state.invert,
      highContrast: state.highContrast,
      compareOriginal: state.compareOriginal,
    };
  }

  function getActiveDimensions() {
    if (state.mediaType === 'image' && state.sourceImage) {
      return { w: state.sourceImage.naturalWidth, h: state.sourceImage.naturalHeight };
    }
    if (state.mediaType === 'video') {
      return { w: video.videoWidth, h: video.videoHeight };
    }
    return { w: 0, h: 0 };
  }

  function syncMediaModeUI() {
    const isImage = state.mediaType === 'image';
    videoOnlyEls.forEach((el) => el.classList.toggle('hidden', isImage));
    imageOnlyEls.forEach((el) => el.classList.toggle('hidden', !isImage));
    btnExportLabel.textContent = isImage ? '匯出圖片' : '匯出影片';
  }

  function renderDensityPills() {
    densityGroup.innerHTML = '';
    state.presets.forEach((p, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn mono' + (idx === state.densityIndex ? ' active' : '');
      btn.innerHTML = `${densityIconSvg(idx)}<span>${p.label}</span>`;
      btn.addEventListener('click', () => {
        if (state.exporting) return;
        state.densityIndex = idx;
        renderDensityPills();
        updateSpecBadge();
        renderSingleFrame();
      });
      densityGroup.appendChild(btn);
    });
  }

  function updateSpecBadge() {
    if (!state.loaded) {
      specBadge.textContent = '—';
      return;
    }
    const { w, h } = getActiveDimensions();
    const p = currentPreset();
    specBadge.textContent = `${w}×${h} · ${p.label}`;
  }

  function syncMediaDimensions(resetIndex) {
    const { w, h } = getActiveDimensions();
    if (!w || !h) return;

    const changed = w !== state.lastMediaW || h !== state.lastMediaH;
    state.lastMediaW = w;
    state.lastMediaH = h;

    canvasFrame.classList.toggle('portrait', h > w);

    const maxEdge = 1440;
    const scale = Math.min(1, maxEdge / Math.max(w, h));
    previewCanvas.width = Math.max(2, Math.round(w * scale));
    previewCanvas.height = Math.max(2, Math.round(h * scale));

    if (changed || resetIndex) {
      state.presets = computeDensityPresets(w, h);
      state.densityIndex = Math.min(resetIndex ? 2 : state.densityIndex, state.presets.length - 1);
      renderDensityPills();
    }
    updateSpecBadge();
  }

  function renderSingleFrame() {
    if (!state.loaded || state.exporting) return;
    if (state.mediaType === 'image' && state.sourceImage) {
      engine.renderFrame(state.sourceImage, previewCtx, previewCanvas.width, previewCanvas.height, getRenderOptions());
      return;
    }
    if (state.mediaType === 'video' && video.readyState >= 2) {
      engine.renderFrame(video, previewCtx, previewCanvas.width, previewCanvas.height, getRenderOptions());
    }
  }

  // Main Animation Loop (active for video playback)
  let loopRunning = false;
  function tick() {
    if (!loopRunning) return;
    if (state.loaded && state.mediaType === 'video' && !state.exporting && !video.paused && !video.ended && video.readyState >= 2) {
      engine.renderFrame(video, previewCtx, previewCanvas.width, previewCanvas.height, getRenderOptions());
      if (isFinite(video.duration) && video.duration > 0) {
        seekSlider.value = String(Math.round((video.currentTime / video.duration) * 1000));
        timeReadout.textContent = `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`;
      }
    }
    requestAnimationFrame(tick);
  }

  function ensureLoop() {
    if (!loopRunning) {
      loopRunning = true;
      requestAnimationFrame(tick);
    }
  }

  function syncPlayIcons() {
    const playing = !video.paused && !video.ended;
    iconPlay.classList.toggle('hidden', playing);
    iconPause.classList.toggle('hidden', !playing);
  }

  function syncMuteIcons() {
    iconVolOff.classList.toggle('hidden', !video.muted);
    iconVolOn.classList.toggle('hidden', video.muted);
  }

  function loadImageBlob(blob) {
    if (state.exporting) return;
    video.pause();
    if (state.objectUrl) {
      URL.revokeObjectURL(state.objectUrl);
    }
    const url = URL.createObjectURL(blob);
    state.objectUrl = url;
    state.sourceBlob = blob;

    const img = new Image();
    img.onload = () => {
      state.loaded = true;
      state.mediaType = 'image';
      state.sourceImage = img;

      syncMediaModeUI();
      syncMediaDimensions(true);

      dropzone.classList.add('hidden');
      stage.classList.remove('hidden');
      btnExport.disabled = false;
      btnSnapshot.disabled = true;

      renderSingleFrame();
    };
    img.onerror = () => {
      alert('無法讀取此圖片檔案');
    };
    img.src = url;
  }

  function loadVideoBlob(blob) {
    if (state.exporting) return;
    if (state.objectUrl) {
      URL.revokeObjectURL(state.objectUrl);
    }
    state.sourceImage = null;
    state.mediaType = 'video';
    state.sourceBlob = blob;
    state.objectUrl = URL.createObjectURL(blob);
    video.src = state.objectUrl;
    video.load();
  }

  function loadMediaFile(file) {
    if (!file || state.exporting) return;
    if (file.type.startsWith('image/')) {
      loadImageBlob(file);
    } else if (file.type.startsWith('video/')) {
      loadVideoBlob(file);
    }
  }

  video.addEventListener('loadedmetadata', () => {
    if (state.mediaType !== 'video') return;
    state.loaded = true;
    syncMediaModeUI();
    syncMediaDimensions(true);

    dropzone.classList.add('hidden');
    stage.classList.remove('hidden');
    btnExport.disabled = false;
    btnSnapshot.disabled = false;

    timeReadout.textContent = `00:00 / ${formatTime(video.duration)}`;
    seekSlider.value = '0';

    ensureLoop();
    video.play().then(syncPlayIcons).catch(() => {
      syncPlayIcons();
      renderSingleFrame();
    });
  });

  video.addEventListener('resize', () => {
    if (!state.loaded || state.mediaType !== 'video') return;
    syncMediaDimensions(false);
    renderSingleFrame();
  });

  video.addEventListener('loadeddata', () => {
    if (state.mediaType !== 'video') return;
    syncMediaDimensions(false);
    renderSingleFrame();
  });
  video.addEventListener('seeked', () => {
    if (state.mediaType === 'video') renderSingleFrame();
  });
  video.addEventListener('play', syncPlayIcons);
  video.addEventListener('pause', syncPlayIcons);

  // Import Triggers
  const openPicker = () => {
    if (!state.exporting) fileInput.click();
  };
  btnImportTop.addEventListener('click', openPicker);
  btnImportMain.addEventListener('click', openPicker);

  fileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) loadMediaFile(file);
    fileInput.value = '';
  });

  // Clipboard Paste Support (Ctrl+V / Cmd+V for images)
  window.addEventListener('paste', (e) => {
    if (state.exporting || !e.clipboardData) return;
    const items = e.clipboardData.items || [];
    for (const item of items) {
      if (item.type && (item.type.startsWith('image/') || item.type.startsWith('video/'))) {
        const file = item.getAsFile();
        if (file) {
          loadMediaFile(file);
          break;
        }
      }
    }
  });

  // Drag & Drop anywhere on window (Video & Image)
  let dragCounter = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragCounter++;
    dropzone.classList.add('dragover');
  });
  window.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragCounter = Math.max(0, dragCounter - 1);
    if (dragCounter === 0) dropzone.classList.remove('dragover');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragCounter = 0;
    dropzone.classList.remove('dragover');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) loadMediaFile(file);
  });

  // Procedural Demo Video Generator
  async function generateDemoVideo() {
    if (state.exporting) return;
    btnDemoTop.disabled = true;
    btnDemoMain.disabled = true;

    try {
      const w = 960;
      const h = 540;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');

      const stream = c.captureStream(30);
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
        ? 'video/webm;codecs=vp8'
        : 'video/webm';
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4_000_000 });
      const chunks = [];
      rec.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };

      const done = new Promise((res) => { rec.onstop = () => res(new Blob(chunks, { type: mime })); });
      rec.start();

      const totalFrames = 150;
      for (let f = 0; f < totalFrames; f++) {
        const t = (f / totalFrames) * Math.PI * 2;
        ctx.fillStyle = '#080808';
        ctx.fillRect(0, 0, w, h);

        for (let i = 0; i < 6; i++) {
          const ang = t + (i * Math.PI * 2) / 6;
          const x = w * 0.5 + Math.cos(ang) * (w * 0.28);
          const y = h * 0.5 + Math.sin(ang * 2) * (h * 0.24);
          const r = 58 + Math.sin(t * 2 + i) * 22;
          const grad = ctx.createRadialGradient(x - r * 0.25, y - r * 0.25, r * 0.1, x, y, r);
          grad.addColorStop(0, '#ffffff');
          grad.addColorStop(0.55, '#999999');
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.save();
        ctx.translate(w / 2, h / 2);
        ctx.rotate(t * 0.5);
        const barGrad = ctx.createLinearGradient(-w * 0.4, 0, w * 0.4, 0);
        barGrad.addColorStop(0, 'rgba(255,255,255,0)');
        barGrad.addColorStop(0.5, 'rgba(255,255,255,0.88)');
        barGrad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = barGrad;
        ctx.fillRect(-w * 0.4, -22, w * 0.8, 44);
        ctx.restore();

        await new Promise((r) => setTimeout(r, 24));
      }

      rec.stop();
      const blob = await done;
      loadVideoBlob(blob);
    } finally {
      btnDemoTop.disabled = false;
      btnDemoMain.disabled = false;
    }
  }

  btnDemoTop.addEventListener('click', generateDemoVideo);
  btnDemoMain.addEventListener('click', generateDemoVideo);

  // Playback Controls
  btnPlay.addEventListener('click', () => {
    if (!state.loaded || state.mediaType !== 'video' || state.exporting) return;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  });

  seekSlider.addEventListener('input', () => {
    if (!state.loaded || state.mediaType !== 'video' || state.exporting || !isFinite(video.duration)) return;
    const t = (Number(seekSlider.value) / 1000) * video.duration;
    video.currentTime = t;
    timeReadout.textContent = `${formatTime(t)} / ${formatTime(video.duration)}`;
  });

  btnMute.addEventListener('click', () => {
    video.muted = !video.muted;
    syncMuteIcons();
  });

  btnCompare.addEventListener('click', () => {
    state.compareOriginal = !state.compareOriginal;
    btnCompare.classList.toggle('active', state.compareOriginal);
    renderSingleFrame();
  });

  // Mode Selection
  modeGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-mode]');
    if (!btn || state.exporting) return;
    state.mode = btn.dataset.mode;
    modeGroup.querySelectorAll('button[data-mode]').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
    renderSingleFrame();
  });

  // Invert & Contrast Toggles
  btnInvert.addEventListener('click', () => {
    if (state.exporting) return;
    state.invert = !state.invert;
    btnInvert.classList.toggle('active', state.invert);
    btnInvert.setAttribute('aria-pressed', String(state.invert));
    renderSingleFrame();
  });

  btnContrast.addEventListener('click', () => {
    if (state.exporting) return;
    state.highContrast = !state.highContrast;
    btnContrast.classList.toggle('active', state.highContrast);
    btnContrast.setAttribute('aria-pressed', String(state.highContrast));
    renderSingleFrame();
  });

  // Native-Resolution PNG Export Helper (used for both Photo Export & Video Snapshot)
  function exportNativeImagePNG(sourceEl, nativeW, nativeH) {
    const out = document.createElement('canvas');
    out.width = nativeW;
    out.height = nativeH;
    const ctx = out.getContext('2d', { alpha: false });
    engine.renderFrame(sourceEl, ctx, nativeW, nativeH, {
      ...getRenderOptions(),
      compareOriginal: false,
    });
    const p = currentPreset();
    const filename = `fmos_${state.mode}_${p.cols}x${p.rows}_${nativeW}x${nativeH}.png`;
    if (typeof out.toBlob === 'function') {
      out.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      }, 'image/png');
    } else {
      const a = document.createElement('a');
      a.href = out.toDataURL('image/png');
      a.download = filename;
      a.click();
    }
  }

  // Video Snapshot Button
  btnSnapshot.addEventListener('click', () => {
    if (!state.loaded || state.mediaType !== 'video' || state.exporting) return;
    exportNativeImagePNG(video, video.videoWidth, video.videoHeight);
  });

  // Primary Export Button (Native-Resolution Photo PNG or Offline Frame-Accurate Video)
  btnExport.addEventListener('click', async () => {
    if (!state.loaded || state.exporting) return;

    if (state.mediaType === 'image' && state.sourceImage) {
      exportNativeImagePNG(state.sourceImage, state.sourceImage.naturalWidth, state.sourceImage.naturalHeight);
      return;
    }

    state.exporting = true;
    btnExport.disabled = true;
    btnSnapshot.disabled = true;
    exportOverlay.classList.remove('hidden');
    exportStatusText.textContent = `原畫質匯出 ${video.videoWidth}×${video.videoHeight}`;
    exportPct.textContent = '0%';
    exportBar.style.width = '0%';

    const exporter = exportNativeVideo({
      video,
      sourceBlob: state.sourceBlob,
      engine,
      getOptions: getRenderOptions,
      onProgress: (pct, curFrame, totalFrames) => {
        exportPct.textContent = curFrame && totalFrames
          ? `${pct}% (${curFrame}/${totalFrames})`
          : `${pct}%`;
        exportBar.style.width = `${pct}%`;
      },
      onPreviewFrame: (exportCanvas) => {
        previewCtx.drawImage(exportCanvas, 0, 0, previewCanvas.width, previewCanvas.height);
      },
    });
    state.activeExporter = exporter;

    try {
      const res = await exporter.promise;
      if (!res.cancelled && res.blob) {
        const p = currentPreset();
        const url = URL.createObjectURL(res.blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `fmos_${state.mode}_${p.cols}x${p.rows}_${res.width}x${res.height}.${res.ext}`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      }
    } catch (err) {
      console.error('Export error:', err);
      alert('匯出時發生錯誤：' + (err.message || err));
    } finally {
      state.exporting = false;
      state.activeExporter = null;
      exportOverlay.classList.add('hidden');
      btnExport.disabled = false;
      btnSnapshot.disabled = false;
      syncPlayIcons();
      renderSingleFrame();
    }
  });

  btnCancelExport.addEventListener('click', () => {
    if (state.activeExporter) {
      state.activeExporter.cancel();
    }
  });

  // Theme Toggle (Monochrome Light / Dark)
  btnTheme.addEventListener('click', () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    document.documentElement.setAttribute('data-theme', isDark ? 'light' : 'dark');
  });

  // Circular '?' Help Popover
  function closeHelp() {
    helpPopover.classList.add('hidden');
    if (state.activeHelpBtn) {
      state.activeHelpBtn.setAttribute('aria-expanded', 'false');
      state.activeHelpBtn = null;
    }
  }

  document.querySelectorAll('.help-btn[data-help]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.activeHelpBtn === btn) {
        closeHelp();
        return;
      }
      closeHelp();
      const key = btn.dataset.help;
      const item = HELP_CONTENT[key];
      if (!item) return;

      helpTitle.textContent = item.title;
      helpBody.innerHTML = item.html;
      helpPopover.classList.remove('hidden');
      btn.setAttribute('aria-expanded', 'true');
      state.activeHelpBtn = btn;

      const rect = btn.getBoundingClientRect();
      const popW = helpPopover.offsetWidth;
      const popH = helpPopover.offsetHeight;
      let left = rect.left + rect.width / 2 - popW / 2;
      left = Math.max(12, Math.min(window.innerWidth - popW - 12, left));
      let top = rect.bottom + 8;
      if (top + popH > window.innerHeight - 12) {
        top = Math.max(12, rect.top - popH - 8);
      }
      helpPopover.style.left = `${left}px`;
      helpPopover.style.top = `${top}px`;
    });
  });

  helpClose.addEventListener('click', closeHelp);
  document.addEventListener('click', (e) => {
    if (!helpPopover.classList.contains('hidden') && !helpPopover.contains(e.target)) {
      closeHelp();
    }
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') {
      closeHelp();
      return;
    }
    if (e.code === 'Space' && state.loaded && state.mediaType === 'video' && !state.exporting && e.target.tagName !== 'BUTTON') {
      e.preventDefault();
      if (video.paused) video.play().catch(() => {});
      else video.pause();
    }
  });

  // Initial Density Pills (16:9 default before media is loaded)
  renderDensityPills();
  syncMuteIcons();
})();
