const asset = key => new URL(`./ui-assets/${key}.png`, import.meta.url).href;

const drives = [
  ['hamster', 'Хомяк', 'hamster'],
  ['mixer', 'Миксер', 'mixer'],
  ['kettle', 'Чайник', 'kettle'],
  ['saw', 'Бензопила', 'chainsaw']
];

const icons = {
  pause: '<path d="M8 5v14M16 5v14"/>',
  resume: '<path d="M7 4l13 8L7 20z" fill="currentColor" stroke="none"/>',
  slow: '<path d="M4 17a8 8 0 1 1 16 0M12 13l4-5M12 17h.01"/>',
  rear: '<path d="M3 15v-5l4-4h10l4 4v5M6 15h12M7 18v2m10-2v2"/>',
  drive: '<circle cx="12" cy="12" r="5"/><path d="M12 2v4m10 6h-4m-6 10v-4M2 12h4"/>'
};
const icon = key => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[key]}</svg>`;

export function createUI({ root, onBody, onDrive, onPause, onSlow, onView }) {
  if (!document.querySelector('link[data-drive-ui]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('./ui.css', import.meta.url).href;
    link.dataset.driveUi = '';
    document.head.append(link);
  }
  root.classList.add('drive-ui');
  root.innerHTML = `
    <header class="drive-header">
      <div class="drive-sign"><img src="${asset('logo')}" alt="Clutter Cup" draggable="false"></div>
      <div class="body-picker" role="group" aria-label="Кузов"><button type="button" class="drive-tool" data-body="basket" aria-pressed="true">Корзина</button><button type="button" class="drive-tool" data-body="crate" aria-pressed="false">Ящик</button></div><div class="drive-view" role="group" aria-label="Ракурс камеры">
        <button type="button" class="drive-tool" data-view="rear" aria-pressed="true">${icon('rear')}<span>Сзади</span></button>
        <button type="button" class="drive-tool" data-view="side" aria-pressed="false"><span>Сбоку</span></button>
        <button type="button" class="drive-tool" data-view="quarter" aria-label="Три четверти" aria-pressed="false"><span>¾</span></button>
        <button type="button" class="drive-tool" data-view="drive" aria-pressed="false">${icon('drive')}<span>Привод</span></button>
      </div>
    </header>
    <div class="drive-dock">
      <div class="drive-options" role="group" aria-label="Выбор привода">
        ${drives.map(([key, title, filename]) => `<button type="button" class="drive-option" data-drive="${key}" aria-pressed="${key === 'hamster'}"><img src="${asset(filename)}" alt="" draggable="false"><span>${title}</span></button>`).join('')}
      </div>
      <div class="drive-transport" role="group" aria-label="Движение машины">
        <button type="button" class="drive-tool drive-pause">${icon('pause')}<span>Пауза</span></button>
        <button type="button" class="drive-tool drive-slow" aria-pressed="false">${icon('slow')}<span>Замедление</span></button>
      </div>
    </div>`;

  const choices = [...root.querySelectorAll('[data-drive]')];
  const bodies = [...root.querySelectorAll('[data-body]')];
  const views = [...root.querySelectorAll('[data-view]')];
  const pause = root.querySelector('.drive-pause');
  const slow = root.querySelector('.drive-slow');
  const selectors = [...bodies, ...choices, ...views]; const transport = [pause, slow];
  let last = {};
  bodies.forEach(button => button.addEventListener('click', () => onBody(button.dataset.body)));
  choices.forEach(button => button.addEventListener('click', () => onDrive(button.dataset.drive)));
  views.forEach(button => button.addEventListener('click', () => onView(button.dataset.view)));
  pause.addEventListener('click', () => onPause());
  slow.addEventListener('click', () => onSlow());

  function update({ body = 'basket', drive = 'hamster', running = true, rate = 1, view = 'rear', ready = true, preparation = false }) {
    if (last.body !== body) bodies.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.body === body)));
    if (last.drive !== drive) choices.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.drive === drive)));
    if (last.view !== view) views.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === view)));
    if (last.rate !== rate) slow.setAttribute('aria-pressed', String(rate < 1));
    if (last.running !== running) {
      pause.querySelector('svg').innerHTML = icons[running ? 'pause' : 'resume'];
      pause.querySelector('span').textContent = running ? 'Пауза' : 'Продолжить';
      pause.classList.toggle('is-paused', !running);
    }
    if (last.ready !== ready || last.preparation !== preparation) {
      selectors.forEach(button => { button.disabled = !ready && !preparation; }); transport.forEach(button => { button.disabled = !ready; });
      root.setAttribute('aria-busy', String(!ready));
    }
    last = { body, drive, running, rate, view, ready, preparation };
  }
  update({ ready: false });
  return { update };
}


