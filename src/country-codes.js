// 国家代码映射（共享模块：主进程与渲染进程共用）
// 同时兼容 CommonJS（主进程/preload）与浏览器全局（渲染进程）
const COUNTRY_CODES = {
  'US': '🇺🇸 United States',
  'GB': '🇬🇧 United Kingdom',
  'DE': '🇩🇪 Germany',
  'FR': '🇫🇷 France',
  'NL': '🇳🇱 Netherlands',
  'JP': '🇯🇵 Japan',
  'SG': '🇸🇬 Singapore',
  'HK': '🇭🇰 Hong Kong',
  'TW': '🇹🇼 Taipei',
  'CA': '🇨🇦 Canada',
  'AU': '🇦🇺 Australia',
  'KR': '🇰🇷 South Korea',
  'IN': '🇮🇳 India',
  'BR': '🇧🇷 Brazil',
  'RU': '🇷🇺 Russia',
  'CN': '🇨🇳 China'
};

// 由两位国家码生成旗帜 emoji（区域指示符）
function flagFor(code) {
  const letters = String(code || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(letters)) return '🌍';
  const A = 0x1F1E6;
  return String.fromCodePoint(A + letters.charCodeAt(0) - 65, A + letters.charCodeAt(1) - 65);
}

let regionNames = null;
function getRegionNames() {
  if (regionNames === false) return null;
  if (regionNames) return regionNames;
  try {
    regionNames = new Intl.DisplayNames(['zh-TW', 'en'], { type: 'region' });
  } catch (e) {
    regionNames = false;
  }
  return regionNames || null;
}

function getCountryInfo(code) {
  if (!code) return '未知';
  const key = String(code).toUpperCase();
  if (COUNTRY_CODES[key]) return COUNTRY_CODES[key];
  let name = key;
  const names = getRegionNames();
  if (names) {
    try { name = names.of(key) || key; } catch (e) { /* 保留 code */ }
  }
  return `${flagFor(key)} ${name}`;
}

module.exports = { COUNTRY_CODES, getCountryInfo };