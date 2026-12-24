export const LIGHTBOX_CSS = String.raw`html.psb-lb-lock {
  overflow: hidden;
}

section[data-psb-lightbox="1"] img[data-psb-lb-src] {
  cursor: zoom-in;
}

.psb-lb-overlay {
  position: fixed;
  inset: 0;
  z-index: 10000;
  width: 100%;
  height: 100dvh;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  background: rgba(8, 9, 11, 0.96);
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
  color: #f2f0e8;
  font-family: var(--psb-font-body, system-ui, -apple-system, sans-serif);
  box-sizing: border-box;
  opacity: 0;
  transition: opacity 180ms ease;
  outline: none;
}

.psb-lb-overlay.is-open {
  opacity: 1;
}

.psb-lb-overlay[hidden] {
  display: none;
}

.psb-lb-overlay *,
.psb-lb-overlay *::before,
.psb-lb-overlay *::after {
  box-sizing: border-box;
}

.psb-lb-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px clamp(14px, 3vw, 28px);
  z-index: 2;
}

.psb-lb-counter {
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  padding: 6px 14px;
  border-radius: 999px;
  background: rgba(20, 22, 26, 0.78);
  border: 1px solid rgba(242, 240, 232, 0.16);
  color: #e6e3d8;
  font-family: var(--psb-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.06em;
  user-select: none;
}

.psb-lb-actions {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}

.psb-lb-overlay .psb-lb-ctrl {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 40px;
  min-width: 40px;
  padding: 7px 14px;
  border-radius: 999px;
  border: 1px solid rgba(242, 240, 232, 0.24);
  background: rgba(22, 24, 29, 0.84);
  color: #f4f2ea;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.2;
  letter-spacing: 0.02em;
  text-decoration: none;
  cursor: pointer;
  user-select: none;
  transition: background-color 150ms ease, border-color 150ms ease, transform 150ms ease;
}

.psb-lb-overlay .psb-lb-ctrl svg {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  fill: currentColor;
  stroke: none;
}

.psb-lb-overlay .psb-lb-nav svg {
  width: 20px;
  height: 20px;
}

.psb-lb-overlay .psb-lb-ctrl[data-zoomed="true"] {
  border-color: rgba(224, 198, 146, 0.72);
  background: rgba(224, 198, 146, 0.18);
  color: #f7ebd2;
}

@media (hover: hover) {
  .psb-lb-overlay .psb-lb-ctrl:hover {
    background: rgba(38, 41, 49, 0.95);
    border-color: rgba(242, 240, 232, 0.48);
  }
  .psb-lb-overlay .psb-lb-ctrl[data-zoomed="true"]:hover {
    background: rgba(224, 198, 146, 0.26);
    border-color: rgba(224, 198, 146, 0.9);
  }
}

.psb-lb-overlay .psb-lb-ctrl:active {
  transform: scale(0.97);
}

.psb-lb-overlay .psb-lb-ctrl:focus-visible {
  outline: 2px solid #e2c893;
  outline-offset: 2px;
}

.psb-lb-stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  padding: 0 clamp(12px, 5vw, 76px);
  touch-action: pan-y;
  user-select: none;
}

.psb-lb-stage[data-zoomed="true"] {
  cursor: grab;
  touch-action: none;
}

.psb-lb-stage[data-dragging="true"] {
  cursor: grabbing;
}

.psb-lb-media {
  display: flex;
  align-items: center;
  justify-content: center;
  max-width: 100%;
  max-height: 100%;
  transform-origin: center center;
  will-change: transform;
  transition: transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.psb-lb-stage[data-dragging="true"] .psb-lb-media {
  transition: none;
}

.psb-lb-picture {
  display: contents;
}

.psb-lb-img {
  display: block;
  max-width: min(92vw, 1680px);
  max-height: calc(100dvh - 156px);
  width: auto;
  height: auto;
  object-fit: contain;
  border-radius: 2px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.55);
  user-select: none;
  -webkit-user-drag: none;
}

.psb-lb-overlay .psb-lb-nav {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  z-index: 3;
  width: 46px;
  height: 46px;
  padding: 0;
  border-radius: 999px;
}

.psb-lb-overlay .psb-lb-nav:active {
  transform: translateY(-50%) scale(0.96);
}

.psb-lb-nav.is-prev {
  left: clamp(10px, 2vw, 24px);
}

.psb-lb-nav.is-next {
  right: clamp(10px, 2vw, 24px);
}

.psb-lb-nav[hidden] {
  display: none;
}

.psb-lb-bottombar {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 20px;
  padding: 14px clamp(16px, 3.5vw, 32px) 20px;
  z-index: 2;
}

.psb-lb-bottombar[hidden] {
  display: none;
}

.psb-lb-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  max-width: min(72ch, 100%);
}

.psb-lb-caption {
  margin: 0;
  color: #f4f2ea;
  font-size: 14px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.psb-lb-caption[hidden],
.psb-lb-exif[hidden],
.psb-lb-work-link[hidden] {
  display: none;
}

.psb-lb-exif {
  margin: 0;
  color: rgba(230, 227, 216, 0.72);
  font-family: var(--psb-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 12px;
  line-height: 1.4;
  letter-spacing: 0.02em;
  overflow-wrap: anywhere;
}

@media (max-width: 640px) {
  .psb-lb-topbar {
    padding: 12px 14px;
  }
  .psb-lb-overlay .psb-lb-ctrl {
    min-height: 44px;
    min-width: 44px;
    padding: 8px 13px;
  }
  .psb-lb-close-text {
    display: none;
  }
  .psb-lb-stage {
    padding: 0 8px;
  }
  .psb-lb-img {
    max-width: 96vw;
    max-height: calc(100dvh - 184px);
  }
  .psb-lb-nav {
    width: 44px;
    height: 44px;
    background: rgba(16, 18, 22, 0.76);
  }
  .psb-lb-bottombar {
    padding: 10px 14px 16px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .psb-lb-overlay,
  .psb-lb-overlay .psb-lb-ctrl,
  .psb-lb-media {
    transition: none !important;
  }
}
`;

