/**
 * 启动页交互行为回归与资源同步构建单测（PR1 深度审计修复项）：
 * - <dialog> 框内拖选文字拖到遮罩松开不误关、真点击遮罩才关闭、关闭后焦点回原触发器；
 * - 模板卡片内「结构与风格预览」按钮按 Enter/Space 不被父级 radiogroup keydown 拦截；
 * - 语言分段滑块亚像素定位、隐藏→可见恢复、reduced-motion 瞬切与点击平滑切换；
 * - 最近站点列表渲染拒绝 XSS HTML 注入，置顶/移除后键盘焦点不丢失；
 * - sync-preload.mjs 跨平台路径、缺失 dist 创建、字体回退与明确报错。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';

import { describe, expect, it } from 'vitest';

interface SyncPreloadModule {
  readonly LAUNCHER_ASSETS: readonly string[];
  readonly LAUNCHER_FONTS: readonly string[];
  readonly syncDesktopAssets: (options?: { appDir?: string; repoRoot?: string }) => void;
}

const syncPreloadUrl = new URL('../../../apps/desktop/scripts/sync-preload.mjs', import.meta.url)
  .href;
async function loadSyncPreload(): Promise<SyncPreloadModule> {
  return (await import(syncPreloadUrl)) as SyncPreloadModule;
}

const DESKTOP_SRC = join(process.cwd(), 'apps', 'desktop', 'src');
const LAUNCHER_JS = readFileSync(join(DESKTOP_SRC, 'launcher.js'), 'utf8');

type Listener = (event: FakeEvent) => void;

interface FakeEvent {
  type: string;
  target: FakeElement | null;
  key?: string;
  button?: number;
  detail?: number;
  clientX?: number;
  clientY?: number;
  isPrimary?: boolean;
  defaultPrevented: boolean;
  propagationStopped: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
}

function createEvent(
  type: string,
  init: Partial<
    Pick<FakeEvent, 'key' | 'button' | 'detail' | 'clientX' | 'clientY' | 'isPrimary'>
  > = {},
): FakeEvent {
  const evt: FakeEvent = {
    type,
    target: null,
    ...init,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() {
      evt.defaultPrevented = true;
    },
    stopPropagation() {
      evt.propagationStopped = true;
    },
  };
  return evt;
}

class FakeClassList {
  private readonly items = new Set<string>();
  constructor(initial = '') {
    for (const token of initial.split(/\s+/u).filter(Boolean)) {
      this.items.add(token);
    }
  }
  add(...tokens: string[]): void {
    for (const t of tokens) this.items.add(t);
  }
  remove(...tokens: string[]): void {
    for (const t of tokens) this.items.delete(t);
  }
  contains(token: string): boolean {
    return this.items.has(token);
  }
  toggle(token: string, force?: boolean): boolean {
    if (force === undefined) {
      if (this.items.has(token)) {
        this.items.delete(token);
        return false;
      }
      this.items.add(token);
      return true;
    }
    if (force) this.items.add(token);
    else this.items.delete(token);
    return force;
  }
  toString(): string {
    return [...this.items].join(' ');
  }
}

class FakeStyle {
  transition = '';
  private readonly props = new Map<string, string>();
  setProperty(name: string, value: string): void {
    this.props.set(name, value);
  }
  getPropertyValue(name: string): string {
    return this.props.get(name) ?? '';
  }
}

class FakeElement {
  id = '';
  tagName: string;
  parentNode: FakeElement | null = null;
  children: FakeElement[] = [];
  attrs = new Map<string, string>();
  classList: FakeClassList;
  style = new FakeStyle();
  dataset: Record<string, string> = {};
  disabled = false;
  hidden = false;
  open = false;
  title = '';
  placeholder = '';
  value = '';
  options: FakeElement[] = [];
  textContent = '';
  clientLeft = 0;
  offsetLeft = 0;
  offsetWidth = 0;
  private rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  private readonly listeners = new Map<string, Listener[]>();
  private readonly doc: FakeDocument;
  innerHTMLWrites = 0;

  constructor(doc: FakeDocument, tagName: string, className = '') {
    this.doc = doc;
    this.tagName = tagName.toUpperCase();
    this.classList = new FakeClassList(className);
  }

  get className(): string {
    return this.classList.toString();
  }
  set className(val: string) {
    this.classList = new FakeClassList(val);
  }

  get innerHTML(): string {
    return '';
  }
  set innerHTML(val: string) {
    if (val !== '') {
      this.innerHTMLWrites += 1;
    }
    this.children = [];
  }

  setRect(r: { left: number; top: number; width: number; height: number }): void {
    this.rect = {
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
      right: r.left + r.width,
      bottom: r.top + r.height,
    };
  }

  getBoundingClientRect() {
    return { ...this.rect };
  }

  appendChild(child: FakeElement): FakeElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, String(value));
    if (name === 'id') this.id = String(value);
    if (name === 'hidden') this.hidden = true;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
    if (name === 'hidden') this.hidden = false;
  }

  focus(): void {
    this.doc.activeElement = this;
  }

  showModal(): void {
    if (this.open) {
      throw new Error("InvalidStateError: The element already has an 'open' attribute");
    }
    this.open = true;
    this.setAttribute('open', 'open');
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.removeAttribute('open');
    this.dispatchEvent(createEvent('close'));
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  dispatchEvent(event: FakeEvent): boolean {
    return dispatchFromElement(this, event);
  }

  getListeners(type: string): readonly Listener[] {
    return this.listeners.get(type) ?? [];
  }

  matchesSelector(selector: string): boolean {
    const trimmed = selector.trim();
    if (trimmed.startsWith('.')) {
      return this.classList.contains(trimmed.slice(1));
    }
    const attrEq = trimmed.match(
      /^([a-z]+)?\[([^=\]]+)(?:="([^"]*)")?\](?:\[([^=\]]+)="([^"]*)"\])?$/u,
    );
    if (attrEq) {
      const [, tag, attr1, val1, attr2, val2] = attrEq;
      if (tag && this.tagName !== tag.toUpperCase()) return false;
      if (attr1) {
        const actual = this.getAttribute(attr1);
        if (actual === null) return false;
        if (val1 !== undefined && actual !== val1) return false;
      }
      if (attr2) {
        const actual2 = this.getAttribute(attr2);
        if (actual2 !== val2) return false;
      }
      return true;
    }
    return this.tagName === trimmed.toUpperCase();
  }

  closest(selector: string): FakeElement | null {
    return findClosestElement(this, selector);
  }

  querySelectorAll(selector: string): FakeElement[] {
    const results: FakeElement[] = [];
    const visit = (node: FakeElement): void => {
      for (const child of node.children) {
        if (child.matchesSelector(selector)) results.push(child);
        visit(child);
      }
    };
    visit(this);
    return results;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function dispatchFromElement(origin: FakeElement, event: FakeEvent): boolean {
  if (event.target === null) {
    event.target = origin;
  }
  let current: FakeElement | null = origin;
  const bubbles = event.type !== 'close' && event.type !== 'cancel' && event.type !== 'blur';
  while (current !== null) {
    for (const listener of current.getListeners(event.type)) {
      listener(event);
    }
    if (!bubbles || event.propagationStopped) {
      break;
    }
    current = current.parentNode;
  }
  return !event.defaultPrevented;
}

function findClosestElement(origin: FakeElement, selector: string): FakeElement | null {
  let cur: FakeElement | null = origin;
  while (cur !== null) {
    if (cur.matchesSelector(selector)) return cur;
    cur = cur.parentNode;
  }
  return null;
}

class FakeDocument {
  documentElement: FakeElement;
  body: FakeElement;
  activeElement: FakeElement | null = null;
  hidden = false;
  title = '';
  fonts = { ready: Promise.resolve() };
  private readonly listeners = new Map<string, Listener[]>();

  constructor() {
    this.documentElement = new FakeElement(this, 'html');
    this.body = new FakeElement(this, 'body');
    this.documentElement.appendChild(this.body);
  }

  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag);
  }

  createElementNS(_ns: string, tag: string): FakeElement {
    return new FakeElement(this, tag);
  }

  getElementById(id: string): FakeElement | null {
    const queue = [this.documentElement];
    while (queue.length > 0) {
      const node = queue.shift()!;
      if (node.id === id) return node;
      queue.push(...node.children);
    }
    return null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.documentElement.querySelectorAll(selector);
  }

  querySelector(selector: string): FakeElement | null {
    return this.documentElement.querySelector(selector);
  }

  contains(el: FakeElement | null): boolean {
    let cur = el;
    while (cur !== null) {
      if (cur === this.documentElement) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(listener);
    if (idx >= 0) list.splice(idx, 1);
  }

  getListenerCount(type: string): number {
    return (this.listeners.get(type) ?? []).length;
  }

  dispatchEvent(event: FakeEvent): void {
    for (const listener of [...(this.listeners.get(event.type) ?? [])]) {
      listener(event);
    }
  }
}

function mountLauncherHarness(
  options: {
    reducedMotion?: boolean;
    initialSegHidden?: boolean;
    bridgeOverrides?: Record<string, unknown>;
  } = {},
) {
  const doc = new FakeDocument();
  const make = (tag: string, id?: string, className?: string): FakeElement => {
    const el = new FakeElement(doc, tag, className);
    if (id) el.id = id;
    return el;
  };

  // UI Lang Segmented Control
  const uiLangSeg = make('div', undefined, 'np-seg-group np-ui-lang-seg');
  uiLangSeg.clientLeft = 1;
  const uiLangInd = make('span', undefined, 'np-seg-indicator');
  uiLangSeg.appendChild(uiLangInd);
  const uiLocales = ['zh-CN', 'zh-TW', 'en', 'ja'];
  const uiLangBtns = uiLocales.map((loc, idx) => {
    const btn = make('button', undefined, 'np-seg-btn');
    btn.setAttribute('data-ui-locale', loc);
    btn.setAttribute('aria-checked', idx === 0 ? 'true' : 'false');
    btn.setRect({ left: 100 + 1 + 2 + idx * 42.5, top: 10, width: 40.5, height: 24 });
    uiLangSeg.appendChild(btn);
    return btn;
  });
  uiLangSeg.setRect({ left: 100, top: 8, width: 180, height: 30 });
  doc.body.appendChild(uiLangSeg);

  // Site Locale Segmented Control
  const localeSeg = make('div', undefined, 'np-seg-group np-locale-seg');
  localeSeg.clientLeft = 1;
  const localeInd = make('span', undefined, 'np-seg-indicator');
  localeSeg.appendChild(localeInd);
  const siteLocaleBtns = uiLocales.map((loc, idx) => {
    const btn = make('button', undefined, 'np-seg-btn');
    btn.setAttribute('data-site-locale', loc);
    btn.setAttribute('aria-checked', idx === 0 ? 'true' : 'false');
    if (options.initialSegHidden) {
      btn.setRect({ left: 0, top: 0, width: 0, height: 0 });
    } else {
      btn.setRect({ left: 200 + 1 + 3 + idx * 64.25, top: 200, width: 62.25, height: 28 });
    }
    localeSeg.appendChild(btn);
    return btn;
  });
  localeSeg.setRect(
    options.initialSegHidden
      ? { left: 0, top: 0, width: 0, height: 0 }
      : { left: 200, top: 197, width: 266, height: 36 },
  );
  doc.body.appendChild(localeSeg);

  // Template Cards with nested Preview Buttons
  const tplIds = ['swiss-editorial-portfolio', 'soft-minimal-gallery', 'blank'];
  const tplCards: FakeElement[] = [];
  const previewBtns: FakeElement[] = [];
  for (const tid of tplIds) {
    const card = make('div', undefined, 'np-tpl-card');
    card.setAttribute('data-template', tid);
    const nameEl = make('span', undefined, 'np-tpl-name');
    const descEl = make('p', undefined, 'np-tpl-desc');
    const previewBtn = make('button', undefined, 'np-tpl-preview-link');
    previewBtn.setAttribute('data-preview-template', tid);
    const previewLabel = make('span', undefined, 'np-tpl-preview-label');
    previewBtn.appendChild(previewLabel);
    card.appendChild(nameEl);
    card.appendChild(descEl);
    card.appendChild(previewBtn);
    doc.body.appendChild(card);
    tplCards.push(card);
    previewBtns.push(previewBtn);
  }

  // Preview Dialog
  const previewDialog = make('dialog', 'tpl-preview-dialog', 'np-dialog');
  previewDialog.setRect({ left: 200, top: 120, width: 520, height: 360 });
  const previewTitle = make('h3', 'tpl-preview-title');
  const previewDesc = make('p', 'tpl-preview-desc');
  const previewPages = make('ul', 'tpl-preview-pages');
  const previewLook = make('p', 'tpl-preview-look');
  const previewApply = make('button', 'tpl-preview-apply');
  const previewClose = make('button', 'tpl-preview-close');
  previewDialog.appendChild(previewTitle);
  previewDialog.appendChild(previewDesc);
  previewDialog.appendChild(previewPages);
  previewDialog.appendChild(previewLook);
  previewDialog.appendChild(previewApply);
  previewDialog.appendChild(previewClose);
  doc.body.appendChild(previewDialog);

  // Recent List & Search & Pick Dir & Status
  const recentSearch = make('input', 'recent-search');
  const recentList = make('ul', 'recent-list');
  const recentEmpty = make('p', 'recent-empty');
  const pickDirBtn = make('button', 'pick-dir');
  const statusEl = make('div', 'status');
  const cancelNoteEl = make('div', 'cancel-note');
  const themeToggleBtn = make('button', 'theme-toggle');
  const themeToggleLabel = make('span', 'theme-toggle-label');
  themeToggleBtn.appendChild(themeToggleLabel);
  doc.body.appendChild(recentSearch);
  doc.body.appendChild(recentList);
  doc.body.appendChild(recentEmpty);
  doc.body.appendChild(pickDirBtn);
  doc.body.appendChild(statusEl);
  doc.body.appendChild(cancelNoteEl);
  doc.body.appendChild(themeToggleBtn);

  const windowListeners = new Map<string, Listener[]>();
  const visualViewportListeners = new Map<string, Listener[]>();
  let reducedMotion = options.reducedMotion === true;
  const resizeObservers: Array<{ cb: () => void; target: FakeElement; disconnected: boolean }> = [];
  let uiLangUnsubscribed = false;
  const storage = new Map<string, string>();
  const psbDesktop = {
    platform: 'win32',
    getUiLanguage: () => 'zh-CN',
    setUiLanguage: () => Promise.resolve('zh-CN'),
    setWindowTheme: () => Promise.resolve(),
    getRecentProjects: () => Promise.resolve([]),
    togglePinRecentProject: () => Promise.resolve([]),
    removeRecentProject: () => Promise.resolve([]),
    pickNewSiteDirectory: () => Promise.resolve({ canceled: true }),
    onUiLanguageChanged: () => () => {
      uiLangUnsubscribed = true;
    },
    ...options.bridgeOverrides,
  };

  const winObj = {
    location: { search: '?lang=zh-CN&theme=dark' },
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
    },
    matchMedia: (query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? reducedMotion : false,
    }),
    addEventListener: (type: string, fn: Listener) => {
      const list = windowListeners.get(type) ?? [];
      list.push(fn);
      windowListeners.set(type, list);
    },
    removeEventListener: (type: string, fn: Listener) => {
      const list = windowListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent: (event: FakeEvent) => {
      for (const fn of [...(windowListeners.get(event.type) ?? [])]) {
        fn(event);
      }
    },
    visualViewport: {
      addEventListener: (type: string, fn: Listener) => {
        const list = visualViewportListeners.get(type) ?? [];
        list.push(fn);
        visualViewportListeners.set(type, list);
      },
      removeEventListener: (type: string, fn: Listener) => {
        const list = visualViewportListeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
    },
    requestAnimationFrame: (cb: () => void) => cb(),
    ResizeObserver: class {
      private readonly cb: () => void;
      private entry: { cb: () => void; target: FakeElement; disconnected: boolean } | null = null;
      constructor(cb: () => void) {
        this.cb = cb;
      }
      observe(target: FakeElement): void {
        this.entry = { cb: this.cb, target, disconnected: false };
        resizeObservers.push(this.entry);
      }
      disconnect(): void {
        if (this.entry) this.entry.disconnected = true;
      }
    },
    psbDesktop,
  };

  const ctx = {
    window: winObj,
    document: doc,
    navigator: { language: 'zh-CN', languages: ['zh-CN'] },
    URLSearchParams,
    Promise,
    Date,
    Number,
    Array,
    String,
    Boolean,
    Math,
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(LAUNCHER_JS, ctx);

  return {
    doc,
    winObj,
    uiLangSeg,
    uiLangInd,
    uiLangBtns,
    localeSeg,
    localeInd,
    siteLocaleBtns,
    tplCards,
    previewBtns,
    previewDialog,
    previewLook,
    recentSearch,
    recentList,
    recentEmpty,
    pickDirBtn,
    statusEl,
    themeToggleBtn,
    windowListeners,
    visualViewportListeners,
    resizeObservers,
    isUiLangUnsubscribed: () => uiLangUnsubscribed,
    setReducedMotion: (v: boolean) => {
      reducedMotion = v;
    },
    triggerResizeObservers: () => {
      for (const ro of resizeObservers) {
        if (!ro.disconnected) ro.cb();
      }
    },
  };
}

describe('launcher.js 真实交互与无障碍回归', () => {
  it('<dialog> 内部拖选文本拖到遮罩松开不误关；真点击遮罩才关闭并恢复触发器焦点', () => {
    const h = mountLauncherHarness();
    const triggerBtn = h.previewBtns[0]!;
    triggerBtn.focus();
    triggerBtn.dispatchEvent(createEvent('click', { detail: 1 }));
    expect(h.previewDialog.open).toBe(true);

    // 场景 1：在弹窗内容上按下鼠标（拖选文字），拖拽到弹窗外遮罩松开触发 dialog click → 不得关闭！
    h.previewLook.dispatchEvent(
      createEvent('pointerdown', { button: 0, clientX: 300, clientY: 220 }),
    );
    h.previewLook.dispatchEvent(
      createEvent('mousedown', { button: 0, clientX: 300, clientY: 220 }),
    );
    h.previewDialog.dispatchEvent(createEvent('click', { detail: 1, clientX: 20, clientY: 20 }));
    expect(h.previewDialog.open).toBe(true);

    // 场景 2：右键点击遮罩 → 不得关闭
    h.previewDialog.dispatchEvent(
      createEvent('mousedown', { button: 2, clientX: 20, clientY: 20 }),
    );
    h.previewDialog.dispatchEvent(createEvent('click', { detail: 1, clientX: 20, clientY: 20 }));
    expect(h.previewDialog.open).toBe(true);

    // 场景 3：左键在遮罩外按下并在遮罩外松开 → 正常关闭，焦点恢复到原触发按钮
    h.previewDialog.dispatchEvent(
      createEvent('pointerdown', { button: 0, clientX: 20, clientY: 20 }),
    );
    h.previewDialog.dispatchEvent(
      createEvent('mousedown', { button: 0, clientX: 20, clientY: 20 }),
    );
    h.previewDialog.dispatchEvent(createEvent('click', { detail: 1, clientX: 20, clientY: 20 }));
    expect(h.previewDialog.open).toBe(false);
    expect(h.doc.activeElement).toBe(triggerBtn);
  });

  it('模板卡内「结构与风格预览」按钮按 Enter / Space 不被父级 radiogroup keydown 阻止', () => {
    const h = mountLauncherHarness();
    const previewBtn = h.previewBtns[1]!;

    const enterEvt = createEvent('keydown', { key: 'Enter' });
    previewBtn.dispatchEvent(enterEvt);
    expect(enterEvt.defaultPrevented).toBe(false);

    const spaceEvt = createEvent('keydown', { key: ' ' });
    previewBtn.dispatchEvent(spaceEvt);
    expect(spaceEvt.defaultPrevented).toBe(false);

    // 而直接聚焦在模板卡片本身按 ArrowRight 仍正常切换选中并移动焦点
    const arrowEvt = createEvent('keydown', { key: 'ArrowRight' });
    h.tplCards[0]!.dispatchEvent(arrowEvt);
    expect(arrowEvt.defaultPrevented).toBe(true);
    expect(h.tplCards[1]!.getAttribute('aria-checked')).toBe('true');
    expect(h.doc.activeElement).toBe(h.tplCards[1]);
  });

  it('分段滑块支持亚像素定位、隐藏→可见恢复，且仅在初始化/缩放/reduced-motion 瞬切', () => {
    const h = mountLauncherHarness({ initialSegHidden: true });
    // 初始隐藏（宽=0）时不错误标记 is-ready
    expect(h.localeSeg.classList.contains('is-ready')).toBe(false);

    // 容器变为可见（带亚像素宽度 62.25px）并触发 visibilitychange → 立即定位并就绪
    h.localeSeg.setRect({ left: 200, top: 197, width: 266, height: 36 });
    h.siteLocaleBtns.forEach((btn, idx) => {
      btn.setRect({ left: 200 + 1 + 3 + idx * 64.25, top: 200, width: 62.25, height: 28 });
    });
    h.doc.hidden = false;
    h.doc.dispatchEvent(createEvent('visibilitychange'));
    expect(h.localeSeg.classList.contains('is-ready')).toBe(true);
    expect(h.localeSeg.style.getPropertyValue('--seg-x')).toBe('3px');
    expect(h.localeSeg.style.getPropertyValue('--seg-w')).toBe('62.25px');

    // 点击第二个站点语言按钮 → 精确亚像素位移，保持平滑过渡（未强行设为 transition='none'）
    h.siteLocaleBtns[1]!.dispatchEvent(createEvent('click', { detail: 1 }));
    expect(h.localeSeg.style.getPropertyValue('--seg-x')).toBe('67.25px');
    expect(h.localeInd.style.transition).toBe('');

    // 点击顶栏 UI 语言按钮切换为 English → 同样平滑滑动并更新 theme-toggle aria-label
    h.uiLangBtns[2]!.dispatchEvent(createEvent('click', { detail: 1 }));
    expect(h.uiLangSeg.style.getPropertyValue('--seg-x')).toBe('87px');
    expect(h.themeToggleBtn.getAttribute('aria-label')).toBe('Light mode');
  });

  it('最近站点渲染严防 XSS、置顶/移除恢复焦点，且目录选择 IPC 异常不产生未捕获拒绝', async () => {
    const xssRoot = 'C:\\sites\\<img src=x onerror=alert(1)>';
    const secondRoot = 'C:\\sites\\second-site';
    let entries: Array<{ root: string; name: string; openedAt: string; pinned?: boolean }> = [
      { root: xssRoot, name: '<script>alert(1)</script>', openedAt: '2026-05-01T08:00:00Z' },
      { root: secondRoot, name: 'Second Site', openedAt: '2026-05-01T07:00:00Z' },
    ];
    const h = mountLauncherHarness({
      bridgeOverrides: {
        getRecentProjects: () => Promise.resolve(entries),
        togglePinRecentProject: (root: string) => {
          entries = entries.map((e) => (e.root === root ? { ...e, pinned: !e.pinned } : e));
          return Promise.resolve(entries);
        },
        removeRecentProject: (root: string) => {
          entries = entries.filter((e) => e.root !== root);
          return Promise.resolve(entries);
        },
        pickNewSiteDirectory: () => Promise.reject(new Error('IPC dialog failed')),
      },
    });
    const flush = () => new Promise<void>((resolveFlush) => setTimeout(resolveFlush, 0));
    // 等待启动期 refreshRecent 跨 realm 微任务完成
    await flush();

    // XSS 载荷仅走 textContent，recentList 不写入非空 innerHTML
    expect(h.recentList.innerHTMLWrites).toBe(0);
    const firstName = h.recentList.querySelector('.np-recent-name');
    expect(firstName?.textContent).toBe('<script>alert(1)</script>');

    // 聚焦置顶按钮触发置顶后，焦点仍保留在对应置顶按钮上
    const pinBtn = h.recentList.querySelector('[data-recent-pin]')!;
    pinBtn.focus();
    pinBtn.dispatchEvent(createEvent('click', { detail: 1 }));
    await flush();
    expect(h.doc.activeElement?.getAttribute('data-recent-pin')).toBe(xssRoot);

    // 聚焦移除按钮移除第一项后，焦点顺延到下一条最近站点按钮
    const removeBtn = h.recentList.querySelector('[data-recent-remove]')!;
    removeBtn.focus();
    removeBtn.dispatchEvent(createEvent('click', { detail: 1 }));
    await flush();
    expect(h.doc.activeElement?.getAttribute('data-recent-root')).toBe(secondRoot);

    // 异步目录选择 IPC 抛错被兜底到状态提示栏，不产生未捕获拒绝
    h.pickDirBtn.dispatchEvent(createEvent('click', { detail: 1 }));
    await flush();
    expect(h.statusEl.hidden).toBe(false);
    expect(h.statusEl.textContent).toBe('IPC dialog failed');
  });

  it('Round-2 回归：遮罩拖出窗口/失焦/副指触摸不残留状态、重复打开预览不抛异常、选择器互斥与 pagehide 清理监听', async () => {
    let pickCalls = 0;
    let resolvePick!: (val: { canceled: true }) => void;
    let themeCalls = 0;
    const h = mountLauncherHarness({
      bridgeOverrides: {
        setWindowTheme: () => {
          themeCalls += 1;
          return Promise.reject(new Error('theme IPC failed'));
        },
        pickNewSiteDirectory: () => {
          pickCalls += 1;
          return new Promise<{ canceled: true }>((res) => {
            resolvePick = res;
          });
        },
      },
    });
    const flush = () => new Promise<void>((resolveFlush) => setTimeout(resolveFlush, 10));

    // 1) 在弹窗打开后按住遮罩并失焦（模拟拖出窗口/Alt+Tab），残留状态必须清零
    const triggerBtn = h.previewBtns[0]!;
    triggerBtn.focus();
    triggerBtn.dispatchEvent(createEvent('click', { detail: 1 }));
    expect(h.previewDialog.open).toBe(true);

    // 重复触发预览不抛 InvalidStateError，也不覆盖原始触发器焦点引用
    expect(() =>
      h.previewBtns[1]!.dispatchEvent(createEvent('click', { detail: 1 })),
    ).not.toThrow();

    h.previewDialog.dispatchEvent(
      createEvent('pointerdown', { button: 0, isPrimary: true, clientX: 20, clientY: 20 }),
    );
    h.winObj.dispatchEvent(createEvent('blur'));
    h.previewDialog.dispatchEvent(createEvent('click', { detail: 1, clientX: 20, clientY: 20 }));
    expect(h.previewDialog.open).toBe(true);

    // 2) 在遮罩按下后拖出窗口并触发 window mouseup（不产生 click），下个事件循环自动清零状态
    h.previewDialog.dispatchEvent(
      createEvent('pointerdown', { button: 0, isPrimary: true, clientX: 20, clientY: 20 }),
    );
    h.winObj.dispatchEvent(createEvent('mouseup', { button: 0, clientX: -50, clientY: -50 }));
    await flush();
    h.previewDialog.dispatchEvent(createEvent('click', { detail: 1, clientX: 20, clientY: 20 }));
    expect(h.previewDialog.open).toBe(true);

    // 3) 非主指多点触控（isPrimary=false）落到遮罩不污染主指状态；合成键盘 click(detail=0) 不误关
    h.previewLook.dispatchEvent(
      createEvent('pointerdown', { button: 0, isPrimary: true, clientX: 300, clientY: 220 }),
    );
    h.previewDialog.dispatchEvent(
      createEvent('pointerdown', { button: 0, isPrimary: false, clientX: 20, clientY: 20 }),
    );
    h.previewDialog.dispatchEvent(createEvent('click', { detail: 1, clientX: 20, clientY: 20 }));
    expect(h.previewDialog.open).toBe(true);

    h.previewDialog.dispatchEvent(
      createEvent('pointerdown', { button: 0, isPrimary: true, clientX: 20, clientY: 20 }),
    );
    h.previewDialog.dispatchEvent(createEvent('click', { detail: 0, clientX: 0, clientY: 0 }));
    expect(h.previewDialog.open).toBe(true);

    // 正常点击遮罩关闭并还原到最初触发按钮
    h.previewDialog.dispatchEvent(
      createEvent('pointerdown', { button: 0, isPrimary: true, clientX: 20, clientY: 20 }),
    );
    h.previewDialog.dispatchEvent(createEvent('click', { detail: 1, clientX: 20, clientY: 20 }));
    expect(h.previewDialog.open).toBe(false);
    expect(h.doc.activeElement).toBe(triggerBtn);

    // 4) 主题切换 IPC 拒绝被吞掉不触发未捕获拒绝
    h.themeToggleBtn.dispatchEvent(createEvent('click', { detail: 1 }));
    await flush();
    expect(themeCalls).toBe(1);

    // 5) 原生目录选择器在途期间连点不重复触发 IPC
    h.pickDirBtn.dispatchEvent(createEvent('click', { detail: 1 }));
    h.pickDirBtn.dispatchEvent(createEvent('click', { detail: 1 }));
    expect(pickCalls).toBe(1);
    resolvePick({ canceled: true });
    await flush();
    h.pickDirBtn.dispatchEvent(createEvent('click', { detail: 1 }));
    expect(pickCalls).toBe(2);
    resolvePick({ canceled: true });
    await flush();

    // 6) pagehide 卸载时完整回收 ResizeObserver、visualViewport/window/document 监听与 IPC 订阅
    h.winObj.dispatchEvent(createEvent('pagehide'));
    expect(h.isUiLangUnsubscribed()).toBe(true);
    expect(h.resizeObservers.every((ro) => ro.disconnected)).toBe(true);
    expect((h.windowListeners.get('resize') ?? []).length).toBe(0);
    expect((h.windowListeners.get('blur') ?? []).length).toBe(0);
    expect((h.windowListeners.get('mouseup') ?? []).length).toBe(0);
    expect((h.visualViewportListeners.get('resize') ?? []).length).toBe(0);
    expect(h.doc.getListenerCount('visibilitychange')).toBe(0);
  });

  it('Final Review 回归：最近站点快速并发置顶/移除乱序返回时丢弃旧响应，不复活已删项也不回弹状态', async () => {
    const siteA = 'C:\\sites\\alpha';
    const siteB = 'C:\\sites\\beta';
    let resolvePin!: (
      entries: Array<{ root: string; name: string; openedAt: string; pinned?: boolean }>,
    ) => void;
    let resolveRemove!: (
      entries: Array<{ root: string; name: string; openedAt: string; pinned?: boolean }>,
    ) => void;
    const h = mountLauncherHarness({
      bridgeOverrides: {
        getRecentProjects: () =>
          Promise.resolve([
            { root: siteA, name: 'Alpha', openedAt: '2026-05-01T08:00:00Z' },
            { root: siteB, name: 'Beta', openedAt: '2026-05-01T07:00:00Z' },
          ]),
        togglePinRecentProject: () =>
          new Promise((res) => {
            resolvePin = res;
          }),
        removeRecentProject: () =>
          new Promise((res) => {
            resolveRemove = res;
          }),
      },
    });
    const flush = () => new Promise<void>((resolveFlush) => setTimeout(resolveFlush, 0));
    await flush();

    // 先触发置顶 siteA（慢响应），未返回前再触发移除 siteB（快响应）
    const pinBtnA = h.recentList.querySelector(`[data-recent-pin="${siteA}"]`)!;
    const removeBtnB = h.recentList.querySelector(`[data-recent-remove="${siteB}"]`)!;
    pinBtnA.dispatchEvent(createEvent('click', { detail: 1 }));
    removeBtnB.dispatchEvent(createEvent('click', { detail: 1 }));

    // 较新的移除响应先返回：仅剩已置顶的 siteA
    resolveRemove([{ root: siteA, name: 'Alpha', openedAt: '2026-05-01T08:00:00Z', pinned: true }]);
    await flush();
    expect(h.recentList.querySelectorAll('.np-recent-item')).toHaveLength(1);
    expect(h.recentList.querySelector(`[data-recent-item="${siteB}"]`)).toBeNull();

    // 较旧的置顶响应晚到（含尚未移除的 siteB）：必须被序号守门丢弃，不得复活 siteB
    resolvePin([
      { root: siteA, name: 'Alpha', openedAt: '2026-05-01T08:00:00Z', pinned: true },
      { root: siteB, name: 'Beta', openedAt: '2026-05-01T07:00:00Z' },
    ]);
    await flush();
    expect(h.recentList.querySelectorAll('.np-recent-item')).toHaveLength(1);
    expect(h.recentList.querySelector(`[data-recent-item="${siteB}"]`)).toBeNull();
  });
});

describe('sync-preload.mjs 跨平台构建同步与报错诊断', () => {
  it('缺失 dist 目录时自动创建，src/fonts 缺失或为空时从 ui-kit 回退复制，双缺失时抛明确错误', async () => {
    const { LAUNCHER_ASSETS, LAUNCHER_FONTS, syncDesktopAssets } = await loadSyncPreload();
    const sandbox = await mkdtemp(join(tmpdir(), 'psb-sync-preload-'));
    try {
      const appDir = join(sandbox, 'apps', 'desktop');
      const srcDir = join(appDir, 'src');
      const uiKitFonts = join(sandbox, 'packages', 'ui-kit', 'src', 'assets', 'fonts');
      mkdirSync(srcDir, { recursive: true });
      mkdirSync(uiKitFonts, { recursive: true });
      writeFileSync(join(srcDir, 'preload.cjs'), "'use strict';\n");
      for (const asset of LAUNCHER_ASSETS) {
        writeFileSync(join(srcDir, asset), `/* ${asset} */\n`);
      }
      for (const font of LAUNCHER_FONTS) {
        writeFileSync(join(uiKitFonts, font), Buffer.from(`fake-woff2-${font}`));
      }

      // dist 尚不存在且 src/fonts 为空：自动建目录并从 ui-kit 同步到 src/fonts 与 dist/fonts
      syncDesktopAssets({ appDir, repoRoot: sandbox });
      expect(existsSync(join(appDir, 'dist', 'preload.cjs'))).toBe(true);
      for (const asset of LAUNCHER_ASSETS) {
        expect(existsSync(join(appDir, 'dist', asset))).toBe(true);
      }
      for (const font of LAUNCHER_FONTS) {
        expect(readFileSync(join(appDir, 'src', 'fonts', font), 'utf8')).toBe(`fake-woff2-${font}`);
        expect(readFileSync(join(appDir, 'dist', 'fonts', font), 'utf8')).toBe(
          `fake-woff2-${font}`,
        );
      }

      // 两边都缺失字体时抛出含字体名与两条检查路径的清晰报错
      const brokenAppDir = join(sandbox, 'broken', 'apps', 'desktop');
      const brokenSrcDir = join(brokenAppDir, 'src');
      mkdirSync(brokenSrcDir, { recursive: true });
      writeFileSync(join(brokenSrcDir, 'preload.cjs'), "'use strict';\n");
      for (const asset of LAUNCHER_ASSETS) {
        writeFileSync(join(brokenSrcDir, asset), `/* ${asset} */\n`);
      }
      expect(() =>
        syncDesktopAssets({ appDir: brokenAppDir, repoRoot: join(sandbox, 'broken') }),
      ).toThrow(/Missing or empty launcher font "PlusJakartaSans-Latin-VF\.woff2"/u);

      // 若某字体路径被同名目录占位，不能误判为非空文件，必须触发明确报错
      mkdirSync(join(brokenSrcDir, 'fonts', 'PlusJakartaSans-Latin-VF.woff2'), { recursive: true });
      expect(() =>
        syncDesktopAssets({ appDir: brokenAppDir, repoRoot: join(sandbox, 'broken') }),
      ).toThrow(/Missing or empty launcher font "PlusJakartaSans-Latin-VF\.woff2"/u);
    } finally {
      await rm(sandbox, { recursive: true, force: true });
    }
  });
});
