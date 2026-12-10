// 渲染进程逻辑
const t = (key, vars) => (window.SB_I18N ? window.SB_I18N.t(key, vars) : key);

// 诊断：把未捕获异常（含堆栈）输出到主进程日志，便于定位
window.addEventListener('error', (e) => {
  console.error('[renderer-error]', e.message, 'at', e.filename + ':' + e.lineno + ':' + e.colno, e.error && e.error.stack);
});
window.addEventListener('unhandledrejection', (e) => {
  console.error('[renderer-rejection]', e.reason && (e.reason.stack || e.reason.message || e.reason));
});

// ============================================================
// 全局状态（代理池，所有分页共享同一个 session 代理）
// ============================================================
let allProxies = [];          // 全部已验证可用的代理（按延迟排序）
let currentProxies = [];      // 当前国家筛选后的视图
let selectedProxy = null;
let totalExpected = 0;        // 测试总数（来自 fetch-progress）
let progressEventsBound = false;
let proxyConnected = false;   // 当前连接状态（语言切换时重绘）
let exitIpText = null;        // 当前出口 IP 显示文本
let exitIpError = false;      // 出口 IP 获取失败
let lastProgress = null;      // 最近一次测试进度
let activeProxyKey = null;    // 会话级生效的代理 "ip:port"（跨分页共享）
let activeProxyInfo = null;   // 会话级生效代理的完整信息（记录分页线路用）

// DOM 元素
const proxyList = document.getElementById('proxyList');
const proxyStatus = document.getElementById('proxyStatus');
const proxyStatusText = document.getElementById('proxyStatusText');
const currentExitIP = document.getElementById('currentExitIP');
const connectBtn = document.getElementById('connectBtn');
const disconnectBtn = document.getElementById('disconnectBtn');
const refreshBtn = document.getElementById('refreshBtn');
const urlInput = document.getElementById('urlInput');
const goBtn = document.getElementById('goBtn');
const countryFilter = document.getElementById('countryFilter');
const filterCount = document.getElementById('filterCount');
const navigationStatus = document.getElementById('navigationStatus');
const webviewHost = document.getElementById('webviewHost');
const tabList = document.getElementById('tabList');

// ============================================================
// 分页管理：每个分页一个 <webview> + 独立导航状态
// ============================================================
let tabs = [];
let activeTabId = null;
let nextTabId = 1;

const RANK_CANDIDATES = 6;        // 连接前并行复测的候选数
const MAX_TUNNEL_RETRIES = 3;     // 隧道失败最多自动换几个代理

// 哪些加载失败值得切换代理（-3 = ERR_ABORTED，重定向/取消，不处理）
const FALLBACK_ERROR_CODES = new Set([
  -130,   // ERR_PROXY_CONNECTION_FAILED
  -7,     // ERR_TIMED_OUT
  -118,   // ERR_CONNECTION_TIMED_OUT
  -106,   // ERR_INTERNET_DISCONNECTED
  -105,   // ERR_NAME_NOT_RESOLVED
  -324,   // ERR_EMPTY_RESPONSE
  -137,   // ERR_NAME_RESOLUTION_FAILED
  -115,   // ERR_SSL_PROTOCOL_ERROR
  -101,   // ERR_CONNECTION_RESET
  -102,   // ERR_CONNECTION_REFUSED
  -109    // ERR_ADDRESS_UNREACHABLE
]);

function proxyKey(p) { return `${p.ip}:${p.port}`; }
function proxyInfoOf(p) {
  return p ? { ip: p.ip, port: p.port, country: p.country || '' } : null;
}
function activeTab() { return tabs.find(tb => tb.id === activeTabId) || null; }
function activeFrame() { const tb = activeTab(); return tb ? tb.webview : null; }

function newNavState() {
  return {
    pendingUrl: null,      // 当前导航目标（null = 无进行中导航）
    lastRequested: null,   // 用户最近请求的 URL（直连/重试还原用）
    failedKeys: new Set(), // 本次导航中隧道失败的代理
    retries: 0,            // 已自动换代理次数
    navSucceeded: false,   // 当前尝试是否已 did-navigate
    issued: false,         // 是否已实际发出 loadURL/src
    ready: false,          // webview 是否已 dom-ready
    handling: false,       // 防止并发重复切换
    watchdog: null         // 导航看门狗定时器
  };
}

// 新建分页；url 为空时停在 about:blank
function createTab(url, opts = {}) {
  const id = nextTabId++;
  const view = document.createElement('div');
  view.className = 'tab-view';
  view.dataset.tabId = String(id);

  const wv = document.createElement('webview');
  wv.setAttribute('partition', 'persist:browser');
  wv.setAttribute('src', 'about:blank');
  // 第三方登入需要弹出窗口
  wv.setAttribute('allowpopups', '');
  view.appendChild(wv);
  webviewHost.appendChild(view);

    const tab = {
      id, view, webview: wv,
      title: '', url: '',
      viaProxy: null,            // 本页载入时使用的代理（null = 直连）
      notice: null, noticeEl: null,
      loading: null, loadingEl: null,
      nav: newNavState()
    };
  tabs.push(tab);
  wireTabEvents(tab);

  if (opts.activate !== false) activateTab(id);
  else renderTabBar();

  const target = typeof url === 'string' ? url.trim() : '';
  if (target) navigateTab(tab, target);
  return tab;
}

function activateTab(id) {
  const tab = tabs.find(tb => tb.id === id);
  if (!tab) return;
  activeTabId = id;
  for (const tb of tabs) tb.view.classList.toggle('active', tb.id === id);
  renderTabBar();

  let current = '';
  try { current = tab.webview.getURL ? tab.webview.getURL() : ''; } catch (e) { /* noop */ }
  if (current && current !== 'about:blank') {
    urlInput.value = current;
    tab.url = current;
  } else {
    urlInput.value = tab.nav.lastRequested || '';
  }
  setNavStatus('');
  updateNavState();
  document.title = (tab.title ? tab.title + ' - ' : '') + 'Secure Browser';
  const titleEl = document.getElementById('pageTitle');
  if (titleEl) titleEl.textContent = tab.title || '';
  updateTabConn();
  try { tab.webview.focus(); } catch (e) { /* noop */ }
}

function closeTab(id) {
  const idx = tabs.findIndex(tb => tb.id === id);
  if (idx < 0) return;
  const tab = tabs[idx];
  const wasActive = tab.id === activeTabId;

  disarmTabWatchdog(tab);
  try { tab.view.remove(); } catch (e) { /* noop */ }
  tabs.splice(idx, 1);

  if (tabs.length === 0) {
    createTab(null, { activate: true });
    return;
  }
  if (wasActive) activateTab(tabs[Math.min(idx, tabs.length - 1)].id);
  else renderTabBar();
}

