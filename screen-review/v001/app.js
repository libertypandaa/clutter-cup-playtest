(() => {
  'use strict';

  const views = [...document.querySelectorAll('[data-view]')];
  if (!views.length) return;
  const prefix = 'clutter-cup:screen-060:';
  const routes = new Map(views.map(view => [view.id, view]));
  const wheels = ['front-left', 'front-right', 'rear-left', 'rear-right'];
  const initialBuild = Object.fromEntries([...wheels.map(slot => [slot, 'plate']), ['drive', 'mixer'], ['seat', 'pillow']]);
  const drives = ['mixer', 'chainsaw', 'kettle', 'hamster'];
  const canonical = id => String(id || '').replace(/^(item|chassis)[.:]/, '');
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const keys = { podium: 'podium', build: 'build', shop: 'shop' };
  let active, drag, blockedClick;
  let shopTap, lastShopTouch;
  const history = [];
  let build = { ...initialBuild, ...read(keys.build, {}) };
  let shop = read(keys.shop, { wallet: 300, bought: {} });
  const selected = new Map();
  const preview = new Map();
  const positions = new Map();
  const podiumShare = new Map();
  const spriteCenters = new Map();
  const projections = new Map();
  const modelModule = import('./runtime/models.js').catch(error => {
    console.warn('Модели витрины недоступны', error);
    return null;
  });

  function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem(prefix + key)) ?? fallback; }
    catch { return fallback; }
  }

  function write(key, data) {
    try { localStorage.setItem(prefix + key, JSON.stringify(data)); }
    catch { /* The open tab still works if storage is disabled. */ }
  }

  function notice(view, text) {
    const feedback = view.querySelector('[data-feedback]');
    if (feedback) {
      feedback.textContent = text;
      feedback.hidden = !text;
    }
  }

  function setText(root, selector, value) {
    const entry = root.querySelector(selector);
    if (entry) entry.textContent = value;
  }

  function itemName(button) {
    return button.dataset.name || button.querySelector('[data-name], [data-part-name], strong, span')?.textContent.trim()
      || button.querySelector('img')?.alt || button.getAttribute('aria-label') || button.textContent.trim();
  }

  function imageFor(button) {
    const image = button.querySelector('img');
    if (image) return image.currentSrc || image.src;
    const id = button.dataset.partId || button.dataset.itemId;
    return './assets/items/' + (id.includes('.') ? id : 'item.' + canonical(id)) + '.png';
  }

  function fit(id, slot) {
    if (slot === 'drive') return drives.includes(id);
    if (slot === 'seat') return id === 'pillow';
    return wheels.includes(slot) && !drives.includes(id) && id !== 'pillow' && !['plastic-basket', 'wood-crate', 'metal-toolbox', 'mystery-box'].includes(id);
  }

  function route() {
    const [name, search = ''] = location.hash.slice(1).split('?');
    return [routes.get(name) || routes.get('home-a') || views[0], new URLSearchParams(search)];
  }

  function refreshRoute() {
    if (drag) finishDrag(null, true);
    const [view, params] = route();
    active = view;
    views.forEach(entry => { entry.hidden = entry !== view; });
    document.documentElement.dataset.appReady = 'true';
    document.querySelectorAll('[data-route]').forEach(link => {
      const current = (link.dataset.route || link.hash || '').replace(/^#/, '') === view.id;
      if (current) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    if (view.dataset.screen === 'home') {
      if (!view.querySelector('[data-podium-share]')) {
        if (podiumControls.parentElement !== view.parentElement) view.parentElement.append(podiumControls);
        podiumControls.hidden = false;
      } else podiumControls.hidden = true;
      const shared = params.get('podium');
      if (shared && podiumShare.get(view) !== shared) {
        const coords = shared.split(',').map(Number);
        if (coords.length === 2 && coords.every(n => Number.isFinite(n) && Math.abs(n) <= 1)) {
          savePosition(view, coords);
          podiumShare.set(view, shared);
        }
      } else if (!shared) {
        podiumShare.delete(view);
      }
      placePodium(view);
    } else podiumControls.hidden = true;
    if (view.dataset.screen === 'shop') {
      const items = [...view.querySelectorAll('[data-item-id][data-action="preview"]')];
      const saved = items.find(button => canonical(button.dataset.itemId) === selected.get(view)?.id);
      if (saved || items[0]) showItem(view, saved || items[0]);
    } else {
      refreshBuild();
    }
    startRenderer(view);
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }

  function position(view) {
    if (!positions.has(view.id)) positions.set(view.id, read(keys.podium + ':' + view.id, [0, 0]));
    return positions.get(view.id);
  }

  function savePosition(view, coords) {
    positions.set(view.id, coords);
    write(keys.podium + ':' + view.id, coords);
  }

  function placePodium(view, coords = position(view)) {
    const podium = view.querySelector('[data-podium]');
    if (!podium) return;
    const bounds = view.getBoundingClientRect();
    podium.style.setProperty('--podium-x', coords[0] * bounds.width + 'px');
    podium.style.setProperty('--podium-y', coords[1] * bounds.height + 'px');
    const value = coords.map(n => n.toFixed(4)).join(',');
    setText(view, '[data-podium-coordinates]', value);
    podiumControls.querySelector('output').textContent = value;
  }

  function sharePodium(view) {
    const url = new URL(location.href);
    const value = position(view).map(number => number.toFixed(4)).join(',');
    url.hash = view.id + '?podium=' + value;
    navigator.clipboard?.writeText(url.href).then(
      () => notice(view, 'Ссылка на позицию скопирована. Координаты: ' + value),
      () => notice(view, 'Координаты подиума: ' + value)
    );
    if (!navigator.clipboard) notice(view, 'Координаты подиума: ' + value);
    podiumShare.set(view, value);
    window.history.replaceState(null, '', url);
  }

  function resetPodium(view) {
    savePosition(view, [0, 0]);
    placePodium(view);
    podiumShare.delete(view);
    if (location.hash.includes('?')) window.history.replaceState(null, '', '#' + view.id);
    notice(view, 'Позиция подиума сброшена.');
  }

  function mountSlot(el) { return el.dataset.mount; }

  function render(view) {
    const fallback = view.querySelector('[data-model-fallback]');
    const item = selected.get(view);
    if (fallback && item) {
      const image = fallback.matches('img') ? fallback : fallback.querySelector('img');
      if (image) { image.src = item.image; image.alt = item.name; }
    }
    preview.get(view)?.update(item?.id, build);
  }

  function refreshBuild() {
    views.forEach(view => {
      if (view.dataset.screen === 'shop') return;
      for (const mount of view.querySelectorAll('[data-mount]')) {
        const part = build[mountSlot(mount)];
        mount.dataset.installed = part || '';
        mount.classList.toggle('is-occupied', !!part);
      }
      for (const button of view.querySelectorAll('[data-part-id]')) {
        const count = Object.values(build).filter(id => id === canonical(button.dataset.partId)).length;
        button.dataset.installedCount = String(count);
        button.setAttribute('aria-pressed', String(count > 0));
        setText(button, '[data-installed-count], small', count ? '×' + count + ' уст.' : '');
      }
      view.querySelectorAll('button[data-action="undo"]').forEach(button => { button.disabled = !history.length; });
      if (!view.hidden) render(view);
    });
  }

  function changeBuild(view, button, slots) {
    const id = canonical(button.dataset.partId);
    if (!slots.length) { notice(view, 'Для этой детали нет совместимого крепления.'); return; }
    if (slots.every(slot => build[slot] === id)) {
      notice(view, itemName(button) + ' уже установлено.');
      return;
    }
    history.push({ ...build });
    if (history.length > 30) history.shift();
    build = { ...build, ...Object.fromEntries(slots.map(slot => [slot, id])) };
    write(keys.build, build);
    refreshBuild();
    notice(view, itemName(button) + ' · ' + (slots.length === 4 ? 'заменены все четыре колеса' : 'установлено'));
  }

  function showItem(view, button) {
    const id = canonical(button.dataset.itemId);
    const price = Number(button.dataset.price);
    const item = { id, price, image: imageFor(button), name: itemName(button) };
    selected.set(view, item);
    for (const entry of view.querySelectorAll('[data-action="preview"][data-item-id]')) {
      entry.setAttribute('aria-pressed', String(entry === button));
      entry.classList.toggle('is-selected', entry === button);
    }
    setText(view, '[data-item-name]', item.name);
    setText(view, '[data-item-price]', Number.isFinite(price) ? price.toLocaleString('ru-RU') + ' монет' : '—');
    paintWallet();
    render(view);
  }

  function paintWallet() {
    views.filter(view => view.dataset.screen === 'shop').forEach(view => {
      setText(view, '[data-wallet], [data-balance], [data-shop-balance]', shop.wallet.toLocaleString('ru-RU') + ' монет');
      const item = selected.get(view);
      if (item) setText(view, '[data-owned-count]', shop.bought[item.id] ?? 0);
    });
  }

  function buy(view) {
    const item = selected.get(view);
    if (!item || !Number.isFinite(item.price) || item.price <= 0) {
      notice(view, 'Выберите доступный товар.');
      return;
    }
    if (shop.wallet < item.price) { notice(view, 'Не хватает демонстрационных монет.'); return; }
    shop.wallet -= item.price;
    shop.bought[item.id] = (shop.bought[item.id] || 0) + 1;
    write(keys.shop, shop);
    paintWallet();
    notice(view, 'Демо-покупка: ' + item.name + ' · остаток ' + shop.wallet + ' монет.');
  }

  function beginShopTap(event) {
    if (!event.isPrimary || event.button !== 0) return;
    if (event.pointerType !== 'touch') {
      lastShopTouch = null;
      return;
    }
    const button = event.target.closest('button[data-action="buy"]');
    const view = button?.closest('[data-screen="shop"]');
    if (!button || button.disabled || view !== active || drag) return;
    shopTap = { id: event.pointerId, button, view, x: event.clientX, y: event.clientY, moved: false };
  }

  function moveShopTap(event) {
    if (shopTap?.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - shopTap.x, event.clientY - shopTap.y) >= 8) shopTap.moved = true;
  }

  function finishShopTap(event, canceled = false) {
    if (shopTap?.id !== event.pointerId) return;
    moveShopTap(event);
    const { button, view, moved } = shopTap;
    shopTap = null;
    lastShopTouch = { button, at: event.timeStamp };
    if (canceled || moved || active !== view || button.disabled) return;
    const release = document.elementFromPoint(event.clientX, event.clientY);
    if (button.contains(release)) buy(view);
  }

  function browse(view, delta) {
    const list = view.querySelector('[data-item-list]');
    if (!list) return;
    const horizontal = list.scrollWidth > list.clientWidth + 2;
    const distance = (horizontal ? list.clientWidth : list.clientHeight) * .75 * delta;
    list.scrollBy({ left: horizontal ? distance : 0, top: horizontal ? 0 : distance, behavior: 'smooth' });
  }

  function category(view, button) {
    const value = button.dataset.category || button.dataset.value || 'all';
    const list = view.querySelector('[data-item-list]');
    const buttons = [...(list?.querySelectorAll('[data-part-id], [data-item-id]') || [])];
    for (const control of view.querySelectorAll('[data-action="category"]')) {
      control.setAttribute('aria-pressed', String(control === button));
    }
    for (const entry of buttons) {
      const buckets = (entry.dataset.category || entry.dataset.itemCategory || entry.dataset.categories || '').split(/[ ,]+/);
      entry.hidden = value !== 'all' && !!buckets[0] && !buckets.includes(value);
    }
    if (list) list.scrollTop = list.scrollLeft = 0;
    if (view.dataset.screen === 'shop') {
      const visible = buttons.filter(entry => !entry.hidden);
      if (visible.length && !visible.some(entry => entry.getAttribute('aria-pressed') === 'true')) showItem(view, visible[0]);
    }
  }

  async function startRenderer(view) {
    const host = view.querySelector('[data-model-host]');
    const api = await modelModule;
    if (!api || !host || active !== view) return;
    if (!preview.has(view)) {
      const viewport = api.createPreview(host, view.dataset.screen, points => projectMounts(view, points));
      if (viewport) preview.set(view, viewport);
    }
    render(view);
  }

  function projectMounts(view, points) {
    projections.set(view, points);
    if (drag?.started && drag.view === view && drag.type === 'part') return;
    const layer = view.querySelector('[data-drop-layer]');
    if (!layer || view.hidden) return;
    const box = layer.parentElement.getBoundingClientRect();
    if (!box.width || !box.height) return;
    for (const mount of layer.querySelectorAll('[data-mount]')) {
      const point = points[mountSlot(mount)];
      if (!point) continue;
      mount.style.setProperty('--mount-x', (point.x - box.left) / box.width * 100 + '%');
      mount.style.setProperty('--mount-y', (point.y - box.top) / box.height * 100 + '%');
    }
  }

  function pointerDown(event) {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    blockedClick = 0;
    const element = event.target.closest('[data-move-handle], [data-part-id][data-action="equip"], [data-item-list]');
    const view = element?.closest('[data-view]');
    if (!view || view !== active) return;
    const type = element.matches('[data-move-handle]') ? 'move' : element.dataset.partId ? 'part' : 'scroll';
    if (type === 'scroll' && view.dataset.screen !== 'shop' && event.pointerType === 'touch') return;
    drag = {
      id: event.pointerId, element, view, type, x: event.clientX, y: event.clientY,
      coords: position(view).slice(), left: element.scrollLeft, top: element.scrollTop,
      stage: type === 'move' ? view.querySelector('[data-podium]').getBoundingClientRect() : null
    };
  }

  function ghostCenter(view, ghost, event) {
    const box = view.getBoundingClientRect();
    ghost.style.setProperty('--drag-x', event.clientX - box.left + 'px');
    ghost.style.setProperty('--drag-y', event.clientY - box.top + 'px');
    const image = ghost.querySelector('img');
    const visible = (image || ghost).getBoundingClientRect();
    if (!visible.width) return [event.clientX, event.clientY - 40];
    const center = image && spriteCenter(image);
    const scale = center ? Math.min(visible.width / image.naturalWidth, visible.height / image.naturalHeight) : 0;
    return [visible.left + visible.width / 2 + (center?.x || 0) * scale,
      visible.top + visible.height / 2 + (center?.y || 0) * scale];
  }

  function spriteCenter(image) {
    if (!image.complete || !image.naturalWidth) return null;
    if (spriteCenters.has(image.src)) return spriteCenters.get(image.src);
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 96 / Math.max(image.naturalWidth, image.naturalHeight));
    const width = canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, width, height);
    let center = null;
    try {
      const rgba = ctx.getImageData(0, 0, width, height).data;
      let left = width, right = 0, top = height, bottom = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (rgba[(y * width + x) * 4 + 3] < 32) continue;
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
      }
      if (left <= right) center = { x: (left + right + 1 - width) / (2 * scale), y: (top + bottom + 1 - height) / (2 * scale) };
    } catch { /* The image rectangle is sufficient when pixel reads are unavailable. */ }
    spriteCenters.set(image.src, center);
    return center;
  }

  function pointerMove(event) {
    if (!drag || drag.id !== event.pointerId) return;
    const { type, element, view } = drag;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.started && Math.hypot(dx, dy) < 8) return;
    if (!drag.started) {
      drag.started = true;
      element.setPointerCapture(event.pointerId);
    }
    if (type === 'scroll') {
      if (element.scrollWidth > element.clientWidth + 2) element.scrollLeft = drag.left - dx;
      if (element.scrollHeight > element.clientHeight + 2) element.scrollTop = drag.top - dy;
      event.preventDefault();
      return;
    }
    if (type === 'move') {
      const bounds = view.getBoundingClientRect();
      const guard = 9;
      const tray = view.querySelector('.home-actions')?.getBoundingClientRect();
      const right = tray && view.dataset.variant === 'a' ? tray.left : bounds.right;
      const bottom = tray && view.dataset.variant === 'b' ? tray.top : bounds.bottom;
      const limitX = [bounds.left + guard - drag.stage.left, Math.max(0, right - guard - drag.stage.right)];
      const limitY = [bounds.top + guard - drag.stage.top, Math.max(0, bottom - guard - drag.stage.bottom)];
      drag.current = [
        drag.coords[0] + clamp(dx, ...limitX) / bounds.width,
        drag.coords[1] + clamp(dy, ...limitY) / bounds.height
      ];
      placePodium(view, drag.current);
      event.preventDefault();
      return;
    }
    const ghost = view.querySelector('[data-drag-ghost]');
    const layer = view.querySelector('[data-drop-layer]');
    if (!ghost || !layer) return;
    const image = ghost.querySelector('img');
    if (ghost.hidden && image) image.src = imageFor(element);
    ghost.hidden = false;
    ghost.style.opacity = '.82';
    layer.classList.add('is-dragging');
    const [x, y] = ghostCenter(view, ghost, event);
    const candidates = [...layer.querySelectorAll('[data-mount]')];
    let nearest = null;
    let distance = 0;
    for (const mount of candidates) {
      const compatible = fit(canonical(element.dataset.partId), mountSlot(mount));
      mount.classList.toggle('is-compatible', compatible);
      const box = mount.getBoundingClientRect();
      const length = Math.hypot(x - box.left - box.width / 2, y - box.top - box.height / 2);
      if (compatible && length <= Math.max(32, box.width * .85) && (!nearest || length < distance)) {
        nearest = mount;
        distance = length;
      }
    }
    candidates.forEach(mount => mount.classList.toggle('is-nearest', mount === nearest));
    drag.nearest = nearest;
    event.preventDefault();
  }

  function finishDrag(event, canceled = false) {
    if (!drag || event && drag.id !== event.pointerId) return;
    const { view, element, type, started, current, nearest } = drag;
    drag = null;
    if (!started) return;
    if (event && element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
    blockedClick = performance.now() + 360;
    if (type === 'move') {
      if (!canceled && current) {
        savePosition(view, current);
        if (location.hash.includes('?')) window.history.replaceState(null, '', '#' + view.id);
        podiumShare.delete(view);
      }
      placePodium(view);
    }
    if (type === 'part') {
      const ghost = view.querySelector('[data-drag-ghost]');
      if (ghost) ghost.hidden = true;
      view.querySelector('[data-drop-layer]')?.classList.remove('is-dragging');
      view.querySelectorAll('[data-mount]').forEach(mount => mount.classList.remove('is-compatible', 'is-nearest'));
      if (!canceled && nearest) changeBuild(view, element, [mountSlot(nearest)]);
      if (projections.has(view)) projectMounts(view, projections.get(view));
    }
  }

  document.addEventListener('pointerdown', event => { beginShopTap(event); pointerDown(event); });
  document.addEventListener('pointermove', event => { moveShopTap(event); pointerMove(event); }, { passive: false });
  document.addEventListener('pointerup', event => { finishShopTap(event); finishDrag(event); });
  document.addEventListener('pointercancel', event => { finishShopTap(event, true); finishDrag(event, true); });
  document.addEventListener('click', event => {
    const control = event.target.closest('[data-action], [data-podium-reset], [data-podium-share], [data-list-step]');
    const view = control?.closest('[data-view]') || (control && podiumControls.contains(control) ? active : null);
    if (!view || active !== view) return;
    const action = control.dataset.action || (control.hasAttribute('data-podium-reset') ? 'podium-reset' :
      control.hasAttribute('data-podium-share') ? 'podium-share' : 'browse');
    // Chromium can omit the compatibility click after a swipe. Touch purchases
    // are completed by the pointer pair, so consume any matching click here.
    const legacyTouchClick = !event.pointerType && lastShopTouch?.button === control &&
      event.timeStamp - lastShopTouch.at < 400;
    if (action === 'buy' && view.dataset.screen === 'shop' && event.detail &&
        (event.pointerType === 'touch' || legacyTouchClick)) {
      event.preventDefault();
      return;
    }
    if (performance.now() < blockedClick && event.detail &&
        ['equip', 'preview', 'buy'].includes(action)) { event.preventDefault(); return; }
    const target = { garage: 'garage', shop: 'shop', back: control.hash?.slice(1).split('-')[0] || 'home' }[action];
    if (target) {
      event.preventDefault();
      location.hash = target + '-' + view.dataset.variant;
      return;
    }
    const actions = {
      equip: () => changeBuild(view, control, Object.keys(initialBuild).filter(slot => fit(canonical(control.dataset.partId), slot))),
      undo: () => {
        if (!history.length) return;
        build = history.pop();
        write(keys.build, build);
        refreshBuild();
        notice(view, 'Последняя замена отменена.');
      },
      category: () => category(view, control),
      preview: () => showItem(view, control),
      buy: () => buy(view),
      save: () => { write(keys.build, build); notice(view, 'Машина витрины сохранена на этом устройстве.'); },
      'podium-reset': () => resetPodium(view),
      'podium-share': () => sharePodium(view),
      'reset-podium': () => resetPodium(view),
      'share-podium': () => sharePodium(view),
      browse: () => browse(view, Number(control.dataset.listStep) || 1),
      prev: () => browse(view, -1),
      next: () => browse(view, 1),
      race: () => notice(view, 'Гонка доступна в игре. Здесь можно сравнить экраны и осмотреть машину.'),
      start: () => notice(view, 'Машина собрана. Заезд доступен в игре.'),
      achievements: () => notice(view, 'Достижения доступны в игре.'),
      settings: () => notice(view, 'Настройки доступны в игре.'),
      exit: () => notice(view, 'Чтобы закрыть витрину, закройте вкладку браузера.')
    };
    if (!actions[action]) return;
    event.preventDefault();
    actions[action]();
  });
  const podiumControls = document.createElement('div');
  podiumControls.className = 'review-switcher podium-controls';
  podiumControls.hidden = true;
  podiumControls.innerHTML = '<div class="route-group" role="group" aria-label="Положение подиума">'
    + '<span>Подиум</span><output aria-label="Координаты подиума"></output>'
    + '<button class="control" type="button" data-action="podium-share">Ссылка</button>'
    + '<button class="control" type="button" data-action="podium-reset">Сбросить</button></div>';
  window.history.scrollRestoration = 'manual';
  window.addEventListener('load', () => requestAnimationFrame(() => window.scrollTo(0, 0)), { once: true });
  for (const view of views) view.style.scrollMarginTop = '85px';
  for (const entry of document.querySelectorAll('[data-move-handle], [data-part-id][data-action="equip"], [data-screen="shop"] [data-item-list]')) {
    entry.style.touchAction = 'none';
  }
  window.addEventListener('hashchange', refreshRoute);
  window.addEventListener('resize', () => { if (active?.dataset.screen === 'home') placePodium(active); });
  refreshRoute();
})();
