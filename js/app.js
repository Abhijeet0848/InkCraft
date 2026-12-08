import { parseVerbatimNotes } from './parser.js';
import { drawDiagram, paginateNotes } from './layout.js';
import { renderPreviewPages } from './preview.js';
import { exportHandwrittenPdf } from './pdf.js';
import {
  ALL_TEMPLATE_CHARS,
  clearMyFontProfile,
  exportMyFontJson,
  generateTemplateSheetDataUrl,
  getMyFontGlyphCount,
  getMyFontProfile,
  importMyFontJson,
  loadMyFontProfile,
  preloadAllMyFontMasks,
  saveMyFontProfile,
  setMyFontGlyph,
} from './myfont.js';
import {
  detectPlainPaperBoxes,
  extractFromPlainPaperBoxes,
  extractFromSingleCharCanvas,
  extractFromTemplatePhoto,
} from './myfont-extractor.js';
import {
  COLOR_PALETTES,
  HANDWRITING_FONTS,
  PAGE_SIZES,
  PAPER_STYLES,
} from './themes.js';

const STORAGE_KEY = 'handwritten_color_notes_state_v2';
const LEGACY_STORAGE_KEY = 'handwritten_color_notes_state_v1';

const DEFAULT_SETTINGS = {
  fontId: 'kalam',
  paperStyle: 'indianRegister',
  paletteId: 'indianTopper',
  customColors: null,
  pageSize: 'a4',
  fontSize: 17,
  lineSpacing: 32,
  inkOpacity: 0.94,
  smartColorize: true,
  autoDiagrams: true,
  sectionMindMaps: true,
  naturalTilt: false,
  spiralHoles: true,
  showPageNumbers: true,
  showHeader: true,
  noteTitle: 'Study Notes',
  noteDate: new Date().toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }),
  zoom: 'fit',
};

const state = {
  rawText: '',
  settings: { ...DEFAULT_SETTINGS },
  lineOverrides: {},
  manualHighlights: {}, // { [lineIndex]: [{ start, end, highlight }] }
  customAttachments: [], // [{ id, type, afterLineIndex, caption, size, blendPaper, dataUrl, aspectRatio, diagramSpec }]
  lastLayout: null,
  activeLineIndex: null,
  pendingUploadImage: null, // { dataUrl, aspectRatio }
};

const els = {};

function loadSavedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      // Preserve pasted text from v1 while upgrading visual defaults
      const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw);
        if (typeof legacy.rawText === 'string') state.rawText = legacy.rawText;
      }
      return;
    }
    const parsed = JSON.parse(raw);
    if (typeof parsed.rawText === 'string') state.rawText = parsed.rawText;
    if (parsed.settings) {
      state.settings = { ...DEFAULT_SETTINGS, ...parsed.settings };
    }
    if (typeof window !== 'undefined' && window.innerWidth <= 900) {
      state.settings.zoom = 'fit';
    }
    if (parsed.lineOverrides) state.lineOverrides = parsed.lineOverrides;
    if (parsed.manualHighlights) state.manualHighlights = parsed.manualHighlights;
    if (Array.isArray(parsed.customAttachments)) {
      state.customAttachments = parsed.customAttachments;
    }
  } catch {
    // Ignore storage errors
  }
}

function saveState() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        rawText: state.rawText,
        settings: state.settings,
        lineOverrides: state.lineOverrides,
        manualHighlights: state.manualHighlights,
        customAttachments: state.customAttachments,
      })
    );
  } catch {
    // Retry saving without large images if localStorage quota exceeded
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          rawText: state.rawText,
          settings: state.settings,
          lineOverrides: state.lineOverrides,
          manualHighlights: state.manualHighlights,
          customAttachments: state.customAttachments.filter((a) => a.type === 'custom-diagram'),
        })
      );
    } catch {
      // Ignore quota errors
    }
  }
}

function getActivePalette() {
  const base = COLOR_PALETTES[state.settings.paletteId] || COLOR_PALETTES.indianTopper;
  if (!state.settings.customColors) return base;
  return { ...base, ...state.settings.customColors };
}

const INDIAN_QUICK_LABELS = {
  kalam: 'Gel Pen (Kalam)',
  playpen: 'Topper Neat (Playpen)',
  dekko: 'Notebook (Dekko)',
  badscript: 'Convent Cursive',
  marck: 'Fast Register',
  edunsw: 'School Print-Cursive',
  tillana: 'Bold Marker (Tillana)',
  amita: 'Nib/Fountain (Amita)',
};

function populateSelectOptions() {
  els.fontSelect.innerHTML = HANDWRITING_FONTS.map(
    (f) => `<option value="${f.id}">${f.name}</option>`
  ).join('');

  els.indianFontPills.innerHTML = Object.entries(INDIAN_QUICK_LABELS)
    .map(([id, label]) => {
      const f = HANDWRITING_FONTS.find((item) => item.id === id);
      return `<button type="button" class="font-pill" data-font-pill="${id}" style="font-family:${f.css}" title="${f.name}">${label}</button>`;
    })
    .join('');

  els.paperSelect.innerHTML = Object.values(PAPER_STYLES)
    .map((p) => `<option value="${p.id}">${p.name}</option>`)
    .join('');

  els.paletteSelect.innerHTML = Object.values(COLOR_PALETTES)
    .map((c) => `<option value="${c.id}">${c.name}</option>`)
    .join('');

  els.pageSizeSelect.innerHTML = Object.values(PAGE_SIZES)
    .map((s) => `<option value="${s.id}">${s.name}</option>`)
    .join('');
}

function syncControlsFromState() {
  const s = state.settings;
  els.noteInput.value = state.rawText;
  els.fontSelect.value = s.fontId;
  els.indianFontPills.querySelectorAll('[data-font-pill]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.fontPill === s.fontId);
  });
  els.paperSelect.value = s.paperStyle;
  els.paletteSelect.value = s.paletteId;
  els.pageSizeSelect.value = s.pageSize;

  els.fontSizeInput.value = String(s.fontSize);
  els.fontSizeVal.textContent = `${s.fontSize}px`;

  els.lineSpacingInput.value = String(s.lineSpacing);
  els.lineSpacingVal.textContent = `${s.lineSpacing}px`;

  els.inkOpacityInput.value = String(Math.round(s.inkOpacity * 100));
  els.inkOpacityVal.textContent = `${Math.round(s.inkOpacity * 100)}%`;

  els.smartColorizeToggle.checked = s.smartColorize;
  els.autoDiagramsToggle.checked = s.autoDiagrams;
  els.sectionMindMapsToggle.checked = s.sectionMindMaps;
  els.naturalTiltToggle.checked = s.naturalTilt;
  els.spiralHolesToggle.checked = s.spiralHoles;
  els.pageNumbersToggle.checked = s.showPageNumbers;
  els.showHeaderToggle.checked = s.showHeader;

  els.noteTitleInput.value = s.noteTitle;
  els.noteDateInput.value = s.noteDate;
  els.headerFields.classList.toggle('is-hidden', !s.showHeader);

  const pal = getActivePalette();
  els.colorBody.value = pal.bodyInk;
  els.colorHeading.value = pal.headingInk;
  els.colorSubheading.value = pal.subheadingInk;
  els.colorAccent.value = pal.accentInk;
  els.colorMarker.value = pal.markerInk;
}