function renderTabBar() {
  tabList.innerHTML = '';
  for (const tab of tabs) {
    const el = document.createElement('div');
    el.className = 'tab' + (tab.id === activeTabId ? ' active' : '');
    const connText = tab.viaProxy
      ? `${t('viaProxy')}: ${tab.viaProxy.country ? tab.viaProxy.country + ' ' : ''}${tab.viaProxy.ip}:${tab.viaProxy.port}`
      : (tab.url && tab.url !== 'about:blank' ? t('viaDirect') : '');
    el.title = [tab.title || tab.url || '', connText].filter(Boolean).join('\n');
    el.addEventListener('click', () => activateTab(tab.id));
    el.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); closeTab(tab.id); } });

    // 连线方式圆点：绿=经代理载入，灰=直连
    if (tab.url && tab.url !== 'about:blank') {
      const dot = document.createElement('span');
      dot.className = 'tab-dot ' + (tab.viaProxy ? 'via-proxy' : 'via-direct');
      el.appendChild(dot);
    }

    const title = document.createElement('span');
    title.className = 'tab-title';
    title.textContent = tab.title || tab.url || t('tabNewTab');

    const close = document.createElement('button');
    close.className = 'tab-close';
    close.type = 'button';
    close.textContent = '✕';
    close.title = t('closeTab');
    close.addEventListener('click', (e) => { e.stopPropagation(); closeTab(tab.id); });

    el.appendChild(title);
    el.appendChild(close);
    tabList.appendChild(el);
  }
}

// 底部状态栏：显示当前分页“本页”的线路（代理 / 直连）
function updateTabConn() {
  const el = document.getElementById('tabConn');
  if (!el) return;
  const tab = activeTab();
  const info = tab && tab.viaProxy;
  if (info && info.ip) {
    el.textContent = t('tabConnProxy', { country: info.country || '', ip: info.ip, port: info.port });
    el.classList.add('proxy');
  } else if (tab && tab.url && tab.url !== 'about:blank') {
    el.textContent = t('tabConnDirect');
    el.classList.remove('proxy');
  } else {
    el.textContent = '';
    el.classList.remove('proxy');
  }
}

