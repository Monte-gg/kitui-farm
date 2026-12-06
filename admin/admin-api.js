// Dedicated API bridge for the standalone KITUI FARM Admin Console app.
// Routes /api/* requests to the configured Kitui Farm API origin and attaches
// the isolated admin bearer token without sharing storage with the main app.
(function () {
  'use strict';

  var config = window.KITUI_ADMIN_CONFIG || {};
  var host = location.hostname;
  var isLocal = host === 'localhost' || host === '127.0.0.1' || host === '';
  var defaultOrigin = isLocal ? 'http://127.0.0.1:3000' : 'https://kitui-farm.onrender.com';
  var apiOrigin = (typeof config.apiOrigin === 'string' && config.apiOrigin.trim())
    ? config.apiOrigin.trim().replace(/\/+$/, '')
    : defaultOrigin;
  var mainAppUrl = (typeof config.mainAppUrl === 'string' && config.mainAppUrl.trim())
    ? config.mainAppUrl.trim().replace(/\/+$/, '')
    : apiOrigin;

  var TOKEN_KEY = 'kituiAdminToken';
  var SESSION_KEY = 'kituiAdminSession';

  window.KITUI_ADMIN_API_BASE = apiOrigin;
  window.KITUI_MAIN_APP_URL = mainAppUrl;
  window.KITUI_ADMIN_TOKEN_KEY = TOKEN_KEY;
  window.KITUI_ADMIN_SESSION_KEY = SESSION_KEY;

  window.getAdminToken = function () {
    try { return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || ''; } catch (error) { return ''; }
  };
  window.setAdminSession = function (token, user) {
    try {
      if (token) {
        sessionStorage.setItem(TOKEN_KEY, token);
        localStorage.setItem(TOKEN_KEY, token);
      }
      if (user) {
        var session = JSON.stringify({
          userId: user.id,
          name: user.name,
          email: user.email,
          phone: user.phone,
          role: user.role,
          location: user.location || ''
        });
        sessionStorage.setItem(SESSION_KEY, session);
        localStorage.setItem(SESSION_KEY, session);
      }
    } catch (error) { /* ignore storage errors */ }
  };
  window.clearAdminSession = function () {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(SESSION_KEY);
    } catch (error) { /* ignore storage errors */ }
  };

  var originalFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    init = init ? Object.assign({}, init) : {};
    var url = typeof input === 'string' ? input : ((input && input.url) || '');
    if (url.indexOf('/api/') === 0 || url.indexOf('api/') === 0) {
      var apiPath = url.charAt(0) === '/' ? url : '/' + url;
      input = apiOrigin + apiPath;
      init.credentials = 'omit';
      var headers = new Headers(init.headers || {});
      var token = window.getAdminToken();
      if (token) headers.set('Authorization', 'Bearer ' + token);
      init.headers = headers;
    }
    return originalFetch(input, init);
  };
})();
