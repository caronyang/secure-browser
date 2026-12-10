const { contextBridge, ipcRenderer } = require('electron');

// 注意：Electron 沙箱化 preload 不能 require 相对路径本地模块。
// 国家映射经主进程共享模块（./country-codes）经同步 IPC 暴露，主进程/渲染进程保持一致。

// 暴露安全的 API 给渲染进程
contextBridge.exposeInMainWorld('secureBrowser', {
  // 国家代码映射（共享模块，主进程/渲染进程一致）
  countryCodes: ipcRenderer.sendSync('get-country-codes'),
  countryName: (code) => ipcRenderer.sendSync('country-name', code),

  // 代理管理
  getProxyList: () => ipcRenderer.invoke('get-proxy-list'),
  testProxyLatency: (proxyUrl) => ipcRenderer.invoke('test-proxy-latency', proxyUrl),
  rankProxies: (candidates) => ipcRenderer.invoke('rank-proxies', candidates),
  setProxy: (config) => ipcRenderer.invoke('set-proxy', config),
  getCurrentProxy: () => ipcRenderer.invoke('get-current-proxy'),
  disconnectProxy: () => ipcRenderer.invoke('disconnect-proxy'),
  
  // VPN 状态
  getVPNStatus: () => ipcRenderer.invoke('get-vpn-status'),

  // 无边框窗口控制
  windowMinimize: () => ipcRenderer.invoke('window-minimize'),
  windowMaximizeToggle: () => ipcRenderer.invoke('window-maximize-toggle'),
  windowClose: () => ipcRenderer.invoke('window-close'),
  onWindowMaxChanged: (callback) => {
    ipcRenderer.on('window-max-changed', (_event, maximized) => callback(maximized));
  },

  // 右键菜单（链接：在新分页开启 / 复制链接；页面：上一页/下一页/重新载入/复制）
  showContextMenu: (params) => ipcRenderer.invoke('show-context-menu', params),
  copyText: (text) => ipcRenderer.invoke('copy-text', text),

  // 流式进度订阅（主进程 → 渲染进程事件）
  onProxyFetchProgress: (callback) => {
    ipcRenderer.on('proxy-fetch-progress', (_event, data) => callback(data));
  },
  onProxyVerified: (callback) => {
    ipcRenderer.on('proxy-verified', (_event, proxy) => callback(proxy));
  },
  onListReady: (callback) => {
    ipcRenderer.on('list-ready', (_event, proxies) => callback(proxies));
  },

  // 主进程请求在分页栏开启网址（target=_blank 链接）
  onOpenTabRequest: (callback) => {
    ipcRenderer.on('open-tab-request', (_event, url) => callback(url));
  }
});