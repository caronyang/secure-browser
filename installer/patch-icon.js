// Patch the packaged exe icons with build/icon.ico using rcedit (avoids winCodeSign symlink issue).
const fs = require('fs');
const path = require('path');

async function patchOne(exePath, iconPath) {
  if (!fs.existsSync(exePath)) return false;
  const rceditMod = require('rcedit');
  const rcedit = rceditMod.rcedit || rceditMod.default || rceditMod;
  await rcedit(exePath, { icon: iconPath });
  console.log('icon patched: ' + path.basename(exePath));
  return true;
}

(async () => {
  const icon = path.join(__dirname, '..', 'build', 'icon.ico');
  if (!fs.existsSync(icon)) {
    console.error('missing build/icon.ico (run: npm run build:icons)');
    process.exit(1);
  }
  const root = path.join(__dirname, '..');
  // 注意：不要 patch portable 的 SFX exe —— rcedit 会重写 PE，导致附加的 7z 载荷丢失。
  // portable 用默认图标即可；安装版（win-unpacked → InnoSetup）使用自定义图标。
  const targets = [
    path.join(root, 'dist', 'win-unpacked', 'Secure Browser.exe')
  ];

  let patched = 0;
  for (const t of targets) {
    try {
      if (await patchOne(t, icon)) patched++;
    } catch (e) {
      console.warn('could not patch ' + path.basename(t) + ': ' + e.message);
    }
  }
  console.log('patched ' + patched + ' executable(s)');
  process.exit(patched > 0 ? 0 : 1);
})();