function applyZoom() {
  const pagesWrap = els.previewPages;
  const spacer = els.previewScaleSpacer;
  const viewport = els.previewViewport;
  const geom = state.lastLayout ? state.lastLayout.geometry : null;
  const pageWidth = geom ? geom.pageSize.widthPx : 794;
  const mode = state.settings.zoom;

  const cs = getComputedStyle(viewport);
  const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  const avail = Math.max(180, viewport.clientWidth - padX - 4);

  let scale = 1;
  if (mode === 'fit') {
    scale = Math.min(1, avail / pageWidth);
  } else {
    scale = Number(mode) || 1;
  }

  const scaledWidth = Math.ceil(pageWidth * scale);
  spacer.style.width = `${scaledWidth}px`;
  spacer.style.margin = '0 auto';

  pagesWrap.style.width = `${pageWidth}px`;
  pagesWrap.style.transform = `scale(${scale.toFixed(4)})`;
  pagesWrap.style.transformOrigin = 'top left';

  // Adjust wrapper height so scrolling matches scaled pages
  requestAnimationFrame(() => {
    const unscaledHeight = pagesWrap.scrollHeight;
    spacer.style.height = `${Math.ceil(unscaledHeight * scale) + 12}px`;
  });

  document.querySelectorAll('.zoom-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.zoom === String(mode));
  });
}

function renderAll() {
  const parsed = parseVerbatimNotes(state.rawText, {
    smartColorize: state.settings.smartColorize,
    lineOverrides: state.lineOverrides,
    manualHighlights: state.manualHighlights,
  });

  const layout = paginateNotes(parsed.lines, state.settings, state.customAttachments);
  state.lastLayout = layout;

  const palette = getActivePalette();
  renderPreviewPages(els.previewPages, layout, palette, state.settings, {
    onLineClick: openLinePopover,
    onRemoveAttachment: removeAttachmentById,
  });

  renderAttachmentList();

  // Update verbatim & stats badges
  els.verbatimBadge.textContent = parsed.verbatimVerified
    ? '100% Verbatim • 0 Changes'
    : 'Verbatim Check Failed';
  els.verbatimBadge.classList.toggle('verified', parsed.verbatimVerified);

  const diagText =
    layout.diagramCount > 0 ? ` · ${layout.diagramCount} auto-diagrams` : '';
  const attText =
    state.customAttachments.length > 0
      ? ` · ${state.customAttachments.length} added`
      : '';
  els.statsText.textContent = `${parsed.wordCount} words · ${parsed.charCount} chars · ${layout.totalPages} ${
    layout.totalPages === 1 ? 'page' : 'pages'
  }${diagText}${attText}`;

  applyZoom();
  saveState();
}

function removeAttachmentById(id) {
  state.customAttachments = state.customAttachments.filter((a) => a.id !== id);
  renderAll();
  showToast('Removed item from notes.');
}

function renderAttachmentList() {
  if (!els.attachmentList) return;
  if (state.customAttachments.length === 0) {
    els.attachmentList.innerHTML =
      '<div class="attachment-sub">No pictures or custom drawings added yet.</div>';
    return;
  }

  const lines = state.rawText.replace(/\r\n?/g, '\n').split('\n');
  els.attachmentList.innerHTML = '';

  state.customAttachments.forEach((att, idx) => {
    const item = document.createElement('div');
    item.className = 'attachment-item';

    const info = document.createElement('div');
    info.className = 'attachment-item-info';

    if (att.dataUrl) {
      const thumb = document.createElement('img');
      thumb.className = 'attachment-thumb';
      thumb.src = att.dataUrl;
      thumb.alt = '';
      info.appendChild(thumb);
    }

    const meta = document.createElement('div');
    meta.className = 'attachment-meta';
    const title = document.createElement('div');
    title.className = 'attachment-title';
    title.textContent =
      att.caption ||
      (att.type === 'sketch'
        ? `Hand Sketch #${idx + 1}`
        : att.type === 'custom-diagram'
        ? att.diagramSpec?.title || `Diagram #${idx + 1}`
        : `Picture #${idx + 1}`);

    const sub = document.createElement('div');
    sub.className = 'attachment-sub';
    let locLabel = 'End of notes';
    if (att.afterLineIndex < 0) locLabel = 'Top of Page 1';
    else if (att.afterLineIndex < lines.length) {
      const preview = (lines[att.afterLineIndex] || '').trim().slice(0, 26);
      locLabel = `After line ${att.afterLineIndex + 1}${preview ? `: "${preview}..."` : ''}`;
    }
    sub.textContent = locLabel;

    meta.appendChild(title);
    meta.appendChild(sub);
    info.appendChild(meta);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'chip-btn danger';
    del.textContent = 'Remove';
    del.addEventListener('click', () => removeAttachmentById(att.id));

    item.appendChild(info);
    item.appendChild(del);
    els.attachmentList.appendChild(item);
  });
}

function openLinePopover(lineIndex, rowEl) {
  state.activeLineIndex = lineIndex;
  const rect = rowEl.getBoundingClientRect();
  const pop = els.linePopover;

  const currentOverride = state.lineOverrides[lineIndex] || 'auto';
  pop.querySelectorAll('[data-override]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.override === currentOverride);
  });

  pop.classList.remove('hidden');
  const top = Math.min(window.innerHeight - pop.offsetHeight - 12, Math.max(12, rect.bottom + 6));
  const left = Math.min(window.innerWidth - pop.offsetWidth - 12, Math.max(12, rect.left));
  pop.style.top = `${top}px`;
  pop.style.left = `${left}px`;
}

function closeLinePopover() {
  els.linePopover.classList.add('hidden');
  state.activeLineIndex = null;
}

/**
 * Maps a character selection inside the paste textarea onto per-line highlight ranges
 * without modifying a single character of state.rawText.
 */
function highlightTextareaSelection(highlightColor) {
  const ta = els.noteInput;
  const selStart = ta.selectionStart;
  const selEnd = ta.selectionEnd;

  if (selStart === selEnd) {
    showToast('Select some text in the paste box first, then click a highlighter color.');
    return;
  }

  const normalized = state.rawText.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const lineLen = lines[i].length;
    const lineStart = offset;
    const lineEnd = offset + lineLen;

    const overlapStart = Math.max(selStart, lineStart);
    const overlapEnd = Math.min(selEnd, lineEnd);

    if (overlapEnd > overlapStart) {
      const relStart = overlapStart - lineStart;
      const relEnd = overlapEnd - lineStart;
      if (!state.manualHighlights[i]) state.manualHighlights[i] = [];

      if (highlightColor === 'none') {
        state.manualHighlights[i] = state.manualHighlights[i].filter(
          (r) => r.end <= relStart || r.start >= relEnd
        );
        if (state.manualHighlights[i].length === 0) {
          delete state.manualHighlights[i];
        }
      } else {
        state.manualHighlights[i].push({
          start: relStart,
          end: relEnd,
          highlight: highlightColor,
        });
      }
    }

    offset = lineEnd + 1; // +1 for '\n'
  }

  renderAll();
  showToast(
    highlightColor === 'none'
      ? 'Removed highlight from selection.'
      : `Highlighted selection (${highlightColor}) — content unchanged!`
  );
}

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.remove('show');
  }, 2600);
}

