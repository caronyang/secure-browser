// Minimal i18n: English (default) / 繁體中文
(function (global) {
  const STRINGS = {
    en: {
      brandName: 'Secure Browser',
      chromium: 'Chromium',
      statusConnected: 'Proxy connected',
      statusDisconnected: 'Proxy not connected',
      exitIp: 'Exit IP',
      unknown: 'Unknown',
      proxyNodes: 'Proxy nodes',
      countAvailable: '{n} available',
      allCountries: '🌍 All countries',
      connectBestNode: 'Connect best node for this country',
      connect: 'Connect',
      disconnect: 'Disconnect',
      refreshList: 'Refresh list',
      retestAll: 'Retest all',
      loadingProxies: 'Fetching and testing proxy servers…',
      waitingTest: 'Waiting for main process to start tests…',
      testedProgress: 'Tested {completed}/{total} · confirmed {working} ({pct})',
      loadingSoon: 'Testing proxy connectivity; free proxies have a low pass rate, please wait…',
      testedSoFar: 'Tested ~{total}, found {found}',
      listFetchError: 'Could not load proxy list: {msg}',
      listError: 'Could not load proxy list',
      noProxy: 'No usable proxy servers found',
      navPlaceholder: 'Enter a URL… (Ctrl+L)',
      go: 'Go',
      back: 'Back (Alt+←)',
      forward: 'Forward (Alt+→)',
      reload: 'Reload (Ctrl+R / F5)',
      stop: 'Stop',
      home: 'Home',
      retest: '⏱ Retest',
      retestTitle: 'Retest this proxy',
      connecting: 'Connecting…',
      pickingFastest: 'Picking the fastest node…',
      selectProxyFirst: 'Please select a proxy server first',
      connectFailed: 'Failed to connect: {msg}',
      disconnectFailed: 'Failed to disconnect: {msg}',
      exitIpFailed: 'Failed to get exit IP',
      loadingUrl: 'Loading {url} …',
      connectingPage: 'Connecting to page…',
      loadFailed: 'Load failed: {msg}',
      proxyFailedSwitching: 'Current proxy failed, switching to the next available proxy…',
      switchingNode: 'Switching to another node…',
      triedMax: 'Tried {n} proxies, still failing',
      noMoreProxies: 'No more proxies to try; failed nodes removed from the list',
      switchFailed: 'Auto-switch failed: {msg}',
      directFailed: 'Page failed to load (no proxy connected)',
      countryNoProxy: 'No usable proxy in this country',
      noProxyAvailable: 'No usable proxy available',
      connectFailedGeneric: 'Connection failed: {msg}',
      loaded: 'Loaded',
      noticeBlockedTitle: 'This site blocked the proxy',
      noticeBlockedBody: 'Google and Cloudflare often block free datacenter proxy IPs (CAPTCHA/blank page), so switching nodes usually will not help. Open this page directly, search with Bing instead, or use a real VPN.',
      noticeFailedTitle: 'Page failed to load',
      noticeFailedBody: 'Reason: {msg}. The proxy may be unstable, or this site blocked it.',
      noticeBlankHint: 'The page returned empty content (the site may have blocked the proxy).',
      noticeRetryProxy: 'Switch node & retry',
      noticeDirect: 'Open without proxy',
      noticeUseBing: 'Use Bing',
      noticeDismiss: 'Dismiss',
      directOpening: 'Opening without proxy…',
      loadTimeout: 'Page did not respond in 30 seconds',
      noticeTimeoutBody: 'The page did not respond for 30 seconds; the node may be dead.',
      newTab: 'New tab',
      closeTab: 'Close tab',
      tabNewTab: 'New tab',
      ctxOpenInNewTab: 'Open link in new tab',
      ctxCopyLink: 'Copy link address',
      ctxCopy: 'Copy',
      viaProxy: 'Via proxy',
      viaDirect: 'Direct connection',
      connectedBadge: 'Connected',
      tabConnProxy: 'This page loaded via proxy: {country} {ip}:{port}',
      tabConnDirect: 'This page loaded directly (no proxy)',
      language: 'Language',
      latencyUntested: 'Untested',
      latencyFailed: 'Failed',
      docTitle: 'Secure Browser - Secure Proxy Browser',
      toggleSidebar: 'Toggle proxy panel',
      winMinimize: 'Minimize',
      winMaximize: 'Maximize',
      winRestore: 'Restore',
      winClose: 'Close'
    },
    'zh-TW': {
      brandName: 'Secure Browser',
      chromium: 'Chromium',
      statusConnected: '代理已連線',
      statusDisconnected: '代理未連線',
      exitIp: '出口 IP',
      unknown: '未知',
      proxyNodes: '代理節點',
      countAvailable: '{n} 個可用',
      allCountries: '🌍 全部國家',
      connectBestNode: '連接該國家最優節點',
      connect: '連接',
      disconnect: '斷開',
      refreshList: '刷新列表',
      retestAll: '全部實測',
      loadingProxies: '正在抓取並實測代理伺服器…',
      waitingTest: '等待主程序開始測試…',
      testedProgress: '已測試 {completed}/{total} · 已確認可用 {working} ({pct})',
      loadingSoon: '正在實測代理連通性，免費代理通過率較低，請耐心等待…',
      testedSoFar: '已測試約 {total} 個，命中 {found} 個',
      listFetchError: '無法載入代理列表：{msg}',
      listError: '無法載入代理列表',
      noProxy: '未找到可用的代理伺服器',
      navPlaceholder: '輸入網址… (Ctrl+L)',
      go: '前往',
      back: '後退 (Alt+←)',
      forward: '前進 (Alt+→)',
      reload: '重新載入 (Ctrl+R / F5)',
      stop: '停止',
      home: '首頁',
      retest: '⏱ 實測',
      retestTitle: '重新實測此代理',
      connecting: '連接中...',
      pickingFastest: '正在挑選目前最快的節點…',
      selectProxyFirst: '請先選擇一個代理伺服器',
      connectFailed: '連接代理失敗：{msg}',
      disconnectFailed: '斷開代理失敗：{msg}',
      exitIpFailed: '取得出口 IP 失敗',
      loadingUrl: '正在載入 {url} …',
      connectingPage: '正在連接頁面…',
      loadFailed: '載入失敗：{msg}',
      proxyFailedSwitching: '目前代理連線失敗，正在切換到下一個可用代理…',
      switchingNode: '正在切換節點…',
      triedMax: '已嘗試 {n} 個代理，仍然連線失敗',
      noMoreProxies: '沒有更多可嘗試的代理；失敗節點已從列表移除',
      switchFailed: '自動切換代理失敗：{msg}',
      directFailed: '頁面連線失敗（目前未連接代理）',
      countryNoProxy: '該國家暫無可用代理',
      noProxyAvailable: '暫無可用代理',
      connectFailedGeneric: '連接失敗：{msg}',
      loaded: '已載入',
      noticeBlockedTitle: '此網站封鎖了代理 IP',
      noticeBlockedBody: 'Google / Cloudflare 常封鎖免費機房代理（顯示驗證頁或空白頁），換節點通常無效。可直連開啟此頁、改用 Bing 搜尋，或使用真實 VPN。',
      noticeFailedTitle: '頁面載入失敗',
      noticeFailedBody: '原因：{msg}。代理可能不穩定，或該網站封鎖了代理。',
      noticeBlankHint: '頁面回傳空白內容（可能被網站封鎖代理）。',
      noticeRetryProxy: '換節點重試',
      noticeDirect: '直連開啟',
      noticeUseBing: '改用 Bing',
      noticeDismiss: '關閉',
      directOpening: '正在以直連開啟…',
      loadTimeout: '頁面 30 秒內沒有回應',
      noticeTimeoutBody: '頁面 30 秒內沒有回應，節點可能已失效。',
      newTab: '新增分頁',
      closeTab: '關閉分頁',
      tabNewTab: '新增分頁',
      ctxOpenInNewTab: '在新分頁開啟連結',
      ctxCopyLink: '複製連結網址',
      ctxCopy: '複製',
      viaProxy: '經代理',
      viaDirect: '直連',
      connectedBadge: '已連線',
      tabConnProxy: '本頁經代理載入：{country} {ip}:{port}',
      tabConnDirect: '本頁為直連（未經代理）',
      language: '語言',
      latencyUntested: '未測試',
      latencyFailed: '連接失敗',
      docTitle: 'Secure Browser - 安全代理瀏覽器',
      toggleSidebar: '切換代理欄',
      winMinimize: '最小化',
      winMaximize: '最大化',
      winRestore: '還原',
      winClose: '關閉'
    }
  };

  const STORAGE_KEY = 'secure-browser-lang';
  let lang = 'en';
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && STRINGS[saved]) lang = saved;
  } catch (e) { /* default en */ }

  function t(key, vars) {
    const table = STRINGS[lang] || STRINGS.en;
    let text = table[key];
    if (text === undefined) text = STRINGS.en[key] !== undefined ? STRINGS.en[key] : key;
    if (vars) {
      Object.keys(vars).forEach((k) => {
        text = text.split('{' + k + '}').join(String(vars[k]));
      });
    }
    return text;
  }

  function getLanguage() { return lang; }

  function applyTranslations() {
    document.documentElement.lang = (lang === 'zh-TW') ? 'zh-TW' : 'en';
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder')));
    });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
      el.setAttribute('title', t(el.getAttribute('data-i18n-title')));
    });
  }

  function setLanguage(next) {
    if (!STRINGS[next]) next = 'en';
    lang = next;
    try { localStorage.setItem(STORAGE_KEY, lang); } catch (e) { /* ignore */ }
    applyTranslations();
    document.dispatchEvent(new CustomEvent('language-changed', { detail: lang }));
  }

  global.SB_I18N = { t, setLanguage, getLanguage, applyTranslations };

  // 立即应用（脚本在 renderer.js 之前加载）
  applyTranslations();
})(window);