// ============================================================
// 单个分页的事件绑定（所有导航/降级逻辑都挂在这里）
// ============================================================
function wireTabEvents(tab) {
  const wv = tab.webview;
  const isActive = () => tab.id === activeTabId;

  // webview 就绪：补发尚未实际发出的排队导航
  wv.addEventListener('dom-ready', () => {
    tab.nav.ready = true;
    if (!tab.nav.pendingUrl || tab.nav.issued) return;
    loadPendingUrl(tab);
  });

  // 导航提交
  wv.addEventListener('did-navigate', (e) => {
    if (!e.url || e.url === 'about:blank') return;
    tab.nav.navSucceeded = true;
    disarmTabWatchdog(tab);
    hideTabLoading(tab);
    // Google 封锁页可能伴随二次跳转/验证页：/sorry/ 路径上不要收起提示层
    if (!/\/sorry\//i.test(e.url)) hideTabNotice(tab);
    tab.url = e.url;
    // 记录本页载入时所走的线路（代理节点 / 直连），用于分页区分
    tab.viaProxy = activeProxyInfo ? { ...activeProxyInfo } : null;
    if (isActive()) {
      urlInput.value = e.url;
      updateNavState();
      updateTabConn();
    }
    renderTabBar();
  });

  wv.addEventListener('did-navigate-in-page', (e) => {
    if (e.isMainFrame === false) return;
    if (e.url) {
      tab.url = e.url;
      if (isActive()) urlInput.value = e.url;
    }
    if (isActive()) updateNavState();
  });

  wv.addEventListener('page-title-updated', (e) => {
    tab.title = e.title || '';
    renderTabBar();
    if (isActive()) {
      document.title = (tab.title ? tab.title + ' - ' : '') + 'Secure Browser';
      const titleEl = document.getElementById('pageTitle');
      if (titleEl) titleEl.textContent = tab.title;
    }
  });

  // 加载完成（did-finish-load 在失败后也会触发，需看 did-navigate）
  wv.addEventListener('did-finish-load', () => {
    if (!tab.nav.navSucceeded) return;
    tab.nav.pendingUrl = null;
    tab.nav.retries = 0;
    tab.nav.navSucceeded = false;
    disarmTabWatchdog(tab);
    hideTabLoading(tab);
    if (isActive()) setNavStatus(t('loaded'), 'success');

    // 稍后检查：Google 反机器人封锁页 / 空白页（并复查一次，内容出现则自动收起）
    setTimeout(() => checkLoadedPage(tab, false), 1200);
    setTimeout(() => checkLoadedPage(tab, true), 5000);
  });

  // 加载失败
  wv.addEventListener('did-fail-load', (e) => {
    if (e.isMainFrame === false) return;
    tab.nav.navSucceeded = false;

    if (FALLBACK_ERROR_CODES.has(e.errorCode)) {
      if (isActive()) {
        console.warn('代理连接失败，自动切换到下一个最优代理并重试... code=' + e.errorCode + ' tab=' + tab.id);
        setNavStatus(t('proxyFailedSwitching'), 'warning');
        handleTunnelFailure(tab, e);
      } else {
        // 后台分页：不打扰当前分页正在使用的代理，只在切回来时给出提示
        const msg = e.errorDescription || String(e.errorCode);
        showTabNotice(tab, 'failed', msg);
      }
    } else if (e.errorCode !== -3) {
      const msg = e.errorDescription || String(e.errorCode);
      hideTabLoading(tab);
      showTabNotice(tab, 'failed', msg);
      if (isActive()) setNavStatus(t('loadFailed', { msg }), 'error');
    }
  });

  wv.addEventListener('console-message', (e) => {
    const lvl = e.level;
    const isError = lvl === 3 || lvl === 'error';
    const msg = String(e.message || '');
    if (isError && !msg.includes('Electron Security Warning')) {
      console.log('[webview:' + lvl + ']', msg);
    }
  });

  wv.addEventListener('render-process-gone', (e) => {
    console.error('render-process-gone:', JSON.stringify(e));
  });

  // 右键菜单：链接 -> 在新分页开启 / 复制链接；页面 -> 上一页/下一页/重新载入/复制
  wv.addEventListener('context-menu', (e) => {
    openContextMenu(tab, e.params).catch(err => console.warn('context-menu:', err));
  });
}

// ============================================================
// 右键菜单
// ============================================================
async function openContextMenu(tab, params) {
  if (!window.secureBrowser || !window.secureBrowser.showContextMenu) return;
  const p = params || {};
  const wv = tab.webview;
  const canGoBack = !!(wv.canGoBack && wv.canGoBack());
  const canGoForward = !!(wv.canGoForward && wv.canGoForward());

  const result = await window.secureBrowser.showContextMenu({
    linkURL: p.linkURL || '',
    selectionText: p.selectionText || '',
    canGoBack,
    canGoForward,
    labels: {
      openInNewTab: t('ctxOpenInNewTab'),
      copyLink: t('ctxCopyLink'),
      copy: t('ctxCopy'),
      back: t('back'),
      forward: t('forward'),
      reload: t('reload')
    }
  });
  if (!result || !result.action) return;

  switch (result.action) {
    case 'open-in-new-tab':
      if (p.linkURL) createTab(p.linkURL, { activate: true });
      break;
    case 'copy-link':
      if (p.linkURL) await window.secureBrowser.copyText(p.linkURL);
      break;
    case 'copy-selection':
      if (p.selectionText) await window.secureBrowser.copyText(p.selectionText);
      break;
    case 'back':
      if (canGoBack) wv.goBack();
      break;
    case 'forward':
      if (canGoForward) wv.goForward();
      break;
    case 'reload':
      if (wv.reload) wv.reload();
      break;
  }
}

// ============================================================
// 代理列表：流式增量渲染
// ============================================================

// 列表重绘节流：扫描高峰期每秒可能验证多个节点
let renderTimer = null;
function scheduleListRender() {
  if (renderTimer) return;
  renderTimer = setTimeout(() => {
    renderTimer = null;
    populateCountryFilter();
    applyFilter();
  }, 150);
}
function flushListRender() {
  if (renderTimer) {
    clearTimeout(renderTimer);
    renderTimer = null;
  }
  populateCountryFilter();
  applyFilter();
}

function bindProgressEvents() {
  if (progressEventsBound) return;
  progressEventsBound = true;

  // 主进程每完成一个测试就推送进度
  window.secureBrowser.onProxyFetchProgress((data) => {
    totalExpected = data.total || totalExpected;
    renderProgress(data);
  });

  // 每发现一个可用代理就立即插入列表（按 ip:port 去重）
  window.secureBrowser.onProxyVerified((proxy) => {
    const key = proxyKey(proxy);
    const idx = allProxies.findIndex(p => proxyKey(p) === key);
    if (idx >= 0) {
      allProxies[idx] = proxy;
    } else {
      allProxies.push(proxy);
    }
    allProxies.sort((a, b) => a.latency - b.latency);
    scheduleListRender();
  });

  // 全部测试完成，最终状态（再次去重）
  window.secureBrowser.onListReady((proxies) => {
    const seen = new Map();
    for (const p of proxies || []) {
      if (!p || p.latency === -1) continue;
      seen.set(proxyKey(p), p);
    }
    allProxies = [...seen.values()].sort((a, b) => a.latency - b.latency);
    selectedProxy = null;
    lastErrorKey = null;
    lastErrorVars = null;
    connectBtn.disabled = true;
    // 扫描期间已连接的代理仍然生效：保留连接状态与断开按钮，不误报“未连接”
    disconnectBtn.disabled = !proxyConnected;
    flushListRender();
    if (!proxyConnected) updateStatus(false);
    hideProgressOverlay();
  });
}

// 加载代理列表（订阅流式事件 + 触发主进程抓取）
async function loadProxyList() {
  try {
    allProxies = [];
    selectedProxy = null;
    totalExpected = 0;
    connectBtn.disabled = true;
    disconnectBtn.disabled = true;
    updateStatus(false);
    showLoading();

    bindProgressEvents();

    // 触发主进程抓取（主进程会立即开始流式推送事件）
    const initialPromise = window.secureBrowser.getProxyList();
    initialPromise.catch((err) => {
      console.error('代理列表抓取失败:', err);
      showError(t('listFetchError', { msg: err.message }), 'listFetchError', { msg: err.message });
      hideProgressOverlay();
    });

    // 超时保护：若 1 分钟内主进程无事件且未完成，提示用户
    setTimeout(() => {
      if (allProxies.length === 0 && filterCount.textContent === t('countAvailable', { n: 0 })) {
        const loadingEl = proxyList.querySelector('.loading');
        if (loadingEl) {
          loadingEl.innerHTML = `
            <div class="spinner"></div>
            <span>${t('loadingSoon')}</span>
            <span style="color:#888;font-size:12px;">${t('testedSoFar', { total: totalExpected, found: allProxies.length })}</span>
          `;
        }
      }
    }, 60000);

  } catch (error) {
    console.error('加载代理列表失败:', error);
    showError(t('listError'), 'listError');
  }
}

// 渲染进度条
function renderProgress(data) {
  lastProgress = data;
  const pct = data.total > 0 ? Math.round((data.completed / data.total) * 100) : 0;
  const fill = proxyList.querySelector('.progress-fill');
  if (fill) fill.style.width = pct + '%';
  // .progress-text 与 .progress-overlay 是同级（不在其内部）
  const text = proxyList.querySelector('.progress-text');
  if (text) {
    text.textContent =
      t('testedProgress', { completed: data.completed, total: data.total, working: data.working, pct: pct + '%' });
  }
}

// 隐藏进度覆盖层
function hideProgressOverlay() {
  const overlay = proxyList.querySelector('.progress-overlay');
  if (overlay) overlay.remove();
}

// 显示加载状态（含进度条）
function showLoading() {
  lastErrorKey = null;
  lastErrorVars = null;
  lastProgress = null;
  proxyList.innerHTML = `
    <div class="loading">
      <div class="spinner"></div>
      <span>${t('loadingProxies')}</span>
      <div class="progress-overlay">
        <div class="progress-fill"></div>
      </div>
      <div class="progress-text">${t('waitingTest')}</div>
    </div>
  `;
}

// 显示错误
let lastErrorKey = null;
let lastErrorVars = null;
function showError(message, i18nKey, i18nVars) {
  lastErrorKey = i18nKey || null;
  lastErrorVars = i18nVars || null;
  proxyList.innerHTML = `
    <div class="empty-state">
      <div class="icon">⚠️</div>
      <div>${message}</div>
    </div>
  `;
}

// 生成国家筛选下拉框（按可用代理数量降序，保留用户当前选择）
function populateCountryFilter() {
  const previous = countryFilter.value;
  const counts = new Map();
  for (const proxy of allProxies) {
    const code = proxy.country || '';
    counts.set(code, (counts.get(code) || 0) + 1);
  }

  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);

  countryFilter.innerHTML = '<option value="">' + t('allCountries') + '</option>' +
    sorted.map(([code, count]) => {
      const info = getCountryInfo(code);
      return `<option value="${code}">${info} (${count})</option>`;
    }).join('');

  if (previous && counts.has(previous)) {
    countryFilter.value = previous;
  }
}

// 应用当前筛选并重新渲染列表
function applyFilter() {
  const selectedCountry = countryFilter.value;
  const available = allProxies.filter(p => p.latency !== -1);

  if (!selectedCountry) {
    currentProxies = [...available];
  } else {
    currentProxies = available.filter(p => (p.country || '') === selectedCountry);
  }

  filterCount.textContent = t('countAvailable', { n: currentProxies.length });
  renderProxyList();
}