function bindEvents() {
  // Pasted content edits: reset manual offsets cleanly if line count shifts wildly, or keep safely
  let inputTimer = null;
  els.noteInput.addEventListener('input', () => {
    const prevLineCount = state.rawText.split(/\r\n?|\n/).length;
    state.rawText = els.noteInput.value;
    const newLineCount = state.rawText.split(/\r\n?|\n/).length;
    if (prevLineCount !== newLineCount) {
      state.manualHighlights = {};
    }
    clearTimeout(inputTimer);
    inputTimer = setTimeout(renderAll, 90);
  });

  // Sidebar 3-step tabs (1. Paste | 2. Style | 3. Media)
  const switchSideTab = (tabName) => {
    document.querySelectorAll('[data-side-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.sideTab === tabName);
    });
    document.getElementById('sideTabPaste').classList.toggle('hidden', tabName !== 'paste');
    document.getElementById('sideTabStyle').classList.toggle('hidden', tabName !== 'style');
    document.getElementById('sideTabMedia').classList.toggle('hidden', tabName !== 'media');
  };
  document.querySelectorAll('[data-side-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchSideTab(btn.dataset.sideTab));
  });

  els.btnPasteClipboard.addEventListener('click', async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip) {
        showToast('Clipboard is empty.');
        return;
      }
      state.rawText = clip;
      state.lineOverrides = {};
      state.manualHighlights = {};
      els.noteInput.value = clip;
      renderAll();
      showToast('Pasted from clipboard verbatim!');
    } catch {
      els.noteInput.focus();
      showToast('Press Ctrl+V inside the box to paste your notes.');
    }
  });

  els.btnClearText.addEventListener('click', () => {
    state.rawText = '';
    state.lineOverrides = {};
    state.manualHighlights = {};
    els.noteInput.value = '';
    els.noteInput.focus();
    renderAll();
  });

  els.fileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      state.rawText = String(reader.result || '');
      state.lineOverrides = {};
      state.manualHighlights = {};
      els.noteInput.value = state.rawText;
      renderAll();
      showToast(`Loaded "${file.name}" verbatim.`);
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  // Highlighter brush buttons on selected text
  document.querySelectorAll('[data-hl-brush]').forEach((btn) => {
    btn.addEventListener('click', () => {
      highlightTextareaSelection(btn.dataset.hlBrush);
    });
  });

  // Typography & paper controls
  els.fontSelect.addEventListener('change', () => {
    state.settings.fontId = els.fontSelect.value;
    syncControlsFromState();
    renderAll();
    if (state.settings.fontId === 'myhandwriting' && getMyFontGlyphCount() === 0) {
      openMyFontModal('plain');
      showToast('Upload a photo of your 0–9 and A–Z / a–z handwriting to begin!');
    }
  });
  els.indianFontPills.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-font-pill]');
    if (!btn) return;
    state.settings.fontId = btn.dataset.fontPill;
    syncControlsFromState();
    renderAll();
  });
  els.paperSelect.addEventListener('change', () => {
    state.settings.paperStyle = els.paperSelect.value;
    renderAll();
  });
  els.pageSizeSelect.addEventListener('change', () => {
    state.settings.pageSize = els.pageSizeSelect.value;
    renderAll();
  });
  els.paletteSelect.addEventListener('change', () => {
    state.settings.paletteId = els.paletteSelect.value;
    state.settings.customColors = null;
    syncControlsFromState();
    renderAll();
  });

  // Custom ink pickers & sliders (debounced for smooth dragging on large docs)
  let styleRenderTimer = null;
  const scheduleStyleRender = () => {
    clearTimeout(styleRenderTimer);
    styleRenderTimer = setTimeout(renderAll, 55);
  };

  const handleCustomColor = () => {
    const base = COLOR_PALETTES[state.settings.paletteId] || COLOR_PALETTES.indianTopper;
    state.settings.customColors = {
      ...base,
      bodyInk: els.colorBody.value,
      headingInk: els.colorHeading.value,
      subheadingInk: els.colorSubheading.value,
      accentInk: els.colorAccent.value,
      markerInk: els.colorMarker.value,
    };
    scheduleStyleRender();
  };
  [els.colorBody, els.colorHeading, els.colorSubheading, els.colorAccent, els.colorMarker].forEach(
    (picker) => picker.addEventListener('input', handleCustomColor)
  );

  els.fontSizeInput.addEventListener('input', () => {
    state.settings.fontSize = Number(els.fontSizeInput.value);
    els.fontSizeVal.textContent = `${state.settings.fontSize}px`;
    scheduleStyleRender();
  });

  els.lineSpacingInput.addEventListener('input', () => {
    state.settings.lineSpacing = Number(els.lineSpacingInput.value);
    els.lineSpacingVal.textContent = `${state.settings.lineSpacing}px`;
    scheduleStyleRender();
  });

  els.inkOpacityInput.addEventListener('input', () => {
    const pct = Number(els.inkOpacityInput.value);
    state.settings.inkOpacity = pct / 100;
    els.inkOpacityVal.textContent = `${pct}%`;
    scheduleStyleRender();
  });

  els.smartColorizeToggle.addEventListener('change', () => {
    state.settings.smartColorize = els.smartColorizeToggle.checked;
    renderAll();
  });
  els.autoDiagramsToggle.addEventListener('change', () => {
    state.settings.autoDiagrams = els.autoDiagramsToggle.checked;
    renderAll();
  });
  els.sectionMindMapsToggle.addEventListener('change', () => {
    state.settings.sectionMindMaps = els.sectionMindMapsToggle.checked;
    renderAll();
  });
  els.naturalTiltToggle.addEventListener('change', () => {
    state.settings.naturalTilt = els.naturalTiltToggle.checked;
    renderAll();
  });
  els.spiralHolesToggle.addEventListener('change', () => {
    state.settings.spiralHoles = els.spiralHolesToggle.checked;
    renderAll();
  });
  els.pageNumbersToggle.addEventListener('change', () => {
    state.settings.showPageNumbers = els.pageNumbersToggle.checked;
    renderAll();
  });
  els.showHeaderToggle.addEventListener('change', () => {
    state.settings.showHeader = els.showHeaderToggle.checked;
    els.headerFields.classList.toggle('is-hidden', !state.settings.showHeader);
    renderAll();
  });

  els.noteTitleInput.addEventListener('input', () => {
    state.settings.noteTitle = els.noteTitleInput.value;
    scheduleStyleRender();
  });
  els.noteDateInput.addEventListener('input', () => {
    state.settings.noteDate = els.noteDateInput.value;
    scheduleStyleRender();
  });

  // Zoom controls
  document.querySelectorAll('.zoom-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.settings.zoom = btn.dataset.zoom;
      applyZoom();
      saveState();
    });
  });

  let lastWinW = typeof window !== 'undefined' ? window.innerWidth : 1200;
  window.addEventListener('resize', () => {
    if (window.innerWidth <= 900 && lastWinW > 900) {
      state.settings.zoom = 'fit';
    }
    lastWinW = window.innerWidth;
    applyZoom();
  });

  // Line override popover
  els.linePopover.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target.id === 'btnPopoverPicture' && state.activeLineIndex !== null) {
      const lineIdx = state.activeLineIndex;
      closeLinePopover();
      openMediaModal('picture', lineIdx);
      return;
    }
    if (e.target.id === 'btnPopoverDiagram' && state.activeLineIndex !== null) {
      const lineIdx = state.activeLineIndex;
      closeLinePopover();
      openMediaModal('sketch', lineIdx);
      return;
    }

    const btn = e.target.closest('[data-override]');
    if (!btn || state.activeLineIndex === null) return;
    const mode = btn.dataset.override;
    if (mode === 'auto') {
      delete state.lineOverrides[state.activeLineIndex];
    } else {
      state.lineOverrides[state.activeLineIndex] = mode;
    }
    closeLinePopover();
    renderAll();
  });

  document.addEventListener('click', () => closeLinePopover());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeLinePopover();
      closeMediaModal();
      closeMyFontModal();
    }
  });

  setupMediaStudioEvents();
  setupMyFontStudioEvents();

  // Reset overrides button
  els.btnResetOverrides.addEventListener('click', () => {
    state.lineOverrides = {};
    state.manualHighlights = {};
    renderAll();
    showToast('Reset all manual line styles & highlights.');
  });

  // Download / Generate PDF (header + sidebar buttons)
  const handleGeneratePdf = async (triggerBtn) => {
    if (!state.lastLayout) return;
    if (!state.rawText.trim() && state.customAttachments.length === 0) {
      showToast('Paste some notes or add a picture/diagram first!');
      els.noteInput.focus();
      return;
    }
    const origText = triggerBtn.innerHTML;
    els.btnDownloadPdf.disabled = true;
    els.btnSidebarGeneratePdf.disabled = true;

    try {
      const result = await exportHandwrittenPdf(
        state.lastLayout,
        getActivePalette(),
        state.settings,
        (curr, total) => {
          triggerBtn.innerHTML = `<span class="spinner"></span> Generating Page ${curr}/${total}...`;
        }
      );
      showToast(`Generated ${result.filename} (${result.pageCount} pages)!`);
    } catch (err) {
      console.error('PDF export failed:', err);
      showToast('PDF export encountered an error. Try Print / Save PDF.');
    } finally {
      els.btnDownloadPdf.disabled = false;
      els.btnSidebarGeneratePdf.disabled = false;
      triggerBtn.innerHTML = origText;
    }
  };

  els.btnDownloadPdf.addEventListener('click', () => handleGeneratePdf(els.btnDownloadPdf));
  els.btnSidebarGeneratePdf.addEventListener('click', () =>
    handleGeneratePdf(els.btnSidebarGeneratePdf)
  );

  // Vector Print / Save PDF
  els.btnPrintPdf.addEventListener('click', () => {
    window.print();
  });
}

