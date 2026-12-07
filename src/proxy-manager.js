const { EventEmitter } = require('events');

// 配置 axios 使用 Node.js 适配器，避免浏览器环境的全局对象
const axios = require('axios').create({
  // 强制使用 Node.js HTTP 适配器
  adapter: 'http',
  // 禁用自动FormData转换
  maxBodyLength: Infinity,
  maxContentLength: Infinity
});

// Electron session（主进程中可用）
let electronSession = null;
try {
  electronSession = require('electron').session.fromPartition('persist:browser');
} catch (e) {
  // 非 Electron 环境（测试脚本），忽略
}

const fs = require('fs');
const path = require('path');

// 代理源配置（实测选型，2026-12）：
// - monosans：质量最高（可用率 9~27%、中位延迟 ~1.4s，明显快于其他源），GitHub raw 极稳定
// - free-proxy-list：带国家代码，HTML 解析，作地理覆盖
// - geonode：带国家/延迟/上線率元数据，低限額 API
// - proxifly：带完整地理信息（123 国），量大但不保证新鲜
// - Proxyscrape API：实测样本 0/55 全死，已移除
// 每个源都有 cap 上限，避免代理池过大拖慢扫描。
const SOURCE_DEFS = [
  {
    id: 'monosans',
    kind: 'text',
    cap: 400,
    urls: [
      'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt',
      'https://cdn.jsdelivr.net/gh/monosans/proxy-list@main/proxies/http.txt'
    ]
  },
  {
    id: 'free-proxy-list',
    kind: 'html',
    cap: 150,
    perCountry: 3,
    urls: ['https://free-proxy-list.net/']
  },
  {
    id: 'geonode',
    kind: 'geonode',
    cap: 200,
    perCountry: 3,
    urls: [
      'https://proxylist.geonode.com/api/proxy-list?limit=500&page=1&sort_by=lastChecked&sort_type=desc&protocols=http,https',
      'https://proxylist.geonode.com/api/proxy-list?limit=500&page=2&sort_by=lastChecked&sort_type=desc&protocols=http,https'
    ]
  },
  {
    id: 'proxifly',
    kind: 'proxifly',
    cap: 200,
    perCountry: 2,
    urls: ['https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/all/data.json']
  }
];

const IP_PORT_RE = /^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}):(\d{1,5})$/;