// 渲染代理列表（限制渲染数量避免 DOM 过大）
function renderProxyList() {
  if (currentProxies.length === 0) {
    const loadingEl = proxyList.querySelector('.loading');
    if (loadingEl) return; // 仍在加载阶段，保留加载界面
    showError(t('noProxy'), 'noProxy');
    return;
  }

  const displayProxies = currentProxies.slice(0, 300);

  proxyList.innerHTML = displayProxies.map((proxy, index) => {
    const latencyClass = getLatencyClass(proxy.latency);
    const latencyText = formatLatency(proxy.latency);
    const countryInfo = getCountryInfo(proxy.country);
    const protocol = (proxy.protocol || 'http').toUpperCase();
    const isConnected = !!(proxyConnected && activeProxyKey && proxyKey(proxy) === activeProxyKey);
    const classes = 'proxy-item'
      + (selectedProxy === proxy ? ' active' : '')
      + (isConnected ? ' connected' : '');

    return `
      <div class="${classes}"
           data-index="${index}"
           onclick="selectProxy(${index})">
        <div class="proxy-top">
          <span class="proxy-address">${proxy.ip}:${proxy.port}</span>
          <span class="proxy-latency ${latencyClass}">${latencyText}</span>
        </div>
        <div class="proxy-bottom">
          <span class="proxy-meta">${countryInfo} · ${protocol}</span>
          ${isConnected ? `<span class="proxy-connected-badge">● ${t('connectedBadge')}</span>` : ''}
          <button type="button" class="retest-btn"
                  title="${t('retestTitle')}"
                  onclick="event.stopPropagation(); retestProxy(${index})">${t('retest')}</button>
        </div>
      </div>
    `;
  }).join('');
}

// 选择代理
function selectProxy(index) {
  selectedProxy = currentProxies[index];
  renderProxyList();
  connectBtn.disabled = false;
  disconnectBtn.disabled = !proxyConnected;
}

// 获取延迟 CSS 类
function getLatencyClass(latency) {
  if (latency === null || latency === -1) return '';
  if (latency < 100) return 'latency-good';
  if (latency < 300) return 'latency-medium';
  return 'latency-poor';
}

// 格式化延迟显示
function formatLatency(latency) {
  if (latency === null) return t('latencyUntested');
  if (latency === -1) return t('latencyFailed');
  return `${latency}ms`;
}

// 更新前进/后退按钮状态（针对当前分页）
function updateNavState() {
  const wv = activeFrame();
  const backBtn = document.getElementById('backBtn');
  const forwardBtn = document.getElementById('forwardBtn');
  let canBack = false;
  let canForward = false;
  try {
    canBack = !!(wv && wv.canGoBack && wv.canGoBack());
    canForward = !!(wv && wv.canGoForward && wv.canGoForward());
  } catch (e) { /* webview 尚未就绪 */ }
  if (backBtn) backBtn.disabled = !canBack;
  if (forwardBtn) forwardBtn.disabled = !canForward;
}

// ============================================================
// 代理连接
// ============================================================

// 连接前重排：并行复测候选，选出“此刻最快”的节点
async function pickFastest(candidates) {
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length === 1 || !window.secureBrowser.rankProxies) return candidates[0];
  try {
    const ranked = await window.secureBrowser.rankProxies(
      candidates.map(p => ({ ip: p.ip, port: p.port, protocol: p.protocol, country: p.country, latency: p.latency }))
    );
    const fresh = (ranked || []).find(r => r && r.latency >= 0);
    if (fresh) {
      // 用实测值刷新列表显示的延迟，并返回列表中的同一对象
      const key = proxyKey(fresh);
      const listed = allProxies.find(p => proxyKey(p) === key);
      if (listed) {
        listed.latency = fresh.latency;
        allProxies.sort((a, b) => {
          const la = (a.latency == null || a.latency < 0) ? Infinity : a.latency;
          const lb = (b.latency == null || b.latency < 0) ? Infinity : b.latency;
          return la - lb;
        });
        applyFilter();
        return listed;
      }
      return { ...fresh };
    }
  } catch (e) {
    console.warn('连接前重排失败，回退到列表顺序:', e);
  }
  return candidates[0];
}

// 国家级连接：选择该国家延迟最低的代理连接（无国家则选全局最优）
async function connectToCountry(countryCode) {
  const code = countryCode || '';
  let pool = [...allProxies];
  if (code) pool = pool.filter(p => (p.country || '') === code);

  if (pool.length === 0) {
    alert(code ? t('countryNoProxy') : t('noProxyAvailable'));
    return;
  }

  pool.sort((a, b) => {
    const la = (a.latency == null || a.latency < 0) ? Infinity : a.latency;
    const lb = (b.latency == null || b.latency < 0) ? Infinity : b.latency;
    return la - lb;
  });

  const connectCountryBtn = document.getElementById('connectCountryBtn');
  if (connectCountryBtn) connectCountryBtn.disabled = true;
  setNavStatus(t('pickingFastest'), 'loading');

  try {
    const best = (await pickFastest(pool.slice(0, RANK_CANDIDATES))) || pool[0];

    selectedProxy = best;
    renderProxyList();
    await window.secureBrowser.setProxy(best);
    activeProxyKey = proxyKey(best);
    activeProxyInfo = proxyInfoOf(best);
    updateStatus(true);
    setNavStatus('');
    testExitIP();
  } catch (error) {
    console.error('国家级连接失败:', error);
    setNavStatus('');
    alert(t('connectFailedGeneric', { msg: error.message }));
  } finally {
    if (connectCountryBtn) connectCountryBtn.disabled = false;
  }
}

// 获取国家信息（使用 preload 暴露的共享映射）
function getCountryInfo(country) {
  if (window.secureBrowser && window.secureBrowser.countryName) {
    return window.secureBrowser.countryName(country);
  }
  return country || t('unknown');
}

// 设置出口 IP 显示
function setExitIp(text) {
  exitIpText = text || null;
  exitIpError = false;
  if (currentExitIP) currentExitIP.textContent = text || t('unknown');
}

// 更新状态显示
function updateStatus(connected) {
  proxyConnected = !!connected;
  // 按钮状态联动：已连接 -> 可断开；未连接 -> 需要选中节点才能连接
  if (disconnectBtn) disconnectBtn.disabled = !proxyConnected;
  if (connectBtn) connectBtn.disabled = proxyConnected ? true : !selectedProxy;
  // 让“当前已连线”卡片高亮即时更新
  if (currentProxies.length > 0) renderProxyList();
  if (connected) {
    proxyStatus.classList.remove('disconnected');
    proxyStatusText.textContent = t('statusConnected');
    if (exitIpError) {
      if (currentExitIP) currentExitIP.textContent = t('exitIpFailed');
    } else if (!exitIpText) {
      setExitIp(selectedProxy ? `${selectedProxy.ip}:${selectedProxy.port}` : t('unknown'));
    }
  } else {
    proxyStatus.classList.add('disconnected');
    proxyStatusText.textContent = t('statusDisconnected');
    exitIpText = null;
    exitIpError = false;
    if (currentExitIP) currentExitIP.textContent = t('unknown');
  }
}

