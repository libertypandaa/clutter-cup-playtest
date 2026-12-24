const asset = name => new URL(`./ui-assets/${name}.png`, import.meta.url).href;

const kits = [
  { value: 0, name: 'Тарелки', items: ['plate', 'plate', 'plate', 'plate'] },
  { value: 1, name: 'Одна сковорода', items: ['plate', 'plate', 'plate', 'pan'] },
  { value: 4, name: 'Четыре сковороды', items: ['pan', 'pan', 'pan', 'pan'] }
];

export function mountUI({ onTest, onStop, onPick }) {
  let stylesheet = document.querySelector('link[data-bench-ui]');
  if (!stylesheet) {
    stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = new URL('./ui.css', import.meta.url).href;
    stylesheet.dataset.benchUi = '';
    document.head.append(stylesheet);
  }
  const root = document.createElement('div');
  root.id = 'bench-ui';
  root.dataset.phase = 'garage';
  root.innerHTML = `
    <div class="bench-edge-light" aria-hidden="true"></div>
    <header class="bench-heading"><h1>Гараж</h1></header>
    <div class="bench-trial" hidden>
      <div class="bench-timer">
        <output class="bench-time" aria-label="Оставшееся время">10,0 с</output>
        <div class="bench-progress" role="progressbar" aria-label="Время испытания" aria-valuemin="0" aria-valuemax="10" aria-valuenow="0"><span></span></div>
      </div>
      <button type="button" class="bench-red bench-stop">Стоп</button>
    </div>
    <section class="bench-shelf" aria-label="Выбор колёс">
      <div class="bench-kits" role="group" aria-label="Комплектация">
        ${kits.map(({ value, name, items }) => `<button type="button" class="bench-kit" data-kit="${value}" aria-pressed="${value === 0}">
          <span class="bench-parts" aria-hidden="true">${items.map(item => `<img src="${asset(item)}" alt="" draggable="false">`).join('')}</span><span>${name}</span></button>`).join('')}
      </div>
      <button type="button" class="bench-red bench-start">Проверить</button>
    </section>`;
  document.body.append(root);

  const shelf = root.querySelector('.bench-shelf');
  const heading = root.querySelector('.bench-heading');
  const trial = root.querySelector('.bench-trial');
  const start = root.querySelector('.bench-start');
  const stop = root.querySelector('.bench-stop');
  const timer = root.querySelector('.bench-time');
  const progressbar = root.querySelector('.bench-progress');
  const meter = progressbar.querySelector('span');
  const options = [...root.querySelectorAll('.bench-kit')];
  let state = {phase: 'garage', kit: 0};

  start.addEventListener('click', () => { if (state.phase === 'garage') onTest(); });
  stop.addEventListener('click', () => { if (state.phase === 'test') onStop(); });
  options.forEach(button => button.addEventListener('click', () => {
    if (state.phase === 'garage') onPick(Number(button.dataset.kit));
  }));

  function update({ phase, elapsed = 0, progress = elapsed / 10, kit = 0, blend = 0 }) {
    const testing = phase === 'test';
    const changedPhase = state.phase !== phase;
    const changedKit = state.kit !== kit;
    const active = document.activeElement;
    state = { phase, kit };
    root.style.setProperty('--bench-blend', Math.max(0, Math.min(1, blend)));
    if (changedPhase) {
      root.dataset.phase = phase;
      shelf.hidden = heading.hidden = testing;
      trial.hidden = !testing;
    }
    if (changedKit) options.forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.kit) === kit)));
    const elapsedClamped = Math.max(0, Math.min(10, elapsed));
    const fraction = Math.max(0, Math.min(1, progress));
    const remaining = Math.ceil(Math.max(0, 10 - elapsedClamped) * 10 - 0.000001) / 10;
    const display = `${remaining.toFixed(1).replace('.', ',')} с`;
    if (timer.textContent !== display) timer.textContent = display;
    const ariaTime = String(Math.round(elapsedClamped * 10) / 10);
    if (progressbar.getAttribute('aria-valuenow') !== ariaTime) progressbar.setAttribute('aria-valuenow', ariaTime);
    meter.style.transform = `scaleX(${fraction})`;
    if (changedPhase && root.contains(active)) (testing ? stop : start).focus({preventScroll:true});
  }

  return { update, destroy() { root.remove(); } };
}
