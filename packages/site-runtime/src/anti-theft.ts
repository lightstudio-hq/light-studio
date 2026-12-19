import type { AntiTheftSettings } from '@psb/core-schema';

export const ANTI_THEFT_CSS = String.raw`#psb-main img,
[data-psb-media] img,
.psb-gallery-frame img {
  -webkit-user-drag: none;
  user-select: none;
  -webkit-touch-callout: none;
}

.psb-anti-theft-toast {
  position: fixed;
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%);
  z-index: 9999;
  padding: 8px 16px;
  border-radius: 999px;
  background: rgba(18, 18, 22, 0.9);
  color: #f4f4f5;
  font-size: 13px;
  line-height: 1.4;
  letter-spacing: 0.01em;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  pointer-events: none;
  opacity: 0;
  transition: opacity 180ms ease;
}

.psb-anti-theft-toast.is-visible {
  opacity: 1;
}
`;

export function buildAntiTheftScriptSource(config: AntiTheftSettings): string {
  const blockContextMenu = config.disableContextMenu !== false;
  const blockDrag = config.disableDrag !== false;
  const noticeText = typeof config.noticeText === 'string' ? config.noticeText.trim() : '';

  return (
    'const BLOCK_CONTEXT=' +
    JSON.stringify(blockContextMenu) +
    ';const BLOCK_DRAG=' +
    JSON.stringify(blockDrag) +
    ';const NOTICE_TEXT=' +
    JSON.stringify(noticeText).replaceAll('<', '\\u003c') +
    ';\n' +
    String.raw`export function isProtectedMediaTarget(target) {
  if (!target || typeof target.closest !== 'function') return false;
  if (target.tagName === 'IMG') return true;
  if (target.closest('[data-psb-media]') && !target.closest('a,button,input,textarea,select')) {
    return true;
  }
  return false;
}

export function initAntiTheft(doc = typeof document !== 'undefined' ? document : undefined) {
  if (!doc) return () => {};
  const win = doc.defaultView || (typeof window !== 'undefined' ? window : undefined);
  let timer = 0;
  let toastEl = null;

  if (BLOCK_DRAG) {
    const imgs = doc.querySelectorAll('#psb-main img, [data-psb-media] img, .psb-gallery-frame img');
    for (const img of imgs) {
      img.draggable = false;
    }
  }

  const showNotice = () => {
    if (!NOTICE_TEXT || !doc.body) return;
    if (!toastEl) {
      toastEl = doc.createElement('div');
      toastEl.className = 'psb-anti-theft-toast';
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      toastEl.dataset.psbAntiTheftToast = 'true';
      doc.body.appendChild(toastEl);
    }
    toastEl.textContent = NOTICE_TEXT;
    toastEl.classList.add('is-visible');
    if (timer && win && win.clearTimeout) win.clearTimeout(timer);
    if (win && win.setTimeout) {
      timer = win.setTimeout(() => {
        if (toastEl) toastEl.classList.remove('is-visible');
      }, 1800);
    }
  };

  const onContextMenu = (event) => {
    if (!BLOCK_CONTEXT) return;
    if (!isProtectedMediaTarget(event.target)) return;
    event.preventDefault();
    showNotice();
  };

  const onDragStart = (event) => {
    if (!BLOCK_DRAG) return;
    if (!isProtectedMediaTarget(event.target)) return;
    event.preventDefault();
  };

  doc.addEventListener('contextmenu', onContextMenu);
  doc.addEventListener('dragstart', onDragStart);

  const cleanup = () => {
    if (timer && win && win.clearTimeout) win.clearTimeout(timer);
    doc.removeEventListener('contextmenu', onContextMenu);
    doc.removeEventListener('dragstart', onDragStart);
  };
  const onPageHide = (event) => {
    if (event && event.persisted) return;
    cleanup();
  };
  if (win && win.addEventListener) {
    win.addEventListener('pagehide', onPageHide);
  }
  return () => {
    if (win && win.removeEventListener) {
      win.removeEventListener('pagehide', onPageHide);
    }
    cleanup();
  };
}

if (typeof document !== 'undefined') {
  initAntiTheft(document);
}
`
  );
}