function normalizeCountry(code) {
  if (typeof code !== 'string') return 'unknown';
  const c = code.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(c) ? c : 'unknown';
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// 无国家信息：随机抽样；有国家信息：每国限流以在 cap 内最大化国家覆盖
function capList(list, cap, perCountry) {
  if (!perCountry) return shuffle([...list]).slice(0, cap);
  const counts = new Map();
  const out = [];
  for (const p of shuffle([...list])) {
    if (out.length >= cap) break;
    const c = p.country && p.country !== 'unknown' ? p.country : 'unknown';
    const n = counts.get(c) || 0;
    if (n >= perCountry) continue;
    counts.set(c, n + 1);
    out.push(p);
  }
  return out;
}

function parseTextProxies(text) {
  return String(text || '').split(/\r?\n/)
    .map(l => l.trim()).filter(Boolean)
    .map(l => l.match(IP_PORT_RE))
    .filter(Boolean)
    .map(m => ({ ip: m[1], port: m[2], protocol: 'http', country: 'unknown' }));
}

function parseFreeProxyListHtml(html) {
  const cheerio = require('cheerio');
  const $ = cheerio.load(html);
  // 找主表：表头含 IP Address（避免版面调整后取错表）
  let table = $('table').eq(1);
  $('table').each((i, el) => {
    if ($(el).text().includes('IP Address')) { table = $(el); return false; }
  });
  const out = [];
  table.find('tbody tr').each((i, el) => {
    const tds = $(el).find('td');
    if (tds.length < 3) return;
    const m = $(tds[0]).text().trim().match(IP_PORT_RE);
    if (m) out.push({ ip: m[1], port: m[2], protocol: 'http', country: normalizeCountry($(tds[2]).text()) });
  });
  return out;
}

function parseGeonodeJson(json) {
  const arr = json && Array.isArray(json.data) ? json.data : [];
  const out = [];
  for (const x of arr) {
    if (!x || !x.ip || !x.port) continue;
    const protocols = Array.isArray(x.protocols) ? x.protocols : [];
    if (protocols.length && !protocols.includes('http')) continue;
    out.push({ ip: String(x.ip), port: String(x.port), protocol: 'http', country: normalizeCountry(x.country) });
  }
  return out;
}

function parseProxiflyJson(json) {
  const arr = Array.isArray(json) ? json : (json && Array.isArray(json.data) ? json.data : []);
  const out = [];
  for (const x of arr) {
    if (!x || x.protocol !== 'http' || !x.ip || !x.port) continue;
    const geo = x.geolocation || {};
    out.push({ ip: String(x.ip), port: String(x.port), protocol: 'http', country: normalizeCountry(geo.country) });
  }
  return out;
}

// 国家代码映射（共享模块，与渲染进程保持一致）
const { getCountryInfo: sharedGetCountryInfo } = require('./country-codes');

class ProxyManager extends EventEmitter {
  constructor(session, options = {}) {
    super();
    this.session = session || electronSession;
    this.proxies = [];
    this.currentProxy = null;
    this.latencyCache = new Map();
    this.countryFlags = new Map();
    this.cacheDir = options.cacheDir || null;
  }

  /**
   * 获取代理列表
   * 流程：抓取 -> 去重 -> 地理定位 -> 【实测连通性测试】-> 只保留可用的 -> 按延迟排序
   */
  async getProxies() {
    try {
      // 多源并行抓取（单源失败不影响整体；每个源内部有镜像兜底与条数上限）
      const settled = await Promise.allSettled(SOURCE_DEFS.map(def => this.fetchSource(def)));
      const allProxies = [];
      settled.forEach((r, i) => {
        if (r.status === 'fulfilled') {
          allProxies.push(...r.value);
        } else {
          console.error(`[source] ${SOURCE_DEFS[i].id} 抓取失败:`, r.reason && r.reason.message);
        }
      });

      // 上次已验证可用的节点优先复测：首个可用节点可在一两秒内出现，
      // 也让经常存活的节点在跨重启后继续可用（稳定性）
      const cached = this.loadCache();
      if (cached.length) {
        console.log(`载入上次验证的 ${cached.length} 个代理，优先复测`);
        allProxies.unshift(...cached);
      }

      if (allProxies.length === 0) {
        throw new Error('所有代理源均不可用');
      }

      // 去重（同一 ip:port 合并国家信息）
      const uniqueProxies = this.removeDuplicates(allProxies);
      console.log(`去重后共 ${uniqueProxies.length} 个代理，开始实测连通性...`);
      this.emit('fetch-progress', { phase: 'testing', total: uniqueProxies.length, completed: 0, working: 0 });

      // 【提速】地理定位与连通性测试并行：ip-api 批量限速（每批间隔 1.5s）不再推迟测试启动
      const geoPromise = this.buildGeoMap(uniqueProxies).catch(() => new Map());

      // 【核心】流式实测每个代理的真实连通性（边测边发，不再等待全部完成）
      const workingProxies = [];
      let tested = 0;

      await this.testProxiesStreaming(uniqueProxies, (proxy, ok) => {
        tested++;
        if (ok) {
          workingProxies.push(proxy);
        }
        this.emit('fetch-progress', {
          phase: 'testing',
          total: uniqueProxies.length,
          completed: tested,
          working: workingProxies.length
        });
        if (ok) {
          this.emit('proxy-verified', proxy);
        }
      });

      // 等地理定位完成并回填国家代码；已入列的条目重新推送（渲染进程按 ip:port 原位更新，不产生重复）
      const geoMap = await geoPromise;
      const patched = workingProxies.map(p => {
        if ((p.country === 'unknown' || !p.country) && geoMap.has(p.ip)) {
          return { ...p, country: geoMap.get(p.ip) };
        }
        return p;
      });
      patched.forEach((np, i) => {
        if (np !== workingProxies[i]) this.emit('proxy-verified', np);
      });

      // 只保留真正连接成功的代理，按延迟排序
      const sortedProxies = this.sortByLatency(patched);

      this.proxies = sortedProxies;
      this.emit('list-ready', sortedProxies);
      // 记录本次验证可用的节点，下次启动优先复测（稳定性/秒出结果）
      this.saveCache(sortedProxies);
      console.log(`连通性测试完成: ${sortedProxies.length}/${uniqueProxies.length} 个代理可用`);
      return sortedProxies;
    } catch (error) {
      console.error('获取代理列表失败:', error);
      throw error;
    }
  }

  /**
   * 抓取单个代理源（含镜像兜底与条数上限）
   */
  async fetchSource(def) {
    const started = Date.now();
    const errors = [];
    let parsed = [];

    if (def.kind === 'geonode') {
      // 分页来源：逐页抓取，单页失败不放弃其他页
      for (const url of def.urls) {
        try {
          parsed.push(...parseGeonodeJson(await this.fetchJson(url)));
        } catch (e) {
          errors.push(e.message);
        }
      }
    } else {
      // 文本/HTML/JSON 来源：按顺序尝试（镜像只作兜底，成功即停）
      for (const url of def.urls) {
        try {
          const body = await this.fetchText(url);
          if (def.kind === 'text') parsed = parseTextProxies(body);
          else if (def.kind === 'html') parsed = parseFreeProxyListHtml(body);
          else if (def.kind === 'proxifly') parsed = parseProxiflyJson(JSON.parse(body));
          break;
        } catch (e) {
          errors.push(e.message);
        }
      }
    }

    const capped = capList(parsed, def.cap, def.perCountry)
      .map(p => ({ ...p, source: def.id }));
    console.log(`[source] ${def.id}: 保留 ${capped.length}/${parsed.length}（${Date.now() - started}ms）${errors.length ? ' 错误: ' + errors.join(' | ') : ''}`);
    return capped;
  }

  async fetchText(url, timeout = 12000) {
    const response = await axios.get(url, {
      timeout,
      signal: AbortSignal.timeout(timeout),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      },
      maxContentLength: 80 * 1024 * 1024
    });
    return typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
  }

  async fetchJson(url, timeout = 12000) {
    return JSON.parse(await this.fetchText(url, timeout));
  }

  /**
   * 【核心功能】批量实测代理连通性
   * - 并发池方式测试所有代理
   * - 真实请求验证（通过代理访问真实网页）
   * - 测量延迟 + 吞吐量
   * - 只返回确认可用的代理
   */
  async testAllProxies(proxies) {
    const CONCURRENCY = 48; // 并发数（与 testProxiesStreaming 保持一致）
    const TEST_URL = 'https://example.com'; // HTTPS CONNECT 验证
    const TEST_EXPECTED = 'Example Domain';
    const TIMEOUT = 8000; // 单个代理超时
    
    console.log(`开始测试 ${proxies.length} 个代理的连通性 (并发 ${CONCURRENCY})...`);
    
    const startTime = Date.now();
    const results = [];
    let completed = 0;
    let working = 0;
    
    // 分批测试（每批 CONCURRENCY 个）
    for (let i = 0; i < proxies.length; i += CONCURRENCY) {
      const batch = proxies.slice(i, i + CONCURRENCY);
      
      const batchPromises = batch.map(async (proxy) => {
        try {
          const result = await this.testProxyConnection(proxy, TEST_URL, TIMEOUT, TEST_EXPECTED);
          completed++;
          if (completed % 50 === 0) {
            console.log(`测试进度: ${completed}/${proxies.length}, 可用: ${working}`);
          }
          return result;
        } catch (error) {
          completed++;
          return { ...proxy, latency: -1, error: error.message };
        }
      });
      
      const batchResults = await Promise.all(batchPromises);
      results.push(...batchResults);
      working = results.filter(r => r.latency >= 0).length;
      
      // 进度显示
      if (i % 100 === 0) {
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        console.log(`已测试 ${Math.min(i + CONCURRENCY, proxies.length)}/${proxies.length}, 可用: ${working} (${elapsed}s)`);
      }
    }
    
    const totalElapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`测试完成! 总耗时: ${totalElapsed}s, 可用代理: ${results.filter(r => r.latency >= 0).length}/${results.length}`);
    
    return results;
  }

  /**
   * 【核心功能】流式并发池实测代理连通性
   * - 持续并发：每完成一个立即补测下一个，不存在批次等待
   * - 每验证一个就通过 onVerified 回调立即上报（渐进式 UI）
   */
  async testProxiesStreaming(proxies, onVerified) {
    const CONCURRENCY = 48; // 并发数（每代理独立 socket；48 在本地资源与扫描速度间平衡）
    // 使用 HTTPS 目标验证 CONNECT 隧道能力：浏览绝大多数站点都需要 HTTPS，
    // 只验证 HTTP 明文会列出大量"能连 http 但 https 导航失败"的节点。
    const TEST_URL = 'https://example.com';
    const TEST_EXPECTED = 'Example Domain';
    const TIMEOUT = 8000;

    console.log(`开始流式测试 ${proxies.length} 个代理 (并发 ${CONCURRENCY})...`);

    const startTime = Date.now();
    let nextIndex = 0;
    let completed = 0;
    let working = 0;
    let lastLog = 0;

    const worker = async () => {
      while (true) {
        const idx = nextIndex++;
        if (idx >= proxies.length) return;
        const proxy = proxies[idx];
        let ok = false;
        try {
          // 先做 2.5s TCP 可达性探测：免费代理大多已死，跳过它们可把扫描时间约减半
          const reachable = await this.quickProbe(proxy, 2500);
          if (reachable) {
            const result = await this.testProxyConnection(proxy, TEST_URL, TIMEOUT, TEST_EXPECTED);
            ok = result.latency >= 0;
            if (ok) {
              working++;
              // 由调用方（getProxies 回调）统一 emit，避免同一节点推送两次
              onVerified(result, true);
            }
          }
        } catch (error) {
          // 连接失败，静默跳过（只计失败数）
        } finally {
          completed++;
          const now = Date.now();
          if (now - lastLog > 2000) {
            lastLog = now;
            const elapsed = ((now - startTime) / 1000).toFixed(1);
            console.log(`测试进度: ${completed}/${proxies.length}, 可用: ${working} (${elapsed}s)`);
          }
        }
      }
    };

    const workers = [];
    const workerCount = Math.min(CONCURRENCY, proxies.length);
    for (let i = 0; i < workerCount; i++) {
      workers.push(worker());
    }
    await Promise.all(workers);

    const totalElapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`测试完成! 总耗时: ${totalElapsed}s, 可用代理: ${working}/${proxies.length}`);
  }

  /**
   * 快速 TCP 可达性探测（2.5s 封顶）
   * 免费代理大多已死：直接跑完整 HTTPS 测试要等满 8s，先探测可大幅缩短扫描
   */
  quickProbe(proxy, timeoutMs = 2500) {
    const net = require('net');
    return new Promise((resolve) => {
      const socket = new net.Socket();
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        socket.destroy();
        resolve(ok);
      };
      socket.setTimeout(timeoutMs);
      socket.once('connect', () => finish(true));
      socket.once('timeout', () => finish(false));
      socket.once('error', () => finish(false));
      try {
        socket.connect(parseInt(proxy.port, 10), proxy.ip);
      } catch (e) {
        finish(false);
      }
    });
  }

  /**
   * 测试单个代理的真实连通性
   * 通过代理访问真实网页，验证能正常返回数据
   */
  async testProxyConnection(proxy, testUrl, timeout, expectedText) {
    const { ip, port, protocol, country, latency: existingLatency } = proxy;
    
    const proxyConfig = {
      protocol,
      host: ip,
      port: parseInt(port)
    };
    
    const startTime = Date.now();
    
    try {
      // 通过代理发起真实请求
      // 注意：axios 的 timeout 要等 TCP 连上后才计时——SYN 被丢弃的僵尸代理会一直
      // 挂到系统级超时（Windows 实测约 21s）。必须用 AbortSignal 从发起瞬间硬性封顶，
      // 这样每个代理的实测耗时都不超过 timeout，批量扫描与连接前重排才可控。
      const response = await axios.get(testUrl, {
        timeout,
        signal: AbortSignal.timeout(timeout),
        proxy: proxyConfig,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        }
      });
      
      const latency = Date.now() - startTime;
      
      // 验证响应内容（确认不是代理错误页/劫持页）
      const body = response.data;
      let isValid = false;
      if (response.status === 200) {
        if (typeof body === 'object' && body !== null) {
          isValid = true;
        } else if (typeof body === 'string' && body.trim().length > 0) {
          const lower = body.toLowerCase();
          const looksLikeProxyError = /proxy error|access denied|forbidden|blocked|captcha|surge|squid|authentication required/.test(lower);
          if (expectedText) {
            isValid = body.includes(expectedText) && !looksLikeProxyError;
          } else {
            isValid = !looksLikeProxyError;
          }
        }
      }
      
      if (isValid) {
        this.latencyCache.set(`${ip}:${port}`, {
          timestamp: Date.now(),
          data: { latency, success: true }
        });
        
        return { ...proxy, latency, success: true };
      } else {
        return { ...proxy, latency: -1, error: 'Invalid response' };
      }
      
    } catch (error) {
      return { ...proxy, latency: -1, error: error.message };
    }
  }

  /**
   * 设置当前使用的代理
   * 使用 Electron session 的 setProxy 方法（这是正确的 API）
   */
  async setProxy(config) {
    try {
      const proxyString = `${config.protocol}://${config.ip}:${config.port}`;
      
      // 使用 Electron session 的正确 API: session.setProxy(options)
      // session 对象来自 session.fromPartition('persist:browser')
      await this.session.setProxy({
        proxyRules: `${config.ip}:${config.port}`,
        proxyBypassRules: '<local>'
      });
      
      this.currentProxy = config;
      console.log('代理已设置:', proxyString);
      
      return { success: true, proxy: config };
    } catch (error) {
      console.error('设置代理失败:', error);
      throw error;
    }
  }

  /**
   * 测试单个代理延迟（实时连接效率）
   * proxyUrl: "http://ip:port" 或 "ip:port"
   * 返回 { latency, success }，失败 latency = -1
   */
  async testLatency(proxyUrl) {
    let ip, port, protocol = 'http';
    try {
      const raw = String(proxyUrl || '');
      const withScheme = raw.includes('://') ? raw : 'http://' + raw;
      const u = new URL(withScheme);
      ip = u.hostname;
      port = u.port;
      protocol = (u.protocol || 'http:').replace(':', '') || 'http';
    } catch (e) {
      return { latency: -1, success: false, error: 'invalid proxy url' };
    }
    if (!ip || !port) return { latency: -1, success: false, error: 'invalid proxy url' };

    const result = await this.testProxyConnection(
      { ip, port, protocol, country: 'unknown' },
      'https://example.com',
      8000,
      'Example Domain'
    );
    return {
      latency: result.latency,
      success: result.latency >= 0,
      error: result.error
    };
  }

  /**
   * 【连接前重排】并行实测一批候选代理的当前延迟，返回按延迟升序的结果。
   * 扫描时记录的延迟可能已过时（免费代理速度波动极大），连接前用几秒钟
   * 并行复测候选，选出“此刻最快”的节点，直接提升实际浏览速度。
   * 并行执行：总耗时 ≈ 最慢一个候选的延迟（timeoutMs 封顶）。
   */
  async rankProxies(candidates, timeoutMs = 5000) {
    if (!Array.isArray(candidates) || candidates.length === 0) return [];

    const results = await Promise.all(candidates.map(async (proxy) => {
      try {
        return await this.testProxyConnection(
          proxy, 'https://example.com', timeoutMs, 'Example Domain'
        );
      } catch (error) {
        return { ...proxy, latency: -1, error: error.message };
      }
    }));

    // 可用的排前面，按延迟升序；失败的（-1）沉底
    return results.sort((a, b) => {
      const la = (a.latency == null || a.latency < 0) ? Infinity : a.latency;
      const lb = (b.latency == null || b.latency < 0) ? Infinity : b.latency;
      return la - lb;
    });
  }

  /**
   * 清除代理设置
   */
  async clearProxy() {
    try {
      await this.session.setProxy({
        proxyRules: '',
        proxyBypassRules: ''
      });
      
      this.currentProxy = null;
      console.log('代理已清除');
      
      return { success: true };
    } catch (error) {
      console.error('清除代理失败:', error);
      throw error;
    }
  }

  /**
   * 获取当前代理信息
   */
  async getCurrentProxy() {
    return this.currentProxy;
  }

  /**
   * 获取 VPN 状态（占位符 - 实际需要集成 VPN 客户端）
   */
  async getVPNStatus() {
    return {
      connected: false,
      provider: 'none',
      country: null
    };
  }

  /**
   * 移除重复的代理（同一 ip:port 合并国家/来源信息）
   */
  removeDuplicates(proxies) {
    const byKey = new Map();
    for (const proxy of proxies) {
      const key = `${proxy.ip}:${proxy.port}`;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, proxy);
        continue;
      }
      // 保留已知国家信息（部分来源不带 geo）
      if ((existing.country === 'unknown' || !existing.country) &&
          proxy.country && proxy.country !== 'unknown') {
        existing.country = proxy.country;
      }
      if (!existing.source && proxy.source) existing.source = proxy.source;
    }
    return [...byKey.values()];
  }

  /**
   * 上次验证可用节点的缓存文件（位于 userData 目录）
   */
  cacheFile() {
    if (!this.cacheDir) return null;
    return path.join(this.cacheDir, 'verified-proxies.json');
  }

  /**
   * 读取缓存：仅接受 7 天内的记录，最多 150 个（按上次延迟排序）
   */
  loadCache() {
    const file = this.cacheFile();
    if (!file) return [];
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!data || !Array.isArray(data.proxies)) return [];
      const age = Date.now() - (data.updatedAt || 0);
      if (age < 0 || age > 7 * 24 * 3600 * 1000) return [];
      return data.proxies
        .filter(p => p && p.ip && p.port)
        .slice(0, 150)
        .map(p => ({
          ip: String(p.ip),
          port: String(p.port),
          protocol: p.protocol || 'http',
          country: p.country || 'unknown',
          latency: typeof p.latency === 'number' ? p.latency : null,
          source: p.source || 'cache'
        }));
    } catch (e) {
      return [];
    }
  }

  /**
   * 保存本次验证可用的节点（最多 250 个，按延迟）
   */
  saveCache(proxies) {
    const file = this.cacheFile();
    if (!file) return;
    try {
      const data = {
        updatedAt: Date.now(),
        proxies: proxies.slice(0, 250).map(p => ({
          ip: p.ip,
          port: p.port,
          protocol: p.protocol,
          country: p.country,
          latency: p.latency,
          source: p.source
        }))
      };
      fs.writeFileSync(file, JSON.stringify(data), 'utf8');
    } catch (e) {
      console.warn('保存代理缓存失败:', e.message);
    }
  }

  /**
   * 按延迟排序
   */
  sortByLatency(proxies) {
    return proxies.sort((a, b) => {
      if (a.latency === -1) return 1;
      if (b.latency === -1) return -1;
      if (a.latency === null) return 1;
      if (b.latency === null) return -1;
      return a.latency - b.latency;
    });
  }
  
  /**
   * 构建 ip -> 国家代码 映射（与连通性测试并行执行，不阻塞测试启动）
   * 使用免费的 ip-api.com 服务（限制：45次/分钟）
   * 批量查询，每次最多100个IP
   */
  async buildGeoMap(proxies) {
    // 筛选出国家为 'unknown' 的代理
    const unknownProxies = proxies.filter(p => p.country === 'unknown' || !p.country);
    console.log(`需要地理定位的代理数量: ${unknownProxies.length}`);

    const enrichedMap = new Map();
    if (unknownProxies.length === 0) {
      return enrichedMap;
    }

    const BATCH_SIZE = 100;

    for (let i = 0; i < unknownProxies.length; i += BATCH_SIZE) {
      const batch = unknownProxies.slice(i, i + BATCH_SIZE);
      const ips = batch.map(p => p.ip);
      
      try {
        // ip-api.com 支持批量查询（最多100个IP）
        const response = await axios.post('http://ip-api.com/batch', ips, {
          timeout: 10000,
          headers: {
            'Content-Type': 'application/json'
          }
        });
        
        // 构建 IP -> 国家代码 的映射
        response.data.forEach((geo, index) => {
          if (geo.status === 'success' && geo.countryCode) {
            enrichedMap.set(ips[index], geo.countryCode);
          }
        });
        
        console.log(`批次 ${Math.floor(i / BATCH_SIZE) + 1}: 成功定位 ${response.data.filter(g => g.countryCode).length} 个`);
        
      } catch (error) {
        console.error(`批量地理定位失败 (批次 ${Math.floor(i / BATCH_SIZE) + 1}):`, error.message);
        // 继续处理下一个批次，不中断
      }
      
      // 限制请求频率（避免超过45次/分钟）
      if (i + BATCH_SIZE < unknownProxies.length) {
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
    }
    
    console.log(`地理定位完成: ${enrichedMap.size} 个代理已有国家代码`);

    return enrichedMap;
  }

  /**
   * 解析代理 URL
   */
  parseProxyUrl(proxyUrl) {
    const url = new URL(proxyUrl);
    return {
      host: url.hostname,
      port: url.port,
      auth: url.username ? {
        username: url.username,
        password: url.password
      } : undefined
    };
  }

  /**
   * 获取国家代码对应的国旗和名称
   */
  getCountryInfo(countryCode) {
    return sharedGetCountryInfo(countryCode);
  }
}

module.exports = ProxyManager;
// 供测试脚本直接检查来源配置
module.exports.SOURCE_DEFS = SOURCE_DEFS;