function populatePlacementOptions(defaultLineIdx = null) {
  const lines = state.rawText.replace(/\r\n?/g, '\n').split('\n');
  const options = [
    `<option value="-1">Top of Page 1 (Before notes)</option>`,
    `<option value="999999">End of Notes (After last line)</option>`,
  ];

  lines.forEach((txt, i) => {
    const trimmed = txt.trim();
    if (!trimmed && i !== defaultLineIdx) return;
    const label = trimmed ? trimmed.slice(0, 46) : '(blank line)';
    options.push(`<option value="${i}">After Line ${i + 1}: ${label.replace(/</g, '&lt;')}</option>`);
  });

  els.mediaPlacementSelect.innerHTML = options.join('');
  if (defaultLineIdx !== null && defaultLineIdx !== undefined) {
    els.mediaPlacementSelect.value = String(defaultLineIdx);
  } else {
    els.mediaPlacementSelect.value = '999999';
  }
}

function switchMediaTab(tabName) {
  document.querySelectorAll('[data-media-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mediaTab === tabName);
  });
  document.getElementById('tabPicture').classList.toggle('hidden', tabName !== 'picture');
  document.getElementById('tabSketch').classList.toggle('hidden', tabName !== 'sketch');
  document.getElementById('tabBuilder').classList.toggle('hidden', tabName !== 'builder');

  const isBuilder = tabName === 'builder';
  els.mediaSizeField.classList.toggle('hidden', isBuilder);
  els.mediaCaptionField.classList.toggle('hidden', isBuilder);
  if (isBuilder) updateBuilderPreview();
}

function openMediaModal(tabName = 'picture', afterLineIdx = null) {
  populatePlacementOptions(afterLineIdx);
  els.mediaCaptionInput.value = '';
  state.pendingUploadImage = null;
  els.uploadPreviewImg.classList.add('hidden');
  els.uploadPreviewImg.src = '';
  els.btnInsertPicture.disabled = true;

  switchMediaTab(tabName);
  els.mediaModal.classList.remove('hidden');
}

function closeMediaModal() {
  els.mediaModal.classList.add('hidden');
}

function loadImageFileToPreview(fileOrBlob) {
  if (!fileOrBlob) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      // Scale down oversized camera photos cleanly so PDF & storage stay snappy
      const maxDim = 1600;
      let w = img.naturalWidth;
      let h = img.naturalHeight;
      if (w > maxDim || h > maxDim) {
        const s = Math.min(maxDim / w, maxDim / h);
        w = Math.round(w * s);
        h = Math.round(h * s);
      }
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const cx = c.getContext('2d');
      cx.drawImage(img, 0, 0, w, h);
      const dataUrl = c.toDataURL('image/png');
      state.pendingUploadImage = {
        dataUrl,
        aspectRatio: w / h,
      };
      els.uploadPreviewImg.src = dataUrl;
      els.uploadPreviewImg.classList.remove('hidden');
      els.btnInsertPicture.disabled = false;
    };
    img.src = String(reader.result || '');
  };
  reader.readAsDataURL(fileOrBlob);
}

function buildCustomDiagramSpec() {
  const kind = els.builderTypeSelect.value;
  const title = els.builderTitleInput.value.trim() || 'Connection Diagram';
  const rawNodes = els.builderNodesInput.value
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 10);
  const nodes = rawNodes.length >= 2 ? rawNodes : ['Step 1', 'Step 2', 'Step 3'];

  if (kind === 'mindmap') {
    return {
      kind: 'mindmap',
      title: 'Custom Mind-Map',
      hub: title,
      branches: nodes,
    };
  }
  if (kind === 'hierarchy') {
    return {
      kind: 'hierarchy',
      title,
      nodes,
      ops: new Array(Math.max(0, nodes.length - 1)).fill('<'),
    };
  }
  return {
    kind: 'flow',
    title,
    nodes,
  };
}

function updateBuilderPreview() {
  const canvas = els.builderPreviewCanvas;
  if (!canvas) return;
  const spec = buildCustomDiagramSpec();
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const pal = getActivePalette();
  const font = HANDWRITING_FONTS.find((f) => f.id === state.settings.fontId) || HANDWRITING_FONTS[0];
  drawDiagram(ctx, spec, 6, 4, canvas.width - 12, canvas.height - 8, pal, font.css);
}

