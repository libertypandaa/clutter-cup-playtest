(() => {
  'use strict';

  const home = document.querySelector('.home');
  const panel = document.querySelector('#menu-panel');
  const defaults = { volume: 100, music: 70, effects: 85, voices: 90, vibration: true, difficulty: 'Обычная' };
  const storageKey = 'clutter-cup.menu-preview.settings';
  const kitNames = ['Корзина с миксером', 'Ящик с бензопилой', 'Кузов с чайником', 'Ящик с хомяком'];
  const modeNames = { campaign: 'Кампания', free: 'Свободный заезд', equal: 'Равный старт' };
  const levels = { volume: 'Громкость', music: 'Музыка', effects: 'Эффекты', voices: 'Голоса' };
  const difficulties = ['Лёгкая', 'Обычная', 'Высокая', 'Эксперт'];
  const routes = new Set(['race', 'garage', ...Object.keys(modeNames), 'settings', 'ready', 'unavailable', 'exit', 'stopped']);

  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(storageKey)) ?? {}; } catch { /* file access may be restricted */ }
  const settings = { ...defaults };
  for (const key of Object.keys(levels)) {
    if (Number.isFinite(saved[key])) settings[key] = Math.min(100, Math.max(0, saved[key]));
  }
  if (typeof saved.vibration === 'boolean') settings.vibration = saved.vibration;
  if (difficulties.includes(saved.difficulty)) settings.difficulty = saved.difficulty;

  let openedBy;
  let selectedKit = 0;
  let guard = false;

  const action = (label, route, style = 'secondary') =>
    `<button class="action ${style}" type="button" data-route="${route}">${label}</button>`;
  const backButton = label => `<button type="button" class="tool" data-back>${label}</button>`;
  const footer = (...buttons) => `<div class="panel-foot">${buttons.join('')}</div>`;

  function settingsControls() {
    const sliders = Object.entries(levels).map(([key, title]) =>
      `<div class="level"><label for="setting-${key}">${title}</label><input id="setting-${key}" type="range" name="${key}" min="0" max="100" step="5" value="${settings[key]}"><output data-value="${key}">${settings[key]}%</output></div>`);
    return `<div class="settings-grid"><div>${sliders.join('')}</div><div>
      <label class="vibration"><input type="checkbox" name="vibration" ${settings.vibration ? 'checked' : ''}>Вибрация</label>
      <div class="difficulty"><label for="difficulty">Сложность</label><select id="difficulty" name="difficulty">${difficulties.map(label => `<option${label === settings.difficulty ? ' selected' : ''}>${label}</option>`).join('')}</select></div>
      </div></div>${footer(backButton('Готово'))}`;
  }

  function garageControls(route) {
    if (route === 'free') {
      const options = kitNames.map((kit, index) => `<option value="${index}"${index === selectedKit ? ' selected' : ''}>${kit}</option>`);
      return `<div class="garage-card"><img data-kit-art src="media/kit-${selectedKit + 1}.webp" alt=""><strong data-kit-title>${kitNames[selectedKit]}</strong></div>
        <div class="free-options"><div class="free-kit"><label for="kit">Машина</label><select id="kit" class="kit-select" name="kit">${options.join('')}</select></div>
        <label class="guard-control"><input type="checkbox" name="guard" ${guard ? 'checked' : ''}>Защита</label></div>${footer(action('На старт', 'ready', 'primary'))}`;
    }
    const detail = route === 'equal' ? 'Временная сборка' : 'Твоя сборка';
    return `<div class="garage-card"><img src="media/podium.webp" alt=""><div><strong>${detail}</strong><p class="panel-note">Корзинка</p></div></div>${footer(action('На старт', 'ready', 'primary'))}`;
  }

  function makeContent(route, mode) {
    switch (route) {
      case 'race':
        return ['Гонка', `<div class="panel-actions">${Object.entries(modeNames).map(([key, name], index) => action(name, key, index === 0 ? 'primary' : 'secondary')).join('')}</div>`];
      case 'garage':
      case 'campaign':
      case 'equal':
      case 'free':
        return [route === 'garage' || route === 'campaign' ? 'Мастерская' : modeNames[route], garageControls(route)];
      case 'settings':
        return ['Настройки', settingsControls()];
      case 'ready':
        return ['Семейный завтрак', `<img class="ready-picture" src="media/kitchen.webp" alt="Трасса на кухне"><p class="panel-note">${modeNames[mode] ?? modeNames.campaign}</p>${footer(action('Поехали', 'unavailable', 'primary'))}`];
      case 'unavailable':
        return ['Гонка', `<p class="panel-note">Заезд можно запустить в игре.</p>${footer(action('В главное меню', 'home', 'primary'))}`];
      case 'exit':
        return ['Выйти из Clutter Cup?', footer(backButton('Остаться'), action('Выйти', 'stopped', 'primary'))];
      case 'stopped':
        return ['Игра остановлена', footer(action('Вернуться к игре', 'home', 'primary'))];
      default:
        return null;
    }
  }

  function currentRoute() {
    const [route, mode] = location.hash.slice(1).split('/');
    return { route: routes.has(route) ? route : 'home', mode: Object.hasOwn(modeNames, mode) ? mode : 'campaign' };
  }

  function render() {
    const { route, mode } = currentRoute();
    const content = makeContent(route, mode);
    if (!content) {
      if (panel.open) panel.close();
      if (openedBy?.isConnected) openedBy.focus();
      return;
    }
    const [title, body] = content;
    const showBack = route !== 'stopped' && route !== 'exit' && route !== 'settings';
    panel.innerHTML = `<header class="panel-head"><h2 id="panel-title" tabindex="-1">${title}</h2>${showBack ? backButton('Назад') : ''}</header>${body}`;
    if (!panel.open) panel.showModal();
    panel.scrollTop = 0;
    panel.querySelector('h2').focus({ preventScroll: true });
  }

  function go(route, from) {
    const here = currentRoute();
    const mode = Object.hasOwn(modeNames, here.route) ? here.route : here.mode;
    const hash = route === 'home' ? '' : `#${route}${route === 'ready' || route === 'unavailable' ? `/${mode}` : ''}`;
    if (here.route === 'home') openedBy = from;
    if (route === 'home') {
      const menuDepth = history.state?.menuDepth;
      if (menuDepth > 0) { history.go(-menuDepth); return; }
      history.replaceState(null, '', location.href.split('#')[0]);
    } else {
      const menuDepth = (history.state?.menuDepth ?? 0) + 1;
      history.pushState({ menuDepth }, '', hash);
    }
    render();
  }

  function back() {
    if (history.state?.menuDepth > 0) { history.back(); return; }
    go('home');
  }

  for (const area of [home, panel]) {
    area.addEventListener('click', event => {
      const target = event.target.closest('button[data-route], button[data-back]');
      if (!target) return;
      if (target.hasAttribute('data-back')) back();
      else go(target.dataset.route, target);
    });
  }
  panel.addEventListener('cancel', event => { event.preventDefault(); back(); });
  panel.addEventListener('input', event => {
    const control = event.target;
    const key = control.name;
    if (key === 'kit') {
      selectedKit = Number(control.value);
      panel.querySelector('[data-kit-art]').src = `media/kit-${selectedKit + 1}.webp`;
      panel.querySelector('[data-kit-title]').textContent = kitNames[selectedKit];
      return;
    }
    if (key === 'guard') { guard = control.checked; return; }
    if (!Object.hasOwn(settings, key)) return;
    settings[key] = control.type === 'checkbox' ? control.checked : control.type === 'range' ? control.valueAsNumber : control.value;
    const output = panel.querySelector(`[data-value="${key}"]`);
    if (output) output.value = `${settings[key]}%`;
    try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch { /* still retained for this page */ }
  });

  window.addEventListener('popstate', render);
  render();
})();