// 重新实测单个代理的当前连接效率
async function retestProxy(index) {
  const proxy = currentProxies[index];
  if (!proxy) return;
  try {
    const result = await window.secureBrowser.testProxyLatency(`http://${proxy.ip}:${proxy.port}`);
    proxy.latency = (result && result.latency >= 0) ? result.latency : -1;
  } catch (error) {
    proxy.latency = -1;
  }
  allProxies.sort((a, b) => {
    const la = (a.latency == null || a.latency < 0) ? Infinity : a.latency;
    const lb = (b.latency == null || b.latency < 0) ? Infinity : b.latency;
    return la - lb;
  });
  applyFilter();
}

// 全部重新实测（并发池）
async function testAllLatencies() {
  const retestAllBtn = document.getElementById('retestAllBtn');
  if (retestAllBtn) retestAllBtn.disabled = true;
  const snapshot = [...currentProxies];
  const CONCURRENCY = 15;
  let nextIndex = 0;

  const worker = async () => {
    while (true) {
      const i = nextIndex++;
      if (i >= snapshot.length) return;
      const proxy = snapshot[i];
      try {
        const proxyUrl = `http://${proxy.ip}:${proxy.port}`;
        const result = await window.secureBrowser.testProxyLatency(proxyUrl);
        proxy.latency = (result && result.latency >= 0) ? result.latency : -1;
      } catch (error) {
        proxy.latency = -1;
      }
    }
  };

  const workers = [];
  for (let i = 0; i < Math.min(CONCURRENCY, snapshot.length); i++) {
    workers.push(worker());
  }
  await Promise.all(workers);

  allProxies.sort((a, b) => {
    const la = (a.latency == null || a.latency < 0) ? Infinity : a.latency;
    const lb = (b.latency == null || b.latency < 0) ? Infinity : b.latency;
    return la - lb;
  });
  applyFilter();
  if (retestAllBtn) retestAllBtn.disabled = false;
}

// 连接代理
async function connectToProxy() {
  if (!selectedProxy) {
    alert(t('selectProxyFirst'));
    return;
  }

  try {
    connectBtn.disabled = true;
    connectBtn.textContent = t('connecting');

    await window.secureBrowser.setProxy(selectedProxy);
    activeProxyKey = proxyKey(selectedProxy);
    activeProxyInfo = proxyInfoOf(selectedProxy);
    updateStatus(true);

    // 出口 IP 检测不阻塞连接流程
    testExitIP();

  } catch (error) {
    console.error('连接代理失败:', error);
    alert(t('connectFailed', { msg: error.message }));
  } finally {
    connectBtn.disabled = proxyConnected || !selectedProxy;
    connectBtn.textContent = t('connect');
  }
}

// 断开代理
async function disconnectFromProxy() {
  try {
    disconnectBtn.disabled = true;
    await window.secureBrowser.disconnectProxy();
    activeProxyKey = null;
    activeProxyInfo = null;
    updateStatus(false);
  } catch (error) {
    console.error('断开代理失败:', error);
    alert(t('disconnectFailed', { msg: error.message }));
  } finally {
    disconnectBtn.disabled = !proxyConnected;
  }
}

// 测试出口 IP
async function testExitIP() {
  try {
    const response = await fetch('https://api.ipify.org?format=json');
    const data = await response.json();
    setExitIp(data.ip);
  } catch (error) {
    console.error('获取出口 IP 失败:', error);
    exitIpError = true;
    exitIpText = null;
    if (currentExitIP) currentExitIP.textContent = t('exitIpFailed');
  }
}

// ============================================================
// 分页内的提示层：站点封锁代理 / 加载失败 / 空白页
// ============================================================
const NOTICE_BUTTONS = {
  blocked: ['retry-proxy', 'direct', 'bing', 'dismiss'],
  failed: ['retry-proxy', 'direct', 'dismiss'],
  blank: ['retry-proxy', 'direct', 'dismiss']
};

function ensureTabNotice(tab) {
  if (tab.noticeEl) return tab.noticeEl;
  const el = document.createElement('div');
  el.className = 'page-notice';
  el.innerHTML = `
    <div class="page-notice-card">
      <div class="page-notice-title"></div>
      <div class="page-notice-body"></div>
      <div class="page-notice-actions"></div>
    </div>`;
  el.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');
    if (action === 'dismiss') hideTabNotice(tab);
    else if (action === 'direct') openCurrentPageDirect(tab);
    else if (action === 'bing') openBingForCurrentQuery(tab);
    else if (action === 'retry-proxy') retryCurrentPageWithNextProxy(tab);
  });
  tab.view.appendChild(el);
  tab.noticeEl = el;
  return el;
}

// 把内部错误消息归一化成用户能看懂的错误码
function friendlyLoadError(msg) {
  const raw = String(msg || '');
  const m = raw.match(/(ERR_[A-Z_]+)/);
  if (m) return m[1];
  if (/GUEST_VIEW_MANAGER_CALL|remote method/i.test(raw)) return 'ERR_FAILED';
  return raw;
}

function showTabNotice(tab, kind, detail) {
  const el = ensureTabNotice(tab);
  const reason = kind === 'blocked' ? '' : friendlyLoadError(detail || '');
  tab.notice = { kind, detail: reason || detail || '' };
  hideTabLoading(tab);
  disarmTabWatchdog(tab);
  el.querySelector('.page-notice-title').textContent =
    t(kind === 'blocked' ? 'noticeBlockedTitle' : 'noticeFailedTitle');
  el.querySelector('.page-notice-body').textContent =
    kind === 'blocked' ? t('noticeBlockedBody') : t('noticeFailedBody', { msg: reason });

  const labels = {
    'retry-proxy': t('noticeRetryProxy'),
    'direct': t('noticeDirect'),
    'bing': t('noticeUseBing'),
    'dismiss': t('noticeDismiss')
  };
  const actions = el.querySelector('.page-notice-actions');
  actions.innerHTML = '';
  for (const a of (NOTICE_BUTTONS[kind] || NOTICE_BUTTONS.failed)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn' + (a === 'retry-proxy' ? ' btn-primary' : '');
    b.setAttribute('data-action', a);
    b.textContent = labels[a];
    actions.appendChild(b);
  }
  el.classList.add('visible');
  if (kind !== 'blocked' && tab.id === activeTabId) {
    setNavStatus(t('loadFailed', { msg: reason }), 'error');
  }
}