function setupMediaStudioEvents() {
  els.btnOpenPictureModal.addEventListener('click', () => openMediaModal('picture'));
  els.btnOpenDiagramModal.addEventListener('click', () => openMediaModal('sketch'));
  els.btnCloseMediaModal.addEventListener('click', closeMediaModal);

  els.mediaModal.addEventListener('click', (e) => {
    if (e.target === els.mediaModal) closeMediaModal();
  });

  document.querySelectorAll('[data-media-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchMediaTab(btn.dataset.mediaTab));
  });

  // Upload picture file / drag-drop / clipboard paste
  els.imageFileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) loadImageFileToPreview(file);
    e.target.value = '';
  });

  els.imageDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.imageDropzone.classList.add('drag-over');
  });
  els.imageDropzone.addEventListener('dragleave', () => {
    els.imageDropzone.classList.remove('drag-over');
  });
  els.imageDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    els.imageDropzone.classList.remove('drag-over');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) {
      loadImageFileToPreview(file);
    }
  });

  els.btnPasteImageClip.addEventListener('click', async () => {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          loadImageFileToPreview(blob);
          return;
        }
      }
      showToast('No image found in clipboard. Copy an image first or choose a file.');
    } catch {
      showToast('Press Ctrl+V while this popup is open to paste an image.');
    }
  });

  document.addEventListener('paste', (e) => {
    if (els.mediaModal.classList.contains('hidden')) return;
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (blob) {
          switchMediaTab('picture');
          loadImageFileToPreview(blob);
          e.preventDefault();
          break;
        }
      }
    }
  });

  els.btnInsertPicture.addEventListener('click', () => {
    if (!state.pendingUploadImage) return;
    state.customAttachments.push({
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'image',
      afterLineIndex: Number(els.mediaPlacementSelect.value),
      caption: els.mediaCaptionInput.value.trim(),
      size: els.mediaSizeSelect.value,
      blendPaper: els.blendPaperToggle.checked,
      dataUrl: state.pendingUploadImage.dataUrl,
      aspectRatio: state.pendingUploadImage.aspectRatio,
    });
    closeMediaModal();
    renderAll();
    showToast('Picture added to your handwritten notes!');
  });

  // Freehand Sketch Pad
  const skCanvas = els.sketchCanvas;
  const skCtx = skCanvas.getContext('2d');
  let drawing = false;
  let penColor = '#153b8a';
  let penCustomSize = null;
  const history = [];

  const resetSketchBg = () => {
    skCtx.clearRect(0, 0, skCanvas.width, skCanvas.height);
  };

  resetSketchBg();
  history.push(skCtx.getImageData(0, 0, skCanvas.width, skCanvas.height));

  const getPos = (e) => {
    const r = skCanvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return {
      x: ((clientX - r.left) / r.width) * skCanvas.width,
      y: ((clientY - r.top) / r.height) * skCanvas.height,
    };
  };

  let isEraser = false;

  const startDraw = (e) => {
    e.preventDefault();
    drawing = true;
    const p = getPos(e);
    skCtx.save();
    skCtx.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over';
    skCtx.beginPath();
    skCtx.moveTo(p.x, p.y);
    skCtx.strokeStyle = isEraser ? 'rgba(0,0,0,1)' : penColor;
    skCtx.lineWidth = penCustomSize || Number(els.sketchWidthInput.value) || 3;
    skCtx.lineCap = 'round';
    skCtx.lineJoin = 'round';
  };

  const moveDraw = (e) => {
    if (!drawing) return;
    e.preventDefault();
    const p = getPos(e);
    skCtx.lineTo(p.x, p.y);
    skCtx.stroke();
  };

  const endDraw = () => {
    if (!drawing) return;
    drawing = false;
    skCtx.closePath();
    skCtx.restore();
    history.push(skCtx.getImageData(0, 0, skCanvas.width, skCanvas.height));
    if (history.length > 25) history.shift();
  };

  skCanvas.addEventListener('mousedown', startDraw);
  skCanvas.addEventListener('mousemove', moveDraw);
  window.addEventListener('mouseup', endDraw);
  skCanvas.addEventListener('touchstart', startDraw, { passive: false });
  skCanvas.addEventListener('touchmove', moveDraw, { passive: false });
  window.addEventListener('touchend', endDraw);

  document.querySelectorAll('.pen-dot').forEach((dot) => {
    dot.addEventListener('click', () => {
      document.querySelectorAll('.pen-dot').forEach((d) => d.classList.remove('active'));
      dot.classList.add('active');
      isEraser = dot.classList.contains('eraser');
      penColor = dot.dataset.penColor;
      penCustomSize = dot.dataset.penSize ? Number(dot.dataset.penSize) : null;
    });
  });

  els.btnSketchUndo.addEventListener('click', () => {
    if (history.length > 1) {
      history.pop();
      skCtx.putImageData(history[history.length - 1], 0, 0);
    }
  });

  els.btnSketchClear.addEventListener('click', () => {
    resetSketchBg();
    history.length = 0;
    history.push(skCtx.getImageData(0, 0, skCanvas.width, skCanvas.height));
  });

  els.btnInsertSketch.addEventListener('click', () => {
    // Render crisp white-backed sketch (without faint guide grid) for clean paper blend
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = skCanvas.width;
    exportCanvas.height = skCanvas.height;
    const ectx = exportCanvas.getContext('2d');
    ectx.fillStyle = '#ffffff';
    ectx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
    ectx.drawImage(skCanvas, 0, 0);

    state.customAttachments.push({
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'sketch',
      afterLineIndex: Number(els.mediaPlacementSelect.value),
      caption: els.mediaCaptionInput.value.trim(),
      size: els.mediaSizeSelect.value,
      blendPaper: true,
      dataUrl: exportCanvas.toDataURL('image/png'),
      aspectRatio: skCanvas.width / skCanvas.height,
    });
    closeMediaModal();
    renderAll();
    showToast('Hand sketch added to your notes!');
  });

  // Flow / Mind-Map Builder
  [els.builderTypeSelect, els.builderTitleInput, els.builderNodesInput].forEach((el) => {
    el.addEventListener('input', updateBuilderPreview);
    el.addEventListener('change', updateBuilderPreview);
  });

  els.btnInsertBuilderDiagram.addEventListener('click', () => {
    const spec = buildCustomDiagramSpec();
    state.customAttachments.push({
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'custom-diagram',
      afterLineIndex: Number(els.mediaPlacementSelect.value),
      caption: spec.title,
      diagramSpec: spec,
    });
    closeMediaModal();
    renderAll();
    showToast('Custom diagram added to your notes!');
  });
}

/* ================= My Handwriting Photo Studio ================= */
let plainPhotoImg = null;
let plainLastDetection = null;
let templatePhotoImg = null;
let templateCorners = null; // [TL, TR, BL, BR] in image pixel coords

function updateMyFontStatusBadge() {
  const count = getMyFontGlyphCount();
  if (els.myFontStatusText) {
    const active = state.settings.fontId === 'myhandwriting' ? ' • Active' : '';
    els.myFontStatusText.textContent = `${count} / 62 chars (0–9, A–Z, a–z)${active}`;
  }
  if (els.glyphCapturedCount) {
    els.glyphCapturedCount.textContent = String(count);
  }
}

