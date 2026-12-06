/* KITUI FARM 3D Tilt Engine, Global Theme Toggle & Unified Dashboard Shell */
(function () {
  'use strict';

  const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isTouchDevice = (window.matchMedia && (window.matchMedia('(hover: none)').matches || window.matchMedia('(pointer: coarse)').matches))
    || ('ontouchstart' in window && navigator.maxTouchPoints > 0);

  // 1. Subtle Mouse-Driven 3D Tilt + Radial Specular Sheen (Desktop only)
  function init3DTilt() {
    if (prefersReducedMotion || isTouchDevice) return;
    document.addEventListener('pointermove', (event) => {
      const card = event.target && event.target.closest ? event.target.closest('.kf-3d-card') : null;
      if (!card) return;
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      const rotateY = (x - 0.5) * 8;
      const rotateX = (0.5 - y) * 8;
      card.style.setProperty('--mx', `${Math.round(x * 100)}%`);
      card.style.setProperty('--my', `${Math.round(y * 100)}%`);
      card.style.transform = `perspective(1200px) rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg) translateY(-2px)`;
      card.classList.add('is-tilting');
    });
    document.addEventListener('pointerout', (event) => {
      const card = event.target && event.target.closest ? event.target.closest('.kf-3d-card') : null;
      if (!card || card.contains(event.relatedTarget)) return;
      card.style.transform = '';
      card.classList.remove('is-tilting');
    });
  }

  // 2. Global Dark / Light Theme Toggle Button Factory
  function createThemeToggleButton(withLabel) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kf-theme-toggle';
    btn.setAttribute('data-theme-toggle', '1');
    const isDark = document.documentElement.dataset.theme === 'dark';
    btn.setAttribute('aria-pressed', String(isDark));
    btn.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme');
    btn.innerHTML =
      '<svg class="icon-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>' +
      '<svg class="icon-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path></svg>' +
      (withLabel ? `<span data-theme-label>${isDark ? 'Light' : 'Dark'}</span>` : '');
    btn.addEventListener('click', () => {
      if (window.kituiTheme) window.kituiTheme.toggle();
    });
    return btn;
  }

  function wireExistingThemeToggles() {
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      if (btn.dataset.kfThemeWired) return;
      btn.dataset.kfThemeWired = '1';
      btn.addEventListener('click', () => {
        if (window.kituiTheme) window.kituiTheme.toggle();
      });
    });
  }

  // 3. Logged-In Dashboard Shell (buyer-dashboard.html & farmer-dashboard.html)
  //    Preserves 100% of existing DOM IDs, buttons, and event handlers by delegating clicks!
  function initDashboardShell() {
    const isApp = /KituiFarmAndroidApp/i.test(navigator.userAgent || '') || Boolean(window.KituiAndroid);
    if (isApp) return; // Android APK uses app-shell.js
    const page = window.location.pathname.split('/').pop() || '';
    if (!['buyer-dashboard.html', 'farmer-dashboard.html'].includes(page)) return;

    let session = null;
    try {
      session = JSON.parse(sessionStorage.getItem('kituiFarmSession') || localStorage.getItem('kituiFarmSession') || 'null');
    } catch (_) {}
    if (!session || !session.userId) return;

    document.body.classList.add('kf-has-dash-shell');
    const isFarmer = page === 'farmer-dashboard.html' || session.role === 'farmer';
    const profileHref = `profile.html?accountId=${encodeURIComponent(session.userId)}`;
    const initials = String(session.name || 'KF').trim().split(/\s+/).slice(0, 2).map(p => p[0] || '').join('').toUpperCase() || 'KF';

    // Inject theme toggle into topbar if not present
    const topbarInner = document.querySelector('.topbar-inner, .header-bar, header > div');
    if (topbarInner && !topbarInner.querySelector('[data-theme-toggle]')) {
      const toggle = createThemeToggleButton(false);
      topbarInner.appendChild(toggle);
    }

    // Add 3D tilt class to cards/metrics without altering existing classes
    document.querySelectorAll('.metric, .card, .product-card').forEach(el => el.classList.add('kf-3d-card'));

    // Desktop Left Sidebar
    const sidebar = document.createElement('aside');
    sidebar.className = 'kf-dash-sidebar';
    sidebar.setAttribute('aria-label', 'KITUI FARM navigation');
    sidebar.innerHTML = `
      <a class="kf-dash-brand" href="${isFarmer ? 'farmer-dashboard.html' : 'buyer-dashboard.html'}">
        <img src="assets/kitui-farm-emblem.png" alt="KITUI FARM">
        <span>KITUI FARM</span>
      </a>
      <a class="kf-dash-profile-btn" href="${profileHref}">
        <span class="kf-dash-avatar" id="kfSideAvatar">${initials}</span>
        <span class="kf-dash-profile-meta">
          <strong>${String(session.name || 'My Profile').replace(/</g, '&lt;')}</strong>
          <span>My profile · ${isFarmer ? 'Farmer' : 'Customer'}</span>
        </span>
      </a>
      <nav class="kf-side-nav">
        <a class="kf-side-item ${!isFarmer ? 'active' : ''}" href="buyer-dashboard.html"><span>🌾 Farm Marketplace</span></a>
        ${!isFarmer ? '<button class="kf-side-item" type="button" data-kf-action="cart"><span>🛒 Cart</span><span class="kf-side-badge" id="kfSideCartBadge">0</span></button>' : ''}
        <a class="kf-side-item" href="${isFarmer ? '#orders' : '#ordersSection'}" data-kf-action="orders"><span>📦 Orders</span></a>
        ${isFarmer ? '<a class="kf-side-item active" href="farmer-dashboard.html"><span>🚜 My Farmer Store</span></a>' : ''}
        ${!isFarmer ? '<button class="kf-side-item" type="button" data-kf-action="wishlist"><span>❤️ Wishlist</span><span class="kf-side-badge" id="kfSideWishBadge">0</span></button>' : ''}
        <a class="kf-side-item" href="receipts.html"><span>🧾 My receipts</span></a>
        <a class="kf-side-item" href="chat.html"><span>💬 Messages</span></a>
        <a class="kf-side-item" href="wallet.html"><span>💼 Wallet</span></a>
        <a class="kf-side-item" href="notifications.html"><span>🔔 Notifications</span></a>
        <a class="kf-side-item" href="settings.html"><span>⚙️ Settings</span></a>
        <a class="kf-side-item" href="about-us.html"><span>ℹ️ About KITUI FARM</span></a>
        <a class="kf-side-item" href="customer-service.html"><span>📞 Customer service</span></a>
      </nav>
      <div class="kf-side-footer">
        <button class="kf-side-item danger" type="button" data-kf-action="logout"><span>🚪 Log out</span></button>
      </div>
    `;
    const sideFooter = sidebar.querySelector('.kf-side-footer');
    sideFooter.insertBefore(createThemeToggleButton(true), sideFooter.firstChild);
    document.body.appendChild(sidebar);

    // Mobile 5-Tab Bottom Bar
    const bottomNav = document.createElement('nav');
    bottomNav.className = 'kf-mobile-bottom-nav';
    bottomNav.setAttribute('aria-label', 'Mobile navigation');
    bottomNav.innerHTML = `
      <a class="kf-bottom-tab ${!isFarmer ? 'active' : ''}" href="buyer-dashboard.html">
        <svg viewBox="0 0 24 24"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>
        <span>Market</span>
      </a>
      <button class="kf-bottom-tab" type="button" data-kf-action="${isFarmer ? 'store' : 'cart'}">
        <svg viewBox="0 0 24 24"><circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path></svg>
        <span>${isFarmer ? 'Store' : 'Cart'}</span>
        ${!isFarmer ? '<span class="kf-bottom-badge" id="kfMobileCartBadge" hidden>0</span>' : ''}
      </button>
      <button class="kf-bottom-tab" type="button" data-kf-action="orders">
        <svg viewBox="0 0 24 24"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path></svg>
        <span>Orders</span>
      </button>
      <a class="kf-bottom-tab" href="chat.html">
        <svg viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>
        <span>Messages</span>
      </a>
      <button class="kf-bottom-tab" type="button" id="kfOpenProfileDrawer">
        <svg viewBox="0 0 24 24"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
        <span>Profile</span>
      </button>
    `;
    document.body.appendChild(bottomNav);

    // Slide-Up Profile & More Drawer
    const backdrop = document.createElement('div');
    backdrop.className = 'kf-profile-drawer-backdrop';
    backdrop.hidden = true;
    const drawer = document.createElement('aside');
    drawer.className = 'kf-profile-drawer';
    drawer.setAttribute('aria-label', 'Profile and more options');
    drawer.hidden = true;
    drawer.innerHTML = `
      <div class="kf-drawer-handle" aria-hidden="true"></div>
      <div class="kf-drawer-list">
        <a class="kf-drawer-link" href="${profileHref}"><span>👤 My profile</span><span>→</span></a>
        ${isFarmer ? '<a class="kf-drawer-link" href="farmer-dashboard.html"><span>🚜 My Farmer Store</span><span>→</span></a>' : ''}
        ${!isFarmer ? '<button class="kf-drawer-link" type="button" data-kf-action="wishlist"><span>❤️ Wishlist</span><span id="kfDrawerWishBadge">0</span></button>' : ''}
        <a class="kf-drawer-link" href="receipts.html"><span>🧾 My receipts</span><span>→</span></a>
        <a class="kf-drawer-link" href="chat.html"><span>💬 Messages</span><span>→</span></a>
        <a class="kf-drawer-link" href="wallet.html"><span>💼 Wallet</span><span>→</span></a>
        <a class="kf-drawer-link" href="notifications.html"><span>🔔 Notifications</span><span>→</span></a>
        <a class="kf-drawer-link" href="settings.html"><span>⚙️ Settings</span><span>→</span></a>
        <a class="kf-drawer-link" href="about-us.html"><span>ℹ️ About KITUI FARM</span><span>→</span></a>
        <a class="kf-drawer-link" href="customer-service.html"><span>📞 Customer service</span><span>→</span></a>
        <button class="kf-drawer-link danger" type="button" data-kf-action="logout"><span>🚪 Log out</span></button>
      </div>
    `;
    document.body.append(backdrop, drawer);

    const setDrawerOpen = (open) => {
      backdrop.hidden = !open;
      drawer.hidden = !open;
    };
    document.getElementById('kfOpenProfileDrawer')?.addEventListener('click', () => setDrawerOpen(drawer.hidden));
    backdrop.addEventListener('click', () => setDrawerOpen(false));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !drawer.hidden) setDrawerOpen(false); });

    // Delegate sidebar & drawer actions to existing dashboard buttons/sections
    function handleAction(action) {
      setDrawerOpen(false);
      if (action === 'logout') {
        const existingLogout = document.getElementById('logoutButton');
        if (existingLogout) existingLogout.click();
        else window.location.replace('login.html?loggedOut=1');
      } else if (action === 'cart') {
        const cartBtn = document.getElementById('cartButton') || document.querySelector('[data-open-cart]');
        if (cartBtn) cartBtn.click();
      } else if (action === 'wishlist') {
        const wishBtn = document.getElementById('wishlistFilterButton') || document.querySelector('[data-filter="wishlist"]');
        if (wishBtn) wishBtn.click();
      } else if (action === 'orders') {
        const ordersEl = document.getElementById('orders') || document.getElementById('ordersSection') || document.getElementById('farmerOrdersTitle');
        if (ordersEl) ordersEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (action === 'store') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }

    [sidebar, bottomNav, drawer].forEach(root => {
      root.addEventListener('click', (event) => {
        const target = event.target.closest('[data-kf-action]');
        if (!target) return;
        event.preventDefault();
        handleAction(target.dataset.kfAction);
      });
    });

    // Live sync cart & wishlist badge counts from existing DOM elements
    function syncBadges() {
      const cartCountEl = document.getElementById('cartCount');
      const cartNum = cartCountEl ? (cartCountEl.textContent.trim() || '0') : '0';
      const sideCart = document.getElementById('kfSideCartBadge');
      const mobCart = document.getElementById('kfMobileCartBadge');
      if (sideCart) sideCart.textContent = cartNum;
      if (mobCart) {
        mobCart.textContent = cartNum;
        mobCart.hidden = cartNum === '0' || cartNum === '';
      }
      const wishCountEl = document.getElementById('wishlistCount');
      const wishNum = wishCountEl ? (wishCountEl.textContent.trim() || '0') : '0';
      const sideWish = document.getElementById('kfSideWishBadge');
      const drawWish = document.getElementById('kfDrawerWishBadge');
      if (sideWish) sideWish.textContent = wishNum;
      if (drawWish) drawWish.textContent = wishNum;
    }
    syncBadges();
    window.setInterval(syncBadges, 1500);
  }

  document.addEventListener('DOMContentLoaded', () => {
    init3DTilt();
    wireExistingThemeToggles();
    initDashboardShell();
  });
})();