function hideTabNotice(tab) {
  if (tab.noticeEl) tab.noticeEl.classList.remove('visible');
  tab.notice = null;
}

// 分页内的加载提示（导航中 / 自动切换节点）
function ensureTabLoading(tab) {
  if (tab.loadingEl) return tab.loadingEl;
  const el = document.createElement('div');
  el.className = 'page-loading';
  el.innerHTML = '<div class="spinner"></div><div class="page-loading-text"></div>';
  tab.view.appendChild(el);
  tab.loadingEl = el;
  return el;
}

function showTabLoading(tab, key) {
  const el = ensureTabLoading(tab);
  tab.loading = { key: key || 'connectingPage' };
  el.querySelector('.page-loading-text').textContent = t(tab.loading.key);
  el.classList.add('visible');
}

function hideTabLoading(tab) {
  tab.loading = null;
  if (tab.loadingEl) tab.loadingEl.classList.remove('visible');
}

// 导航看门狗：死节点可能让页面长时间无响应且不回报失败
function armTabWatchdog(tab, ms = 30000) {
  disarmTabWatchdog(tab);
  tab.nav.watchdog = setTimeout(() => {
    tab.nav.watchdog = null;
    if (!tab.nav.pendingUrl) return;
    tab.nav.pendingUrl = null;
    hideTabLoading(tab);
    const detail = t('noticeTimeoutBody');
    showTabNotice(tab, 'failed', detail);
    if (tab.id === activeTabId) setNavStatus(t('loadTimeout'), 'error');
  }, ms);
}

function disarmTabWatchdog(tab) {
  if (tab.nav.watchdog) {
    clearTimeout(tab.nav.watchdog);
    tab.nav.watchdog = null;
  }
}

// 当前应该打开的“真实”目标：Google 封锁页带 continue=<原始 URL>
function currentTargetUrl(tab) {
  let url = '';
  try { url = tab.webview.getURL ? tab.webview.getURL() : ''; } catch (e) { /* noop */ }
  try {
    const u = new URL(url);
    if (/\/sorry\//.test(u.pathname)) {
      const cont = u.searchParams.get('continue');
      if (cont) return cont;
    }
  } catch (e) { /* noop */ }
  return url || tab.nav.lastRequested || '';
}

// 直连打开当前页（清除代理设置；所选节点保留，可再点「连接」恢复）
async function openCurrentPageDirect(tab) {
  const target = currentTargetUrl(tab);
  hideTabNotice(tab);
  try {
    await window.secureBrowser.disconnectProxy();
    activeProxyKey = null;
    activeProxyInfo = null;
    updateStatus(false);
    if (tab.id === activeTabId) setNavStatus(t('directOpening'), 'warning');
  } catch (e) {
    // 即使清除失败也继续尝试导航
  }
  if (target) navigateTab(tab, target);
  else if (tab.webview.reload) tab.webview.reload();
}

// 用下一个最快节点重试当前页
async function retryCurrentPageWithNextProxy(tab) {
  const target = currentTargetUrl(tab);
  if (!target) return;
  hideTabNotice(tab);
  if (tab.id === activeTabId) setNavStatus(t('proxyFailedSwitching'), 'warning');
  showTabLoading(tab, 'switchingNode');
  try {
    if (activeProxyKey) tab.nav.failedKeys.add(activeProxyKey);
    const candidates = allProxies
      .filter(p => !tab.nav.failedKeys.has(proxyKey(p)))
      .slice(0, RANK_CANDIDATES);
    const next = candidates.length ? ((await pickFastest(candidates)) || candidates[0]) : null;
    if (next) {
      await window.secureBrowser.setProxy(next);
      activeProxyKey = proxyKey(next);
      activeProxyInfo = proxyInfoOf(next);
      selectedProxy = next;
      renderProxyList();
      updateStatus(true);
    }
    navigateTab(tab, target);
    if (!next) setNavStatus(t('noMoreProxies'), 'error');
  } catch (e) {
    setNavStatus(t('switchFailed', { msg: e.message || e }), 'error');
    showTabNotice(tab, 'failed', e.message || String(e));
  }
}

// 改用 Bing 搜索同一个关键词
function openBingForCurrentQuery(tab) {
  let q = '';
  try {
    const u = new URL(currentTargetUrl(tab));
    q = u.searchParams.get('q') || '';
  } catch (e) { /* noop */ }
  navigateTab(tab, 'https://www.bing.com/search?q=' + encodeURIComponent(q));
}

