'use strict';

const fs = require('node:fs');
const path = require('node:path');

const versionPath = path.resolve(__dirname, '..', 'version.json');
let existing = {};
try {
    const raw = fs.readFileSync(versionPath, 'utf8').replace(/^---[\s\S]*?---\s*/, '');
    existing = JSON.parse(raw);
} catch {
    existing = {};
}

const now = new Date();
const next = {
    version: `1.0.${Date.now()}`,
    updatedAt: now.toISOString(),
    appVersion: existing.appVersion || '1.0.7',
    apkUrl: existing.apkUrl || 'https://github.com/Monte-gg/kitui-farm/releases/download/v1.0.7/kitui-farm-android-v1.0.7.apk'
};

fs.writeFileSync(versionPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
console.log(`Updated version.json -> ${next.version} (${next.updatedAt})`);
