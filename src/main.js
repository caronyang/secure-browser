const { app, BrowserWindow, session, ipcMain, Menu, clipboard } = require('electron');
const path = require('path');
const ProxyManager = require('./proxy-manager');
const { COUNTRY_CODES, getCountryInfo } = require('./country-codes');

// 网页加载提速：并行分块下载（慢代理下多资源/大文件页面收益明显）
app.commandLine.appendSwitch('enable-features', 'ParallelDownloading');

// 使用纯 Chrome UA：第三方登入（Google 等）会拒绝含 Electron 字样的嵌入浏览器
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
app.userAgentFallback = CHROME_UA;

let mainWindow = null;
let proxyManager = null;

function sendToRenderer(channel, ...args) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, ...args);
  }
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    // 无边框窗口：去掉系统标题栏/菜单栏，由页面 header 提供 _ □ ✕ 窗口控制
    frame: false,
    icon: path.join(__dirname, 'ui', 'assets', 'logo.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
      partition: 'persist:browser',
      webviewTag: true
    },
    title: 'Secure Browser'
  });

  // 隐藏通用菜单栏（File/Edit/View…），仅保留其键盘加速器
  mainWindow.setMenuBarVisibility(false);

  // 最大化状态变化 → 同步自定义按钮图标（□ ↔ 还原）
  mainWindow.on('maximize', () => sendToRenderer('window-max-changed', true));
  mainWindow.on('unmaximize', () => sendToRenderer('window-max-changed', false));

  // 加载代理管理 UI
  mainWindow.loadFile(path.join(__dirname, 'ui', 'index.html'));

  // 诊断：把渲染进程 console 输出转发到主进程日志（含来源文件与行号）
  mainWindow.webContents.on('console-message', (_event, _level, message, _line, _sourceId) => {
    console.log('[renderer]', message, '(' + _sourceId + ':' + _line + ')');
  });

  // 窗口控制事件
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// 第三方登入（OAuth）会用到弹出窗口：
// - 弹窗（window.open）→ 允许，作为本窗口的子窗口，保留 opener 才能完成登入回传
// - 一般 target=_blank 链接 → 交给分页栏在新分页开启
function setupPopupHandling() {
  app.on('web-contents-created', (_event, contents) => {
    const type = contents.getType();
    if (type !== 'webview') return;

    contents.setWindowOpenHandler((details) => {
      const isPopup = details.disposition === 'new-window' || !!details.features || !!details.frameName;
      if (isPopup) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
            width: 520,
            height: 680,
            autoHideMenuBar: true,
            webPreferences: {
              nodeIntegration: false,
              contextIsolation: true,
              sandbox: true,
              partition: 'persist:browser'
            }
          }
        };
      }
      // 普通新窗口链接：在我们的分页栏打开
      sendToRenderer('open-tab-request', details.url);
      return { action: 'deny' };
    });
  });
}

app.whenReady().then(async () => {
  // 【重要修复】使用正确的 Electron Session 对象（而不是 session 模块本身）
  // session.fromPartition('persist:browser') 返回真正的 Session 对象
  const browserSession = session.fromPartition('persist:browser');

  // 启动时清除任何遗留的代理设置，避免死代理导致 ERR_TUNNEL_CONNECTION_FAILED
  try {
    await browserSession.setProxy({ mode: 'direct' });
  } catch (e) {
    console.error('启动时清除代理失败:', e);
  }
  
  // 初始化代理管理器 - 传入真正的 Session 对象；缓存目录用于记住上次可用节点
  proxyManager = new ProxyManager(browserSession, { cacheDir: app.getPath('userData') });
  proxyManager.on('fetch-progress', (data) => sendToRenderer('proxy-fetch-progress', data));
  proxyManager.on('proxy-verified', (proxy) => sendToRenderer('proxy-verified', proxy));
  proxyManager.on('list-ready', (proxies) => sendToRenderer('list-ready', proxies));
  
  // IPC 通信处理
  setupIPC();

  // 允许第三方登入弹窗
  setupPopupHandling();

  // 创建主窗口
  await createWindow();
});

function setupIPC() {
  // 国家代码映射（沙箱 preload 经同步 IPC 读取共享模块）
  ipcMain.on('get-country-codes', (event) => { event.returnValue = COUNTRY_CODES; });
  ipcMain.on('country-name', (event, code) => { event.returnValue = getCountryInfo(code); });

  // 获取代理列表（防止并发重复抓取导致渲染进程收到重复 proxy-verified）
  let proxyListPromise = null;
  ipcMain.handle('get-proxy-list', async () => {
    if (proxyListPromise) return proxyListPromise;
    proxyListPromise = proxyManager.getProxies()
      .catch((err) => { throw err; })
      .finally(() => { proxyListPromise = null; });
    return proxyListPromise;
  });

  // 测试代理延迟
  ipcMain.handle('test-proxy-latency', async (event, proxyUrl) => {
    return await proxyManager.testLatency(proxyUrl);
  });

  // 连接前重排：并行实测候选代理，返回“此刻最快”的排序结果
  ipcMain.handle('rank-proxies', async (event, candidates) => {
    return await proxyManager.rankProxies(candidates);
  });

  // 设置当前代理
  ipcMain.handle('set-proxy', async (event, config) => {
    await proxyManager.setProxy(config);
    return { success: true };
  });

  // 获取当前代理信息
  ipcMain.handle('get-current-proxy', async () => {
    return await proxyManager.getCurrentProxy();
  });

  // 断开代理
  ipcMain.handle('disconnect-proxy', async () => {
    await proxyManager.clearProxy();
    return { success: true };
  });

  // 获取 VPN 状态
  ipcMain.handle('get-vpn-status', async () => {
    return await proxyManager.getVPNStatus();
  });

  // —— 无边框窗口控制（最小化/最大化/关闭）——
  ipcMain.handle('window-minimize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
    return true;
  });
  ipcMain.handle('window-maximize-toggle', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  ipcMain.handle('window-close', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    return true;
  });

  // —— 右键菜单（渲染进程传入已翻译好的标签）——
  ipcMain.handle('show-context-menu', (event, params = {}) => {
    return new Promise((resolve) => {
      if (!mainWindow || mainWindow.isDestroyed()) { resolve({ action: null }); return; }
      const labels = params.labels || {};
      let settled = false;
      const done = (action) => {
        if (settled) return;
        settled = true;
        resolve({ action: action || null });
      };
      const items = [];
      const linkURL = params.linkURL || '';
      if (linkURL) {
        items.push({ label: labels.openInNewTab || 'Open link in new tab', click: () => done('open-in-new-tab') });
        items.push({ label: labels.copyLink || 'Copy link address', click: () => done('copy-link') });
        items.push({ type: 'separator' });
      }
      if (params.selectionText) {
        items.push({ label: labels.copy || 'Copy', click: () => done('copy-selection') });
        items.push({ type: 'separator' });
      }
      items.push({ label: labels.back || 'Back', enabled: !!params.canGoBack, click: () => done('back') });
      items.push({ label: labels.forward || 'Forward', enabled: !!params.canGoForward, click: () => done('forward') });
      items.push({ label: labels.reload || 'Reload', click: () => done('reload') });

      const menu = Menu.buildFromTemplate(items);
      // 菜单关闭（含点击、Esc、失焦）后回传结果
      menu.popup({ window: mainWindow, callback: () => done(null) });
    });
  });

  ipcMain.handle('copy-text', (event, text) => {
    clipboard.writeText(String(text || ''));
    return true;
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});