// 载入完成后检查：Google 封锁页 / 空白页
async function checkLoadedPage(tab, isRecheck) {
  if (!tabs.includes(tab) || !tab.webview.executeJavaScript) return;
  let info;
  try {
    info = await tab.webview.executeJavaScript(`(() => ({
      href: location.href,
      title: document.title || '',
      textLen: document.body ? document.body.innerText.trim().length : -1,
      htmlLen: document.documentElement ? document.documentElement.outerHTML.length : 0
    }))()`);
  } catch (e) {
    return;
  }
  if (!info || !info.href) return;
  const href = String(info.href);

  if (isRecheck) {
    // 空白提示：稍后内容出现则自动收起（避免 SPA 慢渲染误报）
    if (tab.notice && tab.notice.kind === 'blank' && info.textLen >= 20) hideTabNotice(tab);
    return;
  }

  const isGoogleBlock = /^https?:\/\/([a-z0-9-]+\.)*google\.[a-z.]+\/sorry\//i.test(href);
  const isBlank = !/^about:/.test(href) && info.htmlLen > 0 && info.textLen >= 0 && info.textLen < 3 &&
    !/\.(pdf|png|jpe?g|gif|svg|webp|mp4|mp3|zip)(\?|#|$)/i.test(href);

  if (isGoogleBlock) {
    showTabNotice(tab, 'blocked');
  } else if (isBlank) {
    showTabNotice(tab, 'blank', t('noticeBlankHint'));
  }
}

// ============================================================
// 导航（按分页）
// ============================================================
function navigateTab(tab, url) {
  let finalUrl = String(url || '').trim();
  if (!finalUrl) return;
  if (!/^https?:\/\//i.test(finalUrl) && !/^about:/i.test(finalUrl)) {
    finalUrl = 'https://' + finalUrl;
  }

  tab.nav.lastRequested = finalUrl;
  tab.nav.pendingUrl = finalUrl;
  tab.nav.failedKeys = new Set();
  tab.nav.retries = 0;
  tab.nav.navSucceeded = false;
  tab.nav.issued = false;
  hideTabNotice(tab);
  armTabWatchdog(tab);

  if (tab.id === activeTabId) {
    urlInput.value = finalUrl;
    setNavStatus(t('loadingUrl', { url: finalUrl }), 'loading');
  }

  // 新建分頁的 webview 尚未 dom-ready 时会与初始 about:blank 导航竞争：
  // 先排队，等 dom-ready 后由事件补发导航
  if (!tab.nav.ready) {
    showTabLoading(tab, 'connectingPage');
    return;
  }
  loadPendingUrl(tab);
}

// 执行当前待导航 URL
function loadPendingUrl(tab) {
  const pending = tab.nav.pendingUrl;
  if (!pending) return;
  tab.nav.navSucceeded = false;
  showTabLoading(tab, 'connectingPage');

  const wv = tab.webview;
  const issueViaSrc = () => {
    try {
      wv.src = pending;
      tab.nav.issued = true;
      if (tab.id === activeTabId) setNavStatus(t('connectingPage'), 'loading');
    } catch (err) {
      showTabNotice(tab, 'failed', err && err.message ? err.message : String(err));
    }
  };

  if (!wv.loadURL) {
    issueViaSrc();
    return;
  }

  if (tab.id === activeTabId) setNavStatus(t('connectingPage'), 'loading');
  try {
    const p = wv.loadURL(pending);
    tab.nav.issued = true;
    if (p && typeof p.catch === 'function') {
      p.catch((err) => {
        const msg = err && err.message ? err.message : String(err || '');
        if (!tab.nav.handling) {
          showTabNotice(tab, 'failed', msg);
        }
      });
    }
  } catch (err) {
    if (err && /dom-ready/.test(err.message)) {
      // webview 实际上还没 ready：改用 src 立即导航
      issueViaSrc();
      return;
    }
    showTabNotice(tab, 'failed', err.message || String(err));
    issueViaSrc();
  }
}

// 从已确认列表移除已知失败节点
function pruneFailedProxies(nav) {
  if (!nav.failedKeys.size) return;
  allProxies = allProxies.filter(p => !nav.failedKeys.has(proxyKey(p)));
  if (selectedProxy && nav.failedKeys.has(proxyKey(selectedProxy))) selectedProxy = null;
  populateCountryFilter();
}

// 隧道连接失败时自动切换到下一个最优代理并重试
async function handleTunnelFailure(tab, event) {
  const nav = tab.nav;
  if (nav.handling) return;
  if (!nav.pendingUrl) {
    const evUrl = event && (event.validatedURL || event.url);
    nav.pendingUrl = evUrl || (tab.webview.getURL ? tab.webview.getURL() : null) || null;
  }
  if (!nav.pendingUrl) return;
  nav.handling = true;
  showTabLoading(tab, 'switchingNode');

  try {
    let failedKey = activeProxyKey;
    if (!failedKey) {
      try {
        const cur = await window.secureBrowser.getCurrentProxy();
        if (cur && cur.ip && cur.port) failedKey = proxyKey(cur);
      } catch (e) { /* 忽略 */ }
    }

    // 未连接代理时不自动切换（避免直连时的 DNS/超时失败被误判为代理失败）
    if (!failedKey) {
      const msg = t('directFailed');
      console.warn(msg);
      nav.pendingUrl = null;
      hideTabLoading(tab);
      showTabNotice(tab, 'failed', msg);
      if (tab.id === activeTabId) setNavStatus(msg, 'error');
      return;
    }

    nav.failedKeys.add(failedKey);
    pruneFailedProxies(nav);

    nav.retries++;
    if (nav.retries > MAX_TUNNEL_RETRIES) {
      const msg = t('triedMax', { n: MAX_TUNNEL_RETRIES });
      console.warn(msg);
      nav.pendingUrl = null;
      hideTabLoading(tab);
      showTabNotice(tab, 'failed', msg);
      if (tab.id === activeTabId) setNavStatus(msg, 'error');
      return;
    }

    // 取候选中“此刻最快”的未失败代理（连接前并行复测）
    const candidates = allProxies
      .filter(p => !nav.failedKeys.has(proxyKey(p)))
      .slice(0, RANK_CANDIDATES);
    if (candidates.length === 0) {
      const msg = t('noMoreProxies');
      console.warn(msg);
      nav.pendingUrl = null;
      hideTabLoading(tab);
      showTabNotice(tab, 'failed', msg);
      if (tab.id === activeTabId) setNavStatus(msg, 'error');
      applyFilter();
      return;
    }

    const next = (await pickFastest(candidates)) || candidates[0];

    console.warn('代理连接失败，自动切换到下一个代理: ' + proxyKey(next));
    await window.secureBrowser.setProxy(next);
    activeProxyKey = proxyKey(next);
    activeProxyInfo = proxyInfoOf(next);
    selectedProxy = next;
    applyFilter();
    renderProxyList();
    updateStatus(true);
    loadPendingUrl(tab);
  } catch (error) {
    console.error('自动切换代理失败:', error);
    nav.pendingUrl = null;
    hideTabLoading(tab);
    setNavStatus(t('switchFailed', { msg: error.message || error }), 'error');
    showTabNotice(tab, 'failed', error.message || String(error));
  } finally {
    nav.handling = false;
  }
}

// 设置导航状态文字（工具栏）
function setNavStatus(message, type = '') {
  if (!navigationStatus) return;
  navigationStatus.textContent = message || '';
  navigationStatus.dataset.type = type || '';
}

// ============================================================
// 事件绑定
// ============================================================
function setupEventListeners() {
  connectBtn.addEventListener('click', connectToProxy);
  disconnectBtn.addEventListener('click', disconnectFromProxy);
  refreshBtn.addEventListener('click', loadProxyList);
  const retestAllBtn = document.getElementById('retestAllBtn');
  if (retestAllBtn) retestAllBtn.addEventListener('click', testAllLatencies);
  goBtn.addEventListener('click', () => {
    const tab = activeTab();
    if (tab) navigateTab(tab, urlInput.value);
  });
  countryFilter.addEventListener('change', applyFilter);

  urlInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      const tab = activeTab();
      if (tab) navigateTab(tab, urlInput.value);
    }
  });

  // 主进程拦截到普通 target=_blank 链接时，在分页栏开启
  if (window.secureBrowser.onOpenTabRequest) {
    window.secureBrowser.onOpenTabRequest((url) => {
      if (url) createTab(url, { activate: true });
    });
  }

  // 新建分页
  const newTabBtn = document.getElementById('newTabBtn');
  if (newTabBtn) {
    newTabBtn.addEventListener('click', () => {
      createTab(null, { activate: true });
      urlInput.focus();
    });
  }

  // ---- Chromium 风格工具栏（作用于当前分页）----
  const backBtn = document.getElementById('backBtn');
  const forwardBtn = document.getElementById('forwardBtn');
  const reloadBtn = document.getElementById('reloadBtn');
  const stopBtn = document.getElementById('stopBtn');
  const homeBtn = document.getElementById('homeBtn');

  if (backBtn) backBtn.addEventListener('click', () => { const w = activeFrame(); if (w && w.canGoBack && w.canGoBack()) w.goBack(); });
  if (forwardBtn) forwardBtn.addEventListener('click', () => { const w = activeFrame(); if (w && w.canGoForward && w.canGoForward()) w.goForward(); });
  if (reloadBtn) reloadBtn.addEventListener('click', () => { const w = activeFrame(); if (w && w.reload) w.reload(); });
  if (stopBtn) stopBtn.addEventListener('click', () => { const w = activeFrame(); if (w && w.stop) w.stop(); });
  if (homeBtn) homeBtn.addEventListener('click', () => { const tab = activeTab(); if (tab) navigateTab(tab, 'https://www.google.com'); });

  // 按当前选中国家连接延迟最低的代理（国家级连接）
  const connectCountryBtn = document.getElementById('connectCountryBtn');
  if (connectCountryBtn) connectCountryBtn.addEventListener('click', () => connectToCountry(countryFilter.value));

  // 侧栏折叠
  const sidebarToggle = document.getElementById('sidebarToggle');
  if (sidebarToggle) sidebarToggle.addEventListener('click', () => {
    const sidebar = document.getElementById('sidebar');
    if (sidebar) sidebar.classList.toggle('collapsed');
  });

  // —— 无边框窗口控制（_ □ ✕）——
  const winMinBtn = document.getElementById('winMinBtn');
  const winMaxBtn = document.getElementById('winMaxBtn');
  const winCloseBtn = document.getElementById('winCloseBtn');
  const setMaxIcon = (maximized) => {
    if (!winMaxBtn) return;
    const maxSvg = winMaxBtn.querySelector('.icon-max');
    const restoreSvg = winMaxBtn.querySelector('.icon-restore');
    if (maxSvg) maxSvg.style.display = maximized ? 'none' : 'block';
    if (restoreSvg) restoreSvg.style.display = maximized ? 'block' : 'none';
    winMaxBtn.setAttribute('data-i18n-title', maximized ? 'winRestore' : 'winMaximize');
    winMaxBtn.title = t(maximized ? 'winRestore' : 'winMaximize');
    winMaxBtn.setAttribute('aria-label', winMaxBtn.title);
  };
  if (winMinBtn) winMinBtn.addEventListener('click', () => {
    if (window.secureBrowser.windowMinimize) window.secureBrowser.windowMinimize();
  });
  if (winMaxBtn) winMaxBtn.addEventListener('click', async () => {
    if (!window.secureBrowser.windowMaximizeToggle) return;
    const maximized = await window.secureBrowser.windowMaximizeToggle();
    setMaxIcon(!!maximized);
  });
  if (winCloseBtn) winCloseBtn.addEventListener('click', () => {
    if (window.secureBrowser.windowClose) window.secureBrowser.windowClose();
  });
  if (window.secureBrowser.onWindowMaxChanged) {
    window.secureBrowser.onWindowMaxChanged((maximized) => setMaxIcon(!!maximized));
  }
  // 双击 header 空白处最大化/还原
  const appHeader = document.querySelector('.app-header');
  if (appHeader) appHeader.addEventListener('dblclick', (e) => {
    if (e.target.closest('button, select, input, .status-pill, .exit-pill')) return;
    if (window.secureBrowser.windowMaximizeToggle) {
      window.secureBrowser.windowMaximizeToggle().then((m) => setMaxIcon(!!m));
    }
  });

  // 语言切换（English 默认 / 繁體中文）
  const langSelect = document.getElementById('langSelect');
  if (langSelect) {
    langSelect.value = window.SB_I18N ? window.SB_I18N.getLanguage() : 'en';
    langSelect.addEventListener('change', () => {
      if (window.SB_I18N) window.SB_I18N.setLanguage(langSelect.value);
    });
  }
  document.addEventListener('language-changed', () => {
    updateStatus(proxyConnected);
    populateCountryFilter();
    applyFilter();
    renderTabBar();
    updateTabConn();

    const loadingEl = proxyList.querySelector('.loading');
    if (loadingEl) {
      const savedProgress = lastProgress;
      showLoading();
      if (savedProgress) renderProgress(savedProgress);
    } else if (lastErrorKey) {
      showError(t(lastErrorKey, lastErrorVars), lastErrorKey, lastErrorVars);
    }
    if (navigationStatus && navigationStatus.textContent) {
      const type = navigationStatus.getAttribute('data-type');
      if (type === 'loading') setNavStatus(t('connectingPage'), 'loading');
      else if (type === 'success') setNavStatus(t('loaded'), 'success');
    }
    // 各分页的提示层/加载层按新语言重绘
    for (const tab of tabs) {
      if (tab.notice && tab.noticeEl && tab.noticeEl.classList.contains('visible')) {
        showTabNotice(tab, tab.notice.kind, tab.notice.detail);
      }
      if (tab.loading && tab.loadingEl && tab.loadingEl.classList.contains('visible')) {
        tab.loadingEl.querySelector('.page-loading-text').textContent = t(tab.loading.key);
      }
    }
  });

  // 键盘快捷键（Chrome 风格）
  document.addEventListener('keydown', (e) => {
    const key = (e.key || '').toLowerCase();
    if (e.ctrlKey && key === 't') {
      e.preventDefault();
      createTab(null, { activate: true });
      urlInput.focus();
    } else if (e.ctrlKey && key === 'w') {
      e.preventDefault();
      const tab = activeTab();
      if (tab) closeTab(tab.id);
    } else if (e.ctrlKey && key === 'tab') {
      e.preventDefault();
      if (tabs.length > 1) {
        const idx = tabs.findIndex(tb => tb.id === activeTabId);
        const next = tabs[(idx + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length];
        if (next) activateTab(next.id);
      }
    } else if (e.ctrlKey && key === 'l') {
      e.preventDefault(); urlInput.focus(); urlInput.select();
    } else if ((e.ctrlKey && key === 'r') || key === 'f5') {
      e.preventDefault();
      const w = activeFrame();
      if (w && w.reload) w.reload();
    } else if (e.altKey && key === 'arrowleft') {
      e.preventDefault();
      const w = activeFrame();
      if (w && w.canGoBack && w.canGoBack()) w.goBack();
    } else if (e.altKey && key === 'arrowright') {
      e.preventDefault();
      const w = activeFrame();
      if (w && w.canGoForward && w.canGoForward()) w.goForward();
    }
  });
}

// 暴露到全局作用域供内联事件使用
window.selectProxy = selectProxy;
window.connectToProxy = connectToProxy;
window.disconnectFromProxy = disconnectFromProxy;
window.navigateToUrl = () => {
  const tab = activeTab();
  if (tab) navigateTab(tab, urlInput.value);
};
window.connectToCountry = connectToCountry;
window.retestProxy = retestProxy;
window.createTab = createTab;
window.closeTab = closeTab;

// 应用启动
function init() {
  setupEventListeners();
  if (filterCount) filterCount.textContent = t('countAvailable', { n: 0 });
  createTab(null, { activate: true });
  loadProxyList();
}

init();