export const LIGHTBOX_SCRIPT_SOURCE = String.raw`const SVG_NS = 'http://www.w3.org/2000/svg';

const LABELS = {
  'zh-CN': {
    dialog: '暗房大图检视',
    close: '关闭',
    prev: '上一张',
    next: '下一张',
    zoomIn: '放大 2×',
    zoomOut: '还原 1×',
    viewWork: '查看作品详情',
    viewSeries: '进入 {n} 帧组照',
  },
  'zh-TW': {
    dialog: '暗房大圖檢視',
    close: '關閉',
    prev: '上一張',
    next: '下一張',
    zoomIn: '放大 2×',
    zoomOut: '還原 1×',
    viewWork: '查看作品詳情',
    viewSeries: '進入 {n} 幀組照',
  },
  en: {
    dialog: 'Darkroom photo viewer',
    close: 'Close',
    prev: 'Previous photo',
    next: 'Next photo',
    zoomIn: 'Zoom 2×',
    zoomOut: 'Reset 1×',
    viewWork: 'View Work',
    viewSeries: 'View {n}-frame series',
  },
  ja: {
    dialog: '暗室ライトボックス表示',
    close: '閉じる',
    prev: '前の写真',
    next: '次の写真',
    zoomIn: '2× 拡大',
    zoomOut: '1× 標準',
    viewWork: '作品詳細を見る',
    viewSeries: '{n} 枚の組写真を見る',
  },
};

export function resolveLightboxLocale(rawLang) {
  const norm = String(rawLang || '').trim().replace(/_/g, '-').toLowerCase();
  if (norm.startsWith('ja')) return 'ja';
  if (norm.startsWith('en')) return 'en';
  if (
    norm === 'zh-tw' ||
    norm === 'zh-hk' ||
    norm === 'zh-mo' ||
    norm.startsWith('zh-hant')
  ) {
    return 'zh-TW';
  }
  return 'zh-CN';
}

export function isSafeLightboxUrl(raw, allowExternalHttp = false) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  const compact = trimmed.replace(/\s+/g, '');
  if (compact.startsWith('//') || compact.startsWith('/\\') || compact.startsWith('\\\\')) {
    return false;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(compact)) {
    if (allowExternalHttp && /^https?:\/\//i.test(trimmed)) return true;
    return false;
  }
  return true;
}

const ZOOM_IN_PATH =
  'M152,112a8,8,0,0,1-8,8H120v24a8,8,0,0,1-16,0V120H80a8,8,0,0,1,0-16h24V80a8,8,0,0,1,16,0v24h24A8,8,0,0,1,152,112Zm77.66,117.66a8,8,0,0,1-11.32,0l-50.06-50.07a88.11,88.11,0,1,1,11.31-11.31l50.07,50.06A8,8,0,0,1,229.66,229.66ZM112,184a72,72,0,1,0-72-72A72.08,72.08,0,0,0,112,184Z';
const ZOOM_OUT_PATH =
  'M152,112a8,8,0,0,1-8,8H80a8,8,0,0,1,0-16h64A8,8,0,0,1,152,112Zm77.66,117.66a8,8,0,0,1-11.32,0l-50.06-50.07a88.11,88.11,0,1,1,11.31-11.31l50.07,50.06A8,8,0,0,1,229.66,229.66ZM112,184a72,72,0,1,0-72-72A72.08,72.08,0,0,0,112,184Z';
const CLOSE_PATH =
  'M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z';
const CARET_LEFT_PATH =
  'M165.66,202.34a8,8,0,0,1-11.32,11.32l-80-80a8,8,0,0,1,0-11.32l80-80a8,8,0,0,1,11.32,11.32L91.31,128Z';
const CARET_RIGHT_PATH =
  'M181.66,133.66l-80,80a8,8,0,0,1-11.32-11.32L164.69,128,90.34,53.66a8,8,0,0,1,11.32-11.32l80,80A8,8,0,0,1,181.66,133.66Z';
const ARROW_RIGHT_PATH =
  'M221.66,133.66l-72,72a8,8,0,0,1-11.32-11.32L196.69,136H40a8,8,0,0,1,0-16H196.69L138.34,61.66a8,8,0,0,1,11.32-11.32l72,72A8,8,0,0,1,221.66,133.66Z';

function createSvgIcon(doc, paths, size) {
  const px = String(size || 16);
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 256 256');
  svg.setAttribute('width', px);
  svg.setAttribute('height', px);
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const d of paths) {
    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

function pickHighestFromSrcset(rawSrcset) {
  if (typeof rawSrcset !== 'string' || !rawSrcset.trim()) return '';
  let bestUrl = '';
  let bestW = -1;
  for (const part of rawSrcset.split(',')) {
    const tokens = part.trim().split(/\s+/);
    const url = tokens[0] || '';
    if (!isSafeLightboxUrl(url, false)) continue;
    const desc = tokens[1] || '';
    const wMatch = /^(\d+)w$/i.exec(desc);
    const w = wMatch ? Number(wMatch[1]) : 0;
    if (w >= bestW) {
      bestW = w;
      bestUrl = url;
    }
  }
  return bestUrl;
}

export function extractSectionLightboxItems(section) {
  const tagged = [...section.querySelectorAll('img[data-psb-lb-src]')];
  const rawImgs = tagged.length > 0 ? tagged : [...section.querySelectorAll('img[src]')];
  const items = [];
  for (const img of rawImgs) {
    const rawLbSrc = img.getAttribute('data-psb-lb-src') || '';
    const fallbackSrc =
      (isSafeLightboxUrl(rawLbSrc, false) ? rawLbSrc : '') ||
      pickHighestFromSrcset(img.getAttribute('srcset') || '') ||
      (isSafeLightboxUrl(img.getAttribute('src') || '', false) ? img.getAttribute('src') : '');
    if (!fallbackSrc) continue;

    let avifSrc = img.getAttribute('data-psb-lb-avif') || '';
    if (!isSafeLightboxUrl(avifSrc, false)) {
      const parentPic = img.parentElement && img.parentElement.tagName === 'PICTURE' ? img.parentElement : null;
      const avifSource = parentPic ? parentPic.querySelector('source[type="image/avif"]') : null;
      avifSrc = avifSource ? pickHighestFromSrcset(avifSource.getAttribute('srcset') || '') : '';
    }

    const caption = (img.getAttribute('data-psb-lb-caption') || '').trim();
    const exif = (img.getAttribute('data-psb-lb-exif') || '').trim();
    const wrapAnchor = typeof img.closest === 'function' ? img.closest('a[href]') : null;
    const candidateHref =
      (img.getAttribute('data-psb-lb-href') || '').trim() ||
      (wrapAnchor ? (wrapAnchor.getAttribute('href') || '').trim() : '');
    const href = isSafeLightboxUrl(candidateHref, true) ? candidateHref : '';
    const rawSeriesCount = Number.parseInt(
      img.getAttribute('data-psb-lb-series-count') || '0',
      10,
    );
    const seriesCount = Number.isInteger(rawSeriesCount) && rawSeriesCount > 1 ? rawSeriesCount : 0;

    items.push({
      img,
      src: fallbackSrc,
      avif: avifSrc,
      alt: img.getAttribute('alt') || '',
      caption,
      exif,
      href,
      seriesCount,
    });
  }
  return items;
}

export function initDarkroomLightbox(doc = typeof document !== 'undefined' ? document : undefined) {
  if (!doc || !doc.body) return () => {};
  const win = doc.defaultView || (typeof window !== 'undefined' ? window : undefined);
  const sections = [...doc.querySelectorAll('section[data-psb-lightbox="1"]')];
  if (sections.length === 0) return () => {};

  let state = null;

  const closeLightbox = () => {
    if (!state) return;
    const { overlay, triggerEl, detachListeners } = state;
    state = null;
    detachListeners();
    if (doc.documentElement && doc.documentElement.classList) {
      doc.documentElement.classList.remove('psb-lb-lock');
    }
    overlay.classList.remove('is-open');
    overlay.hidden = true;
    overlay.remove();

    if (triggerEl && triggerEl.isConnected && typeof triggerEl.focus === 'function') {
      const hadTabIndex = triggerEl.hasAttribute('tabindex');
      const naturalTabIndex = typeof triggerEl.tabIndex === 'number' ? triggerEl.tabIndex : -1;
      if (!hadTabIndex && naturalTabIndex < 0 && typeof triggerEl.setAttribute === 'function') {
        triggerEl.setAttribute('tabindex', '-1');
        if (typeof triggerEl.addEventListener === 'function') {
          triggerEl.addEventListener(
            'blur',
            () => {
              if (triggerEl.getAttribute('tabindex') === '-1') {
                triggerEl.removeAttribute('tabindex');
              }
            },
            { once: true },
          );
        }
      }
      try {
        triggerEl.focus({ preventScroll: true });
      } catch {
        triggerEl.focus();
      }
    }
  };

  const openLightbox = (items, startIndex, triggerEl) => {
    if (!items || items.length === 0) return;
    closeLightbox();

    const locale = resolveLightboxLocale(doc.documentElement ? doc.documentElement.lang : '');
    const copy = LABELS[locale] || LABELS['zh-CN'];
    const reducedMotion = Boolean(
      win && win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches,
    );

    const overlay = doc.createElement('div');
    overlay.className = 'psb-lb-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', copy.dialog);
    overlay.setAttribute('tabindex', '-1');
    overlay.dataset.psbLightboxModal = '1';

    const topbar = doc.createElement('div');
    topbar.className = 'psb-lb-topbar';

    const counterEl = doc.createElement('div');
    counterEl.className = 'psb-lb-counter';
    counterEl.setAttribute('aria-live', 'polite');

    const actionsEl = doc.createElement('div');
    actionsEl.className = 'psb-lb-actions';

    const zoomBtn = doc.createElement('button');
    zoomBtn.type = 'button';
    zoomBtn.className = 'psb-lb-ctrl psb-lb-zoom';
    zoomBtn.dataset.psbLbAction = 'zoom';
    const zoomIcon = createSvgIcon(doc, [ZOOM_IN_PATH], 16);
    const zoomIconPath = zoomIcon.querySelector('path');
    const zoomLabel = doc.createElement('span');
    zoomLabel.className = 'psb-lb-zoom-text';
    zoomBtn.dataset.zoomIcon = 'zoom-in';
    zoomBtn.append(zoomIcon, zoomLabel);

    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'psb-lb-ctrl psb-lb-close';
    closeBtn.dataset.psbLbAction = 'close';
    closeBtn.setAttribute('aria-label', copy.close);
    const closeIcon = createSvgIcon(doc, [CLOSE_PATH], 16);
    const closeText = doc.createElement('span');
    closeText.className = 'psb-lb-close-text';
    closeText.textContent = copy.close;
    closeBtn.append(closeIcon, closeText);

    actionsEl.append(zoomBtn, closeBtn);
    topbar.append(counterEl, actionsEl);

    const stage = doc.createElement('div');
    stage.className = 'psb-lb-stage';

    const prevBtn = doc.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'psb-lb-ctrl psb-lb-nav is-prev';
    prevBtn.dataset.psbLbAction = 'prev';
    prevBtn.setAttribute('aria-label', copy.prev);
    prevBtn.appendChild(createSvgIcon(doc, [CARET_LEFT_PATH], 20));

    const nextBtn = doc.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'psb-lb-ctrl psb-lb-nav is-next';
    nextBtn.dataset.psbLbAction = 'next';
    nextBtn.setAttribute('aria-label', copy.next);
    nextBtn.appendChild(createSvgIcon(doc, [CARET_RIGHT_PATH], 20));

    if (items.length <= 1) {
      prevBtn.hidden = true;
      nextBtn.hidden = true;
    }

    const mediaWrap = doc.createElement('div');
    mediaWrap.className = 'psb-lb-media';

    const pictureEl = doc.createElement('picture');
    pictureEl.className = 'psb-lb-picture';
    const sourceEl = doc.createElement('source');
    sourceEl.className = 'psb-lb-source';
    sourceEl.setAttribute('type', 'image/avif');
    const stageImg = doc.createElement('img');
    stageImg.className = 'psb-lb-img';
    stageImg.draggable = false;
    pictureEl.append(sourceEl, stageImg);
    mediaWrap.appendChild(pictureEl);

    stage.append(prevBtn, mediaWrap, nextBtn);

    const bottombar = doc.createElement('div');
    bottombar.className = 'psb-lb-bottombar';

    const metaBox = doc.createElement('div');
    metaBox.className = 'psb-lb-meta';
    const captionEl = doc.createElement('p');
    captionEl.className = 'psb-lb-caption';
    const exifEl = doc.createElement('p');
    exifEl.className = 'psb-lb-exif';
    metaBox.append(captionEl, exifEl);

    const workLink = doc.createElement('a');
    workLink.className = 'psb-lb-ctrl psb-lb-work-link';
    workLink.dataset.psbLbAction = 'work-link';
    const workLinkLabel = doc.createElement('span');
    workLinkLabel.textContent = copy.viewWork;
    const workLinkArrow = createSvgIcon(doc, [ARROW_RIGHT_PATH], 16);
    workLink.append(workLinkLabel, workLinkArrow);

    bottombar.append(metaBox, workLink);
    overlay.append(topbar, stage, bottombar);
    doc.body.appendChild(overlay);
    if (doc.documentElement && doc.documentElement.classList) {
      doc.documentElement.classList.add('psb-lb-lock');
    }

    let currentIndex = ((startIndex % items.length) + items.length) % items.length;
    let zoom = 1;
    let panX = 0;
    let panY = 0;

    const clamp = (val, min, max) => Math.max(min, Math.min(max, val));

    const applyTransform = () => {
      const isZoomed = zoom > 1.01;
      if (!isZoomed) {
        zoom = 1;
        panX = 0;
        panY = 0;
        mediaWrap.style.transform = '';
      } else {
        const maxPanX = Math.max(180, ((win ? win.innerWidth : 1200) * (zoom - 1)) * 0.6);
        const maxPanY = Math.max(140, ((win ? win.innerHeight : 800) * (zoom - 1)) * 0.6);
        panX = clamp(panX, -maxPanX, maxPanX);
        panY = clamp(panY, -maxPanY, maxPanY);
        mediaWrap.style.transform =
          'translate3d(' +
          String(Math.round(panX)) +
          'px, ' +
          String(Math.round(panY)) +
          'px, 0) scale(' +
          String(Number(zoom.toFixed(3))) +
          ')';
      }
      stage.dataset.zoomed = isZoomed ? 'true' : 'false';
      zoomBtn.dataset.zoomed = isZoomed ? 'true' : 'false';
      zoomBtn.dataset.zoomIcon = isZoomed ? 'zoom-out' : 'zoom-in';
      if (zoomIconPath) {
        zoomIconPath.setAttribute('d', isZoomed ? ZOOM_OUT_PATH : ZOOM_IN_PATH);
      }
      zoomBtn.setAttribute('aria-pressed', isZoomed ? 'true' : 'false');
      zoomBtn.setAttribute('aria-label', isZoomed ? copy.zoomOut : copy.zoomIn);
      const displayZoom = Number.isInteger(Number(zoom.toFixed(1)))
        ? String(Math.round(zoom)) + '×'
        : String(Number(zoom.toFixed(1))) + '×';
      zoomLabel.textContent = isZoomed ? displayZoom : '1×';
    };

    const setZoom = (nextZoom) => {
      zoom = clamp(nextZoom, 1, 3);
      applyTransform();
    };

    const renderSlide = (index) => {
      currentIndex = ((index % items.length) + items.length) % items.length;
      const item = items[currentIndex];
      zoom = 1;
      panX = 0;
      panY = 0;
      applyTransform();

      const totalStr = String(items.length).padStart(2, '0');
      const curStr = String(currentIndex + 1).padStart(2, '0');
      counterEl.textContent = curStr + ' / ' + totalStr;

      if (item.avif) {
        if (!sourceEl.parentNode) {
          pictureEl.insertBefore(sourceEl, stageImg);
        }
        sourceEl.setAttribute('srcset', item.avif);
      } else {
        sourceEl.removeAttribute('srcset');
        if (sourceEl.parentNode) {
          sourceEl.remove();
        }
      }
      stageImg.setAttribute('src', item.src);
      stageImg.setAttribute('alt', item.alt || item.caption || '');

      if (item.caption) {
        captionEl.textContent = item.caption;
        captionEl.hidden = false;
      } else {
        captionEl.textContent = '';
        captionEl.hidden = true;
      }

      if (item.exif) {
        exifEl.textContent = item.exif;
        exifEl.hidden = false;
      } else {
        exifEl.textContent = '';
        exifEl.hidden = true;
      }

      if (item.href) {
        workLinkLabel.textContent =
          item.seriesCount > 1
            ? copy.viewSeries.replace('{n}', String(item.seriesCount))
            : copy.viewWork;
        if (item.seriesCount > 1) {
          workLink.dataset.psbLbSeriesCount = String(item.seriesCount);
        } else {
          workLink.dataset.psbLbSeriesCount = '';
        }
        workLink.setAttribute('href', item.href);
        if (/^https?:\/\//i.test(item.href)) {
          workLink.setAttribute('target', '_blank');
          workLink.setAttribute('rel', 'noopener noreferrer');
        } else {
          workLink.removeAttribute('target');
          workLink.removeAttribute('rel');
        }
        workLink.hidden = false;
      } else {
        workLinkLabel.textContent = copy.viewWork;
        workLink.dataset.psbLbSeriesCount = '';
        workLink.removeAttribute('href');
        workLink.hidden = true;
      }

      bottombar.hidden = Boolean(!item.caption && !item.exif && !item.href);

      if (items.length > 1 && typeof Image === 'function') {
        const nextItem = items[(currentIndex + 1) % items.length];
        if (nextItem && isSafeLightboxUrl(nextItem.avif || nextItem.src, false)) {
          const pre = new Image();
          pre.src = nextItem.avif || nextItem.src;
        }
      }
    };

    const go = (delta) => {
      if (items.length <= 1) return;
      renderSlide(currentIndex + delta);
    };

    zoomBtn.addEventListener('click', () => {
      setZoom(zoom > 1.01 ? 1 : 2);
    });
    closeBtn.addEventListener('click', () => {
      closeLightbox();
    });
    prevBtn.addEventListener('click', () => {
      go(-1);
    });
    nextBtn.addEventListener('click', () => {
      go(1);
    });

    mediaWrap.addEventListener('dblclick', (event) => {
      event.preventDefault();
      setZoom(zoom > 1.01 ? 1 : 2);
    });

    const onWheel = (event) => {
      event.preventDefault();
      const delta = event.deltaY < 0 ? 0.25 : -0.25;
      setZoom(zoom + delta);
    };
    stage.addEventListener('wheel', onWheel, { passive: false });

    const pointers = new Map();
    let dragStartX = 0;
    let dragStartY = 0;
    let startPanX = 0;
    let startPanY = 0;
    let swipeStartX = 0;
    let swipeStartY = 0;
    let pinchStartDist = 0;
    let pinchStartZoom = 1;
    let suppressBackdropClose = false;
    let wasPinching = false;
    let pointerDownTarget = null;
    let pointerCaptured = false;

    const getPinchDistance = () => {
      const pts = [...pointers.values()];
      if (pts.length < 2) return 0;
      return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    };

    stage.addEventListener('pointerdown', (event) => {
      if (event.target && typeof event.target.closest === 'function') {
        if (event.target.closest('button, a')) return;
      }
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      pointerDownTarget = event.target;
      pointerCaptured = false;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      suppressBackdropClose = false;
      if (pointers.size === 2) {
        wasPinching = true;
        pinchStartDist = getPinchDistance();
        pinchStartZoom = zoom;
      } else if (pointers.size === 1) {
        wasPinching = false;
        dragStartX = event.clientX;
        dragStartY = event.clientY;
        swipeStartX = event.clientX;
        swipeStartY = event.clientY;
        startPanX = panX;
        startPanY = panY;
        if (zoom > 1.01) {
          stage.dataset.dragging = 'true';
        }
      }
    });

    stage.addEventListener('pointermove', (event) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size >= 2 && pinchStartDist > 8) {
        if (!pointerCaptured && typeof stage.setPointerCapture === 'function') {
          try {
            stage.setPointerCapture(event.pointerId);
            pointerCaptured = true;
          } catch {
            // Ignore unsupported pointer capture
          }
        }
        suppressBackdropClose = true;
        const dist = getPinchDistance();
        if (dist > 0) {
          setZoom(pinchStartZoom * (dist / pinchStartDist));
        }
        return;
      }
      const dx = event.clientX - dragStartX;
      const dy = event.clientY - dragStartY;
      if (pointers.size === 1 && Math.hypot(dx, dy) > 6 && !pointerCaptured) {
        if (typeof stage.setPointerCapture === 'function') {
          try {
            stage.setPointerCapture(event.pointerId);
            pointerCaptured = true;
          } catch {
            // Ignore unsupported pointer capture
          }
        }
      }
      if (pointers.size === 1 && zoom > 1.01) {
        if (Math.hypot(dx, dy) > 4) {
          suppressBackdropClose = true;
        }
        panX = startPanX + dx;
        panY = startPanY + dy;
        applyTransform();
      }
    });

    const onPointerEnd = (event) => {
      if (!pointers.has(event.pointerId)) return;
      const dx = event.clientX - swipeStartX;
      const dy = event.clientY - swipeStartY;
      pointers.delete(event.pointerId);
      stage.dataset.dragging = 'false';
      pointerCaptured = false;
      try {
        if (
          typeof stage.hasPointerCapture === 'function' &&
          stage.hasPointerCapture(event.pointerId)
        ) {
          stage.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore unsupported pointer capture
      }
      if (
        !wasPinching &&
        pointers.size === 0 &&
        zoom <= 1.01 &&
        items.length > 1 &&
        Math.abs(dx) >= 48 &&
        Math.abs(dx) > Math.abs(dy) * 1.35
      ) {
        suppressBackdropClose = true;
        go(dx < 0 ? 1 : -1);
      }
      if (pointers.size === 0) {
        wasPinching = false;
      }
    };
    stage.addEventListener('pointerup', onPointerEnd);
    stage.addEventListener('pointercancel', onPointerEnd);

    overlay.addEventListener('click', (event) => {
      const startedOnMedia =
        pointerDownTarget && typeof mediaWrap.contains === 'function'
          ? mediaWrap.contains(pointerDownTarget)
          : false;
      pointerDownTarget = null;
      if (suppressBackdropClose) {
        suppressBackdropClose = false;
        return;
      }
      if (startedOnMedia) {
        return;
      }
      if (
        event.target === overlay ||
        event.target === stage ||
        event.target === topbar ||
        event.target === bottombar
      ) {
        closeLightbox();
      }
    });

    const getFocusableControls = () =>
      [zoomBtn, closeBtn, prevBtn, nextBtn, workLink].filter(
        (el) => !el.hidden && !el.disabled,
      );

    const onKeyDown = (event) => {
      if (!state) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeLightbox();
        return;
      }
      if (event.key === 'ArrowLeft') {
        if (items.length > 1) {
          event.preventDefault();
          go(-1);
        }
        return;
      }
      if (event.key === 'ArrowRight') {
        if (items.length > 1) {
          event.preventDefault();
          go(1);
        }
        return;
      }
      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        setZoom(zoom >= 2 ? Math.min(3, zoom + 0.5) : 2);
        return;
      }
      if (event.key === '-' || event.key === '0') {
        event.preventDefault();
        setZoom(event.key === '0' ? 1 : Math.max(1, zoom - 0.5));
        return;
      }
      if (event.key === 'Tab') {
        const focusables = getFocusableControls();
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const active = doc.activeElement;
        const idx = focusables.indexOf(active);
        if (event.shiftKey) {
          if (idx <= 0) {
            event.preventDefault();
            focusables[focusables.length - 1].focus();
          }
        } else if (idx === -1 || idx === focusables.length - 1) {
          event.preventDefault();
          focusables[0].focus();
        }
      }
    };
    doc.addEventListener('keydown', onKeyDown);

    const detachListeners = () => {
      doc.removeEventListener('keydown', onKeyDown);
      stage.removeEventListener('wheel', onWheel);
    };

    state = {
      overlay,
      triggerEl,
      detachListeners,
      go,
      setZoom,
      getZoom: () => zoom,
      getPan: () => ({ x: panX, y: panY }),
      getIndex: () => currentIndex,
    };

    renderSlide(currentIndex);
    if (reducedMotion || !win || typeof win.requestAnimationFrame !== 'function') {
      overlay.classList.add('is-open');
    } else {
      win.requestAnimationFrame(() => {
        overlay.classList.add('is-open');
      });
    }
    try {
      closeBtn.focus({ preventScroll: true });
    } catch {
      closeBtn.focus();
    }
  };

  const onDocumentClick = (event) => {
    if (event.defaultPrevented) return;
    if (typeof event.button === 'number' && event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    if (target.closest('.psb-lb-overlay, dialog')) return;

    const section = target.closest('section[data-psb-lightbox="1"]');
    if (!section) return;

    const anchor = target.closest('a[href]');
    if (anchor && !anchor.querySelector('img')) {
      return;
    }
    const control = target.closest('button, input, select, textarea, summary, [role="button"]');
    if (control && control.tagName !== 'IMG' && !control.querySelector('img')) {
      return;
    }

    const items = extractSectionLightboxItems(section);
    if (items.length === 0) return;

    let clickedImg = target.tagName === 'IMG' ? target : target.closest('img');
    if (!clickedImg) {
      const card = target.closest('figure, [data-psb-media], a');
      if (card && section.contains(card)) {
        const candidates = items.filter((entry) => card.contains(entry.img));
        if (candidates.length === 1) {
          clickedImg = candidates[0].img;
        }
      }
    }
    if (!clickedImg) return;

    const startIndex = items.findIndex((entry) => entry.img === clickedImg);
    if (startIndex === -1) return;

    event.preventDefault();
    const triggerEl =
      (anchor && anchor.contains(clickedImg) ? anchor : null) ||
      (control && control.contains(clickedImg) ? control : null) ||
      clickedImg;
    openLightbox(items, startIndex, triggerEl);
  };

  for (const section of sections) {
    const items = extractSectionLightboxItems(section);
    for (const item of items) {
      const img = item.img;
      const hasInteractiveParent =
        typeof img.closest === 'function' &&
        Boolean(img.closest('a[href], button, [role="button"]'));
      if (!hasInteractiveParent) {
        if (!img.hasAttribute('tabindex')) img.setAttribute('tabindex', '0');
        if (!img.hasAttribute('role')) img.setAttribute('role', 'button');
        if (!img.hasAttribute('aria-label')) {
          img.setAttribute('aria-label', item.caption || item.alt || 'Open image');
        }
      }
    }
  }

  const onDocumentKeyDown = (event) => {
    if (state || event.defaultPrevented) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target;
    if (!target || target.tagName !== 'IMG' || typeof target.closest !== 'function') return;
    if (target.closest('a[href], button')) return;
    const section = target.closest('section[data-psb-lightbox="1"]');
    if (!section) return;
    const items = extractSectionLightboxItems(section);
    const startIndex = items.findIndex((entry) => entry.img === target);
    if (startIndex === -1) return;
    event.preventDefault();
    openLightbox(items, startIndex, target);
  };

  doc.addEventListener('click', onDocumentClick);
  doc.addEventListener('keydown', onDocumentKeyDown);

  const cleanup = () => {
    closeLightbox();
    doc.removeEventListener('click', onDocumentClick);
    doc.removeEventListener('keydown', onDocumentKeyDown);
  };
  const onPageHide = (event) => {
    if (event && event.persisted) {
      closeLightbox();
      return;
    }
    cleanup();
  };
  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('pagehide', onPageHide);
  }
  return () => {
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener('pagehide', onPageHide);
    }
    cleanup();
  };
}

if (typeof document !== 'undefined') {
  initDarkroomLightbox(document);
}
`;
