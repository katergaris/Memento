'use strict';
// Toglie dalla build i plugin che il canale non usa, prima di "npx cap add":
// la versione GitHub non ha Google Drive (plugin SocialLogin). Si lancia solo
// in GitHub Actions, dopo "npm ci": cambia package.json della copia di lavoro.
const fs = require('fs');
const path = require('path');

const APP = path.join(__dirname, '..');
const { canale } = require('../canale.json');
const via = canale === 'play' ? [] : ['@capgo/capacitor-social-login'];

const pkgPath = path.join(APP, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
for (const dep of via) {
  delete pkg.dependencies[dep];
  fs.rmSync(path.join(APP, 'node_modules', dep), { recursive: true, force: true });
}
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
console.log(`canale ${canale}: tolti ${via.length ? via.join(', ') : 'nessun plugin'}`);
