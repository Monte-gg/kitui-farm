'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const ADMIN_ROOT = __dirname;

const STATIC_FILES = new Map([
    ['/index.html', { file: 'index.html', type: 'text/html; charset=utf-8' }],
    ['/signin.html', { file: 'signin.html', type: 'text/html; charset=utf-8' }],
    ['/register.html', { file: 'register.html', type: 'text/html; charset=utf-8' }],
    ['/profile.html', { file: 'profile.html', type: 'text/html; charset=utf-8' }],
    ['/chat.html', { file: 'chat.html', type: 'text/html; charset=utf-8' }],
    ['/admin-api.js', { file: 'admin-api.js', type: 'application/javascript; charset=utf-8' }],
    ['/theme-init.js', { file: 'theme-init.js', type: 'application/javascript; charset=utf-8' }],
    ['/brand-theme.css', { file: 'brand-theme.css', type: 'text/css; charset=utf-8' }],
    ['/mobile-layout.css', { file: 'mobile-layout.css', type: 'text/css; charset=utf-8' }],
    ['/assets/kitui-farm-emblem.png', { file: path.join('assets', 'kitui-farm-emblem.png'), type: 'image/png' }]
]);

const REDIRECTS = new Map([
    ['/', '/index.html'],
    ['/admin.html', '/index.html'],
    ['/admin-signin.html', '/signin.html'],
    ['/admin-register.html', '/register.html'],
    ['/admin-profile.html', '/profile.html'],
    ['/admin-chat.html', '/chat.html'],
    ['/wallet-admin.html', '/index.html#wallet-approvals']
]);

function normalizeOrigin(value, fallback) {
    const raw = typeof value === 'string' ? value.trim() : '';
    if (!raw) return fallback;
    try {
        return new URL(raw).origin;
    } catch {
        return fallback;
    }
}

function createAdminServer(options = {}) {
    const defaultApiOrigin = process.env.NODE_ENV === 'production'
        ? 'https://kitui-farm.onrender.com'
        : 'http://127.0.0.1:3000';
    const apiOrigin = normalizeOrigin(options.apiOrigin ?? process.env.API_ORIGIN, defaultApiOrigin);
    const mainAppUrl = normalizeOrigin(options.mainAppUrl ?? process.env.MAIN_APP_URL, apiOrigin);

    const configScript = `window.KITUI_ADMIN_CONFIG = Object.freeze(${JSON.stringify({ apiOrigin, mainAppUrl })});\n`;

    return http.createServer((req, res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        res.setHeader('Cache-Control', 'no-store, private');

        if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
            res.end('Method not allowed.');
            return;
        }

        let pathname;
        try {
            pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
        } catch {
            res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Bad request.');
            return;
        }

        if (pathname === '/health') {
            const payload = JSON.stringify({ status: 'ok', app: 'kitui-farm-admin' });
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(req.method === 'HEAD' ? undefined : payload);
            return;
        }

        if (pathname === '/config.js') {
            res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
            res.end(req.method === 'HEAD' ? undefined : configScript);
            return;
        }

        const redirectTarget = REDIRECTS.get(pathname);
        if (redirectTarget) {
            res.writeHead(302, { Location: redirectTarget });
            res.end();
            return;
        }

        const entry = STATIC_FILES.get(pathname);
        if (!entry) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not found.');
            return;
        }

        const filePath = path.join(ADMIN_ROOT, entry.file);
        fs.readFile(filePath, (error, content) => {
            if (error) {
                res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('Could not load page.');
                return;
            }
            res.writeHead(200, { 'Content-Type': entry.type });
            res.end(req.method === 'HEAD' ? undefined : content);
        });
    });
}

if (require.main === module) {
    const server = createAdminServer();
    const port = Number(process.env.PORT) || 3001;
    const host = process.env.HOST || '127.0.0.1';
    server.listen(port, host, () => console.log(`Kitui Farm Admin Console running at http://${host}:${port}`));
}

module.exports = { createAdminServer };