function renderGlyphReviewGrid() {
  updateMyFontStatusBadge();
  const grid = els.glyphReviewGrid;
  if (!grid) return;

  const prof = getMyFontProfile();
  grid.innerHTML = '';

  ALL_TEMPLATE_CHARS.forEach((ch) => {
    const g = prof.glyphs[ch];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'glyph-tile' + (g ? ' has-glyph' : '');
    btn.title = g ? `Click to redraw or fix "${ch}"` : `Click to draw "${ch}"`;

    const lbl = document.createElement('span');
    lbl.className = 'glyph-tile-label';
    lbl.textContent = ch;
    btn.appendChild(lbl);

    if (g && g.maskDataUrl) {
      const img = document.createElement('img');
      img.className = 'glyph-tile-img';
      img.src = g.maskDataUrl;
      img.alt = ch;
      btn.appendChild(img);
    } else {
      const empty = document.createElement('span');
      empty.className = 'glyph-tile-empty';
      empty.textContent = '—';
      btn.appendChild(empty);
    }

    btn.addEventListener('click', () => {
      els.singleCharSelect.value = ch;
      switchMyFontTab('drawchar');
    });

    grid.appendChild(btn);
  });
}

function switchMyFontTab(tabName) {
  document.querySelectorAll('[data-myfont-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.myfontTab === tabName);
  });
  document.getElementById('myFontTabPlain').classList.toggle('hidden', tabName !== 'plain');
  document.getElementById('myFontTabTemplate').classList.toggle('hidden', tabName !== 'template');
  document.getElementById('myFontTabDraw').classList.toggle('hidden', tabName !== 'drawchar');
}

function openMyFontModal(defaultTab = 'plain') {
  renderGlyphReviewGrid();
  switchMyFontTab(defaultTab);
  els.myFontModal.classList.remove('hidden');
}

function closeMyFontModal() {
  els.myFontModal.classList.add('hidden');
}

function updatePlainPhotoPreview() {
  if (!plainPhotoImg) return;
  const sens = Number(els.plainSensInput.value) || 28;
  const suppressBlue = els.plainSuppressBlueToggle.checked;

  plainLastDetection = detectPlainPaperBoxes(plainPhotoImg, sens, suppressBlue);
  const { width: w, height: h, boxes } = plainLastDetection;

  const canvas = els.plainPreviewCanvas;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(plainPhotoImg, 0, 0, w, h);

  const expected = Array.from(els.plainOrderInput.value.replace(/\s+/g, ''));

  ctx.save();
  ctx.lineWidth = Math.max(2, Math.round(w / 450));
  ctx.font = `700 ${Math.max(13, Math.round(w / 55))}px Inter, sans-serif`;

  boxes.forEach((b, i) => {
    const ch = expected[i];
    ctx.strokeStyle = ch ? '#16a34a' : '#f97316';
    ctx.strokeRect(b.x, b.y, b.w, b.h);
    if (ch) {
      ctx.fillStyle = '#16a34a';
      ctx.fillRect(b.x, Math.max(0, b.y - 18), 20, 18);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(ch, b.x + 4, Math.max(14, b.y - 4));
    }
  });
  ctx.restore();

  els.plainDetectStatus.textContent = `${boxes.length} character boxes detected (mapped to first ${Math.min(
    boxes.length,
    expected.length
  )} chars)`;
  els.plainPreviewWrap.classList.remove('hidden');
}

function renderTemplateAlignCanvas() {
  if (!templatePhotoImg || !templateCorners) return;
  const canvas = els.templateAlignCanvas;
  const maxW = 780;
  const scale = Math.min(1, maxW / templatePhotoImg.naturalWidth);
  canvas.width = Math.round(templatePhotoImg.naturalWidth * scale);
  canvas.height = Math.round(templatePhotoImg.naturalHeight * scale);

  const ctx = canvas.getContext('2d');
  ctx.drawImage(templatePhotoImg, 0, 0, canvas.width, canvas.height);

  // Draw alignment quadrilateral connecting [TL, TR, BR, BL]
  const pts = [
    templateCorners[0],
    templateCorners[1],
    templateCorners[3],
    templateCorners[2],
  ].map((p) => ({ x: p.x * scale, y: p.y * scale }));

  ctx.save();
  ctx.strokeStyle = '#2563eb';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  pts.slice(1).forEach((p) => ctx.lineTo(p.x, p.y));
  ctx.closePath();
  ctx.stroke();
  ctx.setLineDash([]);

  const labels = ['TL', 'TR', 'BL', 'BR'];
  templateCorners.forEach((c, idx) => {
    const cx = c.x * scale;
    const cy = c.y * scale;
    ctx.fillStyle = 'rgba(37, 99, 235, 0.85)';
    ctx.beginPath();
    ctx.arc(cx, cy, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 10px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labels[idx], cx, cy);
  });
  ctx.restore();
}

