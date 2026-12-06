(function () {
  'use strict';

  if (/KituiFarmAndroidApp/i.test(navigator.userAgent || '') || window.KituiAndroid) return;

  var VERSION_KEY = 'kitui_farm_version';
  var CHECK_INTERVAL_MS = 90 * 1000;
  var loadedVersion = '';
  var pendingVersion = '';
  var banner = null;
  var checkInProgress = false;
  var reloading = false;
  var scriptUrl = document.currentScript && document.currentScript.src
    ? document.currentScript.src
    : new URL('update-notification.js', document.baseURI).href;
  var versionUrl = new URL('version.json', scriptUrl);

  function saveStoredVersion(version) {
    if (!version) return;
    try { localStorage.setItem(VERSION_KEY, version); }
    catch (_) { /* fail silently if storage is disabled */ }
  }

  function addStyles() {
    if (document.getElementById('kitui-update-styles')) return;
    var style = document.createElement('style');
    style.id = 'kitui-update-styles';
    style.textContent = [
      '.kitui-update-banner{position:fixed;top:max(10px,env(safe-area-inset-top));left:12px;right:12px;z-index:2147483000;box-sizing:border-box;width:auto;max-width:680px;margin:0 auto;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 15px;border:1px solid rgba(255,242,199,.24);border-radius:13px;background:#17472c;color:#fff2c7;box-shadow:0 8px 28px rgba(20,45,24,.28);font:600 14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif}',
      '.kitui-update-banner[hidden]{display:none !important}',
      '.kitui-update-banner__text{min-width:0;flex:1;margin:0}',
      '.kitui-update-banner__actions{display:flex;align-items:center;gap:8px;flex:0 0 auto}',
      '.kitui-update-banner__button{min-height:38px;padding:7px 14px;border:0;border-radius:9px;background:#fff2c7;color:#17472c;font:700 13px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif;white-space:nowrap;cursor:pointer}',
      '.kitui-update-banner__later{min-height:38px;padding:7px 12px;border:1px solid rgba(255,242,199,.38);border-radius:9px;background:transparent;color:#fff2c7;font:600 13px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif;white-space:nowrap;cursor:pointer}',
      '.kitui-update-banner__button:focus-visible,.kitui-update-banner__later:focus-visible{outline:3px solid #d77b20;outline-offset:2px}',
      '@media(max-width:520px){.kitui-update-banner{flex-direction:column;align-items:stretch;gap:9px;padding:12px}.kitui-update-banner__actions{justify-content:flex-end}}'
    ].join('\n');
    document.head.appendChild(style);
  }

  async function applyUpdate() {
    if (reloading) return;
    reloading = true;
    var nextVer = pendingVersion || String(Date.now());
    saveStoredVersion(nextVer);
    loadedVersion = nextVer;

    if (banner) {
      var updateBtn = banner.querySelector('.kitui-update-banner__button');
      if (updateBtn) {
        updateBtn.disabled = true;
        updateBtn.textContent = 'Updating…';
      }
    }

    try {
      if ('serviceWorker' in navigator) {
        var regs = await navigator.serviceWorker.getRegistrations();
        for (var i = 0; i < regs.length; i++) {
          if (regs[i].waiting) {
            regs[i].waiting.postMessage({ type: 'SKIP_WAITING' });
          }
        }
      }
    } catch (_) { /* fail silently */ }

    try {
      if ('caches' in window) {
        var keys = await caches.keys();
        await Promise.all(keys.map(function (key) { return caches.delete(key); }));
      }
    } catch (_) { /* fail silently */ }

    try {
      var destination = new URL(window.location.href);
      destination.searchParams.set('siteVersion', nextVer);
      window.location.replace(destination.href);
    } catch (_) {
      window.location.reload();
    }
  }

  function showBanner(version) {
    pendingVersion = version || pendingVersion || String(Date.now());
    if (!banner) {
      addStyles();
      banner = document.createElement('aside');
      banner.className = 'kitui-update-banner';
      banner.setAttribute('role', 'status');
      banner.setAttribute('aria-live', 'polite');
      banner.innerHTML =
        '<p class="kitui-update-banner__text">A new update for KITUI FARM is available.</p>' +
        '<div class="kitui-update-banner__actions">' +
          '<button class="kitui-update-banner__later" type="button">Later</button>' +
          '<button class="kitui-update-banner__button" type="button">Update Now</button>' +
        '</div>';
      banner.querySelector('.kitui-update-banner__button').addEventListener('click', applyUpdate);
      banner.querySelector('.kitui-update-banner__later').addEventListener('click', function () {
        banner.hidden = true;
      });
      if (document.body) {
        document.body.insertBefore(banner, document.body.firstChild);
      } else {
        document.addEventListener('DOMContentLoaded', function () {
          document.body.insertBefore(banner, document.body.firstChild);
        }, { once: true });
      }
    }
    banner.hidden = false;
  }

  async function checkVersion() {
    if (checkInProgress) return;
    checkInProgress = true;
    try {
      var requestUrl = new URL(versionUrl.href);
      requestUrl.searchParams.set('t', String(Date.now()));
      var response = await fetch(requestUrl.href, { cache: 'no-store' });
      if (!response.ok) return;
      var data = await response.json();
      var serverVersion = typeof data.version === 'string' ? data.version.trim() : '';
      if (!serverVersion) return;

      if (!loadedVersion) {
        loadedVersion = serverVersion;
        saveStoredVersion(serverVersion);
        return;
      }

      if (serverVersion !== loadedVersion) {
        showBanner(serverVersion);
      }
    } catch (_) {
      // Fail silently when offline or when version.json cannot be reached.
    } finally {
      checkInProgress = false;
    }
  }

  function watchServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    try {
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (!reloading) showBanner(pendingVersion || String(Date.now()));
      });
      navigator.serviceWorker.getRegistrations().then(function (regs) {
        regs.forEach(function (reg) {
          if (reg.waiting) showBanner(pendingVersion || String(Date.now()));
          reg.addEventListener('updatefound', function () {
            var installing = reg.installing;
            if (!installing) return;
            installing.addEventListener('statechange', function () {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                showBanner(pendingVersion || String(Date.now()));
              }
            });
          });
        });
      }).catch(function () {});
    } catch (_) { /* fail silently */ }
  }

  checkVersion();
  watchServiceWorker();
  window.setInterval(checkVersion, CHECK_INTERVAL_MS);
  window.addEventListener('pageshow', checkVersion);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') checkVersion();
  });
})();
