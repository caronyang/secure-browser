// Compile installer/installer.iss with Inno Setup (ISCC.exe).
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const candidates = [
  process.env.INNO_SETUP_COMPILER,
  'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
  'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
  'C:\\Program Files (x86)\\Inno Setup 5\\ISCC.exe'
].filter(Boolean);

const iscc = candidates.find((p) => fs.existsSync(p));
if (!iscc) {
  console.error('ISCC.exe not found. Install Inno Setup 6 (https://jrsoftware.org/isdl.php)');
  console.error('or set INNO_SETUP_COMPILER to the full path of ISCC.exe.');
  process.exit(1);
}

const appDir = path.join(__dirname, '..', 'dist', 'win-unpacked');
if (!fs.existsSync(path.join(appDir, 'Secure Browser.exe'))) {
  console.error('dist\\win-unpacked\\Secure Browser.exe not found. Run `npm run dist:win` first.');
  process.exit(1);
}

console.log('Compiling with ' + iscc);
execFileSync(iscc, [path.join(__dirname, 'installer.iss')], { stdio: 'inherit' });
console.log('Installer written to dist\\installer');