function setupMyFontStudioEvents() {
  els.singleCharSelect.innerHTML = ALL_TEMPLATE_CHARS.map(
    (c) => `<option value="${c}">${c}</option>`
  ).join('');

  els.btnOpenMyFontModal.addEventListener('click', () => openMyFontModal('plain'));
  els.btnCloseMyFontModal.addEventListener('click', closeMyFontModal);
  els.myFontModal.addEventListener('click', (e) => {
    if (e.target === els.myFontModal) closeMyFontModal();
  });

  document.querySelectorAll('[data-myfont-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchMyFontTab(btn.dataset.myfontTab));
  });

  // Order preset buttons
  document.querySelectorAll('[data-order]').forEach((btn) => {
    btn.addEventListener('click', () => {
      els.plainOrderInput.value = btn.dataset.order;
      if (plainPhotoImg) updatePlainPhotoPreview();
    });
  });

  els.plainOrderInput.addEventListener('input', () => {
    if (plainPhotoImg) updatePlainPhotoPreview();
  });

  els.plainSensInput.addEventListener('input', () => {
    els.plainSensVal.textContent = els.plainSensInput.value;
    if (plainPhotoImg) updatePlainPhotoPreview();
  });
  els.plainSuppressBlueToggle.addEventListener('change', () => {
    if (plainPhotoImg) updatePlainPhotoPreview();
  });

  els.plainPhotoInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        plainPhotoImg = img;
        updatePlainPhotoPreview();
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  });

  els.btnExtractPlain.addEventListener('click', async () => {
    if (!plainLastDetection) return;
    const extracted = extractFromPlainPaperBoxes(
      plainLastDetection,
      els.plainOrderInput.value
    );
    const keys = Object.keys(extracted);
    if (keys.length === 0) {
      showToast('No ink characters found — try lowering Ink Sensitivity.');
      return;
    }
    for (const ch of keys) {
      setMyFontGlyph(ch, extracted[ch]);
    }
    await preloadAllMyFontMasks();
    saveMyFontProfile();
    renderGlyphReviewGrid();
    showToast(`Extracted ${keys.length} characters from your photo!`);
  });

  // Template download & align
  els.btnDownloadTemplate.addEventListener('click', () => {
    const dataUrl = generateTemplateSheetDataUrl();
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = 'inkcraft-handwriting-template.png';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast('Downloaded printable A4 template sheet!');
  });

  els.templateSensInput.addEventListener('input', () => {
    els.templateSensVal.textContent = els.templateSensInput.value;
  });

  els.templatePhotoInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        templatePhotoImg = img;
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        templateCorners = [
          { x: w * 0.08, y: h * 0.1 },
          { x: w * 0.92, y: h * 0.1 },
          { x: w * 0.08, y: h * 0.93 },
          { x: w * 0.92, y: h * 0.93 },
        ];
        els.templatePreviewWrap.classList.remove('hidden');
        els.btnExtractTemplate.disabled = false;
        renderTemplateAlignCanvas();
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  });

  // Dragging 4 corner handles on template canvas
  let draggingCornerIdx = -1;
  const getTemplateCanvasCoords = (e) => {
    const c = els.templateAlignCanvas;
    const r = c.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    const scale = c.width / templatePhotoImg.naturalWidth;
    return {
      x: (((clientX - r.left) / r.width) * c.width) / scale,
      y: (((clientY - r.top) / r.height) * c.height) / scale,
      scale,
    };
  };

  const startCornerDrag = (e) => {
    if (!templatePhotoImg || !templateCorners) return;
    const p = getTemplateCanvasCoords(e);
    const hitRadius = 32 / p.scale;
    draggingCornerIdx = templateCorners.findIndex(
      (c) => Math.hypot(c.x - p.x, c.y - p.y) <= hitRadius
    );
    if (draggingCornerIdx >= 0 && e.cancelable) e.preventDefault();
  };
  const moveCornerDrag = (e) => {
    if (draggingCornerIdx < 0 || !templatePhotoImg) return;
    if (e.cancelable) e.preventDefault();
    const p = getTemplateCanvasCoords(e);
    templateCorners[draggingCornerIdx] = {
      x: Math.max(0, Math.min(templatePhotoImg.naturalWidth, p.x)),
      y: Math.max(0, Math.min(templatePhotoImg.naturalHeight, p.y)),
    };
    renderTemplateAlignCanvas();
  };
  const endCornerDrag = () => {
    draggingCornerIdx = -1;
  };

  els.templateAlignCanvas.addEventListener('mousedown', startCornerDrag);
  els.templateAlignCanvas.addEventListener('mousemove', moveCornerDrag);
  window.addEventListener('mouseup', endCornerDrag);
  els.templateAlignCanvas.addEventListener('touchstart', startCornerDrag, { passive: false });
  els.templateAlignCanvas.addEventListener('touchmove', moveCornerDrag, { passive: false });
  window.addEventListener('touchend', endCornerDrag);

  els.btnExtractTemplate.addEventListener('click', async () => {
    if (!templatePhotoImg || !templateCorners) return;
    const sens = Number(els.templateSensInput.value) || 28;
    const extracted = extractFromTemplatePhoto(templatePhotoImg, templateCorners, sens);
    const keys = Object.keys(extracted);
    if (keys.length === 0) {
      showToast('No ink extracted — check corner alignment or lower Ink Sensitivity.');
      return;
    }
    for (const ch of keys) {
      setMyFontGlyph(ch, extracted[ch]);
    }
    await preloadAllMyFontMasks();
    saveMyFontProfile();
    renderGlyphReviewGrid();
    showToast(`Extracted ${keys.length} characters from template!`);
  });

  // Single Character Draw / Touch-Up Pad
  const scCanvas = els.singleCharCanvas;
  const scCtx = scCanvas.getContext('2d');
  let scDrawing = false;

  const drawSingleCharGuides = () => {
    // Draw guides purely via CSS background on container/canvas? Keep canvas transparent so alpha mask is pure ink!
    scCtx.clearRect(0, 0, scCanvas.width, scCanvas.height);
  };
  scCanvas.style.backgroundImage = `linear-gradient(to bottom, transparent ${
    Math.round(scCanvas.height * 0.72) - 1
  }px, rgba(59, 130, 246, 0.45) ${Math.round(scCanvas.height * 0.72)}px, transparent ${
    Math.round(scCanvas.height * 0.72) + 1
  }px)`;

  drawSingleCharGuides();

  els.singleCharWidthInput.addEventListener('input', () => {
    els.singleCharWidthVal.textContent = `${els.singleCharWidthInput.value}px`;
  });

  const getScPos = (e) => {
    const r = scCanvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return {
      x: ((clientX - r.left) / r.width) * scCanvas.width,
      y: ((clientY - r.top) / r.height) * scCanvas.height,
    };
  };

  scCanvas.addEventListener('mousedown', (e) => {
    e.preventDefault();
    scDrawing = true;
    const p = getScPos(e);
    scCtx.beginPath();
    scCtx.moveTo(p.x, p.y);
    scCtx.strokeStyle = '#0f172a';
    scCtx.lineWidth = Number(els.singleCharWidthInput.value) || 7;
    scCtx.lineCap = 'round';
    scCtx.lineJoin = 'round';
  });
  scCanvas.addEventListener('mousemove', (e) => {
    if (!scDrawing) return;
    const p = getScPos(e);
    scCtx.lineTo(p.x, p.y);
    scCtx.stroke();
  });
  window.addEventListener('mouseup', () => {
    if (scDrawing) {
      scDrawing = false;
      scCtx.closePath();
    }
  });
  scCanvas.addEventListener(
    'touchstart',
    (e) => {
      e.preventDefault();
      scDrawing = true;
      const p = getScPos(e);
      scCtx.beginPath();
      scCtx.moveTo(p.x, p.y);
      scCtx.strokeStyle = '#0f172a';
      scCtx.lineWidth = Number(els.singleCharWidthInput.value) || 7;
      scCtx.lineCap = 'round';
      scCtx.lineJoin = 'round';
    },
    { passive: false }
  );
  scCanvas.addEventListener(
    'touchmove',
    (e) => {
      if (!scDrawing) return;
      e.preventDefault();
      const p = getScPos(e);
      scCtx.lineTo(p.x, p.y);
      scCtx.stroke();
    },
    { passive: false }
  );
  window.addEventListener('touchend', () => {
    scDrawing = false;
  });

  els.btnClearSingleChar.addEventListener('click', drawSingleCharGuides);

  els.btnSaveSingleChar.addEventListener('click', async () => {
    const ch = els.singleCharSelect.value;
    const glyph = extractFromSingleCharCanvas(scCanvas, 0.72);
    if (!glyph) {
      showToast(`Draw "${ch}" inside the box first.`);
      return;
    }
    setMyFontGlyph(ch, glyph);
    await preloadAllMyFontMasks();
    saveMyFontProfile();
    renderGlyphReviewGrid();
    drawSingleCharGuides();
    showToast(`Saved "${ch}" to your handwriting!`);
  });

  // Export / Import / Clear / Apply
  els.btnExportMyFont.addEventListener('click', () => {
    const json = exportMyFontJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'my-handwriting-profile.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  });

  els.importMyFontInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const count = importMyFontJson(String(reader.result || ''));
        await preloadAllMyFontMasks();
        renderGlyphReviewGrid();
        showToast(`Loaded ${count} handwriting characters!`);
      } catch {
        showToast('Invalid handwriting JSON file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  els.btnClearMyFont.addEventListener('click', () => {
    clearMyFontProfile();
    renderGlyphReviewGrid();
    if (state.settings.fontId === 'myhandwriting') renderAll();
    showToast('Cleared captured handwriting characters.');
  });

  els.btnApplyMyFont.addEventListener('click', async () => {
    if (getMyFontGlyphCount() === 0) {
      showToast('Extract characters from a photo or draw at least 1 character first.');
      return;
    }
    await preloadAllMyFontMasks();
    state.settings.fontId = 'myhandwriting';
    syncControlsFromState();
    updateMyFontStatusBadge();
    closeMyFontModal();
    renderAll();
    showToast('Applied your own handwriting to your notes!');
  });
}

async function init() {
  els.noteInput = document.getElementById('noteInput');
  els.fontSelect = document.getElementById('fontSelect');
  els.indianFontPills = document.getElementById('indianFontPills');
  els.paperSelect = document.getElementById('paperSelect');
  els.paletteSelect = document.getElementById('paletteSelect');
  els.pageSizeSelect = document.getElementById('pageSizeSelect');
  els.fontSizeInput = document.getElementById('fontSizeInput');
  els.fontSizeVal = document.getElementById('fontSizeVal');
  els.lineSpacingInput = document.getElementById('lineSpacingInput');
  els.lineSpacingVal = document.getElementById('lineSpacingVal');
  els.inkOpacityInput = document.getElementById('inkOpacityInput');
  els.inkOpacityVal = document.getElementById('inkOpacityVal');
  els.smartColorizeToggle = document.getElementById('smartColorizeToggle');
  els.autoDiagramsToggle = document.getElementById('autoDiagramsToggle');
  els.sectionMindMapsToggle = document.getElementById('sectionMindMapsToggle');
  els.naturalTiltToggle = document.getElementById('naturalTiltToggle');
  els.spiralHolesToggle = document.getElementById('spiralHolesToggle');
  els.pageNumbersToggle = document.getElementById('pageNumbersToggle');
  els.showHeaderToggle = document.getElementById('showHeaderToggle');
  els.headerFields = document.getElementById('headerFields');
  els.noteTitleInput = document.getElementById('noteTitleInput');
  els.noteDateInput = document.getElementById('noteDateInput');

  els.colorBody = document.getElementById('colorBody');
  els.colorHeading = document.getElementById('colorHeading');
  els.colorSubheading = document.getElementById('colorSubheading');
  els.colorAccent = document.getElementById('colorAccent');
  els.colorMarker = document.getElementById('colorMarker');

  els.btnPasteClipboard = document.getElementById('btnPasteClipboard');
  els.btnClearText = document.getElementById('btnClearText');
  els.fileInput = document.getElementById('fileInput');
  els.btnResetOverrides = document.getElementById('btnResetOverrides');
  els.btnDownloadPdf = document.getElementById('btnDownloadPdf');
  els.btnSidebarGeneratePdf = document.getElementById('btnSidebarGeneratePdf');
  els.btnPrintPdf = document.getElementById('btnPrintPdf');

  els.previewViewport = document.getElementById('previewViewport');
  els.previewScaleSpacer = document.getElementById('previewScaleSpacer');
  els.previewPages = document.getElementById('previewPages');
  els.verbatimBadge = document.getElementById('verbatimBadge');
  els.statsText = document.getElementById('statsText');
  els.linePopover = document.getElementById('linePopover');
  els.toast = document.getElementById('toast');

  els.btnOpenPictureModal = document.getElementById('btnOpenPictureModal');
  els.btnOpenDiagramModal = document.getElementById('btnOpenDiagramModal');
  els.attachmentList = document.getElementById('attachmentList');
  els.mediaModal = document.getElementById('mediaModal');
  els.btnCloseMediaModal = document.getElementById('btnCloseMediaModal');
  els.mediaPlacementSelect = document.getElementById('mediaPlacementSelect');
  els.mediaSizeSelect = document.getElementById('mediaSizeSelect');
  els.mediaSizeField = document.getElementById('mediaSizeField');
  els.mediaCaptionField = document.getElementById('mediaCaptionField');
  els.mediaCaptionInput = document.getElementById('mediaCaptionInput');
  els.imageDropzone = document.getElementById('imageDropzone');
  els.imageFileInput = document.getElementById('imageFileInput');
  els.btnPasteImageClip = document.getElementById('btnPasteImageClip');
  els.uploadPreviewImg = document.getElementById('uploadPreviewImg');
  els.blendPaperToggle = document.getElementById('blendPaperToggle');
  els.btnInsertPicture = document.getElementById('btnInsertPicture');

  els.sketchCanvas = document.getElementById('sketchCanvas');
  els.sketchWidthInput = document.getElementById('sketchWidthInput');
  els.btnSketchUndo = document.getElementById('btnSketchUndo');
  els.btnSketchClear = document.getElementById('btnSketchClear');
  els.btnInsertSketch = document.getElementById('btnInsertSketch');

  els.builderTypeSelect = document.getElementById('builderTypeSelect');
  els.builderTitleInput = document.getElementById('builderTitleInput');
  els.builderNodesInput = document.getElementById('builderNodesInput');
  els.builderPreviewCanvas = document.getElementById('builderPreviewCanvas');
  els.btnInsertBuilderDiagram = document.getElementById('btnInsertBuilderDiagram');

  els.btnOpenMyFontModal = document.getElementById('btnOpenMyFontModal');
  els.myFontStatusText = document.getElementById('myFontStatusText');
  els.myFontModal = document.getElementById('myFontModal');
  els.btnCloseMyFontModal = document.getElementById('btnCloseMyFontModal');
  els.plainPhotoInput = document.getElementById('plainPhotoInput');
  els.plainSensInput = document.getElementById('plainSensInput');
  els.plainSensVal = document.getElementById('plainSensVal');
  els.plainSuppressBlueToggle = document.getElementById('plainSuppressBlueToggle');
  els.plainOrderInput = document.getElementById('plainOrderInput');
  els.plainPreviewWrap = document.getElementById('plainPreviewWrap');
  els.plainPreviewCanvas = document.getElementById('plainPreviewCanvas');
  els.plainDetectStatus = document.getElementById('plainDetectStatus');
  els.btnExtractPlain = document.getElementById('btnExtractPlain');

  els.btnDownloadTemplate = document.getElementById('btnDownloadTemplate');
  els.templatePhotoInput = document.getElementById('templatePhotoInput');
  els.templateSensInput = document.getElementById('templateSensInput');
  els.templateSensVal = document.getElementById('templateSensVal');
  els.btnExtractTemplate = document.getElementById('btnExtractTemplate');
  els.templatePreviewWrap = document.getElementById('templatePreviewWrap');
  els.templateAlignCanvas = document.getElementById('templateAlignCanvas');

  els.singleCharSelect = document.getElementById('singleCharSelect');
  els.singleCharWidthInput = document.getElementById('singleCharWidthInput');
  els.singleCharWidthVal = document.getElementById('singleCharWidthVal');
  els.btnClearSingleChar = document.getElementById('btnClearSingleChar');
  els.btnSaveSingleChar = document.getElementById('btnSaveSingleChar');
  els.singleCharCanvas = document.getElementById('singleCharCanvas');

  els.glyphCapturedCount = document.getElementById('glyphCapturedCount');
  els.glyphReviewGrid = document.getElementById('glyphReviewGrid');
  els.btnExportMyFont = document.getElementById('btnExportMyFont');
  els.importMyFontInput = document.getElementById('importMyFontInput');
  els.btnClearMyFont = document.getElementById('btnClearMyFont');
  els.btnApplyMyFont = document.getElementById('btnApplyMyFont');

  loadMyFontProfile();
  populateSelectOptions();
  loadSavedState();
  syncControlsFromState();
  updateMyFontStatusBadge();
  bindEvents();

  renderAll();
  if (getMyFontGlyphCount() > 0) {
    await preloadAllMyFontMasks();
    renderAll();
  }
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
    renderAll();
  }
}

document.addEventListener('DOMContentLoaded', init);
