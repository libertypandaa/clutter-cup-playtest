import * as Three from './vendor/three.module.min.js';
import { GLTFLoader } from './vendor/addons/loaders/GLTFLoader.js';

const directory = new URL('./models/', import.meta.url);
const loader = new GLTFLoader();
const models = new Map();
const sources = {
  'plastic-basket': ['K01', /^001$/], pillow: ['seat'], driver: ['K01', /^016\//],
  plate: ['K01', /^FrontHubLeft\//], mixer: ['K01', /^007\//],
  axles: ['K01', /^Fixed chassis brackets and axles$/],
  board: ['board'], colander: ['colander'], lid: ['lid'], mug: ['mug'], pan: ['pan'],
  spool: ['spool'], toaster: ['toaster'], 'wood-cube': ['wood-cube'], yoyo: ['yoyo'],
  'wood-crate': ['K02', /^008-long\//], chainsaw: ['K02', /^009\//],
  tape: ['K02', /^FrontHubLeft\//],
  'metal-toolbox': ['K03', /^011\//], kettle: ['K03', /^012\//],
  hamster: ['K04', /^014\//]
};
const baseParts = ['plastic-basket', 'driver', 'pillow', 'axles'];
const attachment = {
  'front-left': [-.95, .43, .74], 'front-right': [.95, .43, .74],
  'rear-left': [-.95, .43, -.74], 'rear-right': [.95, .43, -.74],
  drive: [0, .99, -.54], seat: [0, .79, .30]
};
const defaultSize = 1.95;
const files = new Map();
const textures = new Three.TextureLoader();
async function originalTexture(name) {
  const texture = await textures.loadAsync(new URL(name + '.png', directory).href);
  texture.colorSpace = Three.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
const ceramic = new Three.MeshStandardMaterial({ roughness: .55 });
const finishTextures = originalTexture('ceramic').then(motif => {
  ceramic.map = motif;
});
function podiumModel() {
  if (!files.has('podium')) {
    files.set('podium', loader.loadAsync(new URL('../assets/podium.glb', import.meta.url).href));
  }
  return files.get('podium');
}

function decoratePlate(mesh) {
  if (!mesh.name.includes('Concave')) return;
  const geometry = mesh.geometry.clone();
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const indices = geometry.index;
  if (!indices || !normals) return;
  geometry.computeBoundingBox();
  const center = geometry.boundingBox.getCenter(new Three.Vector3());
  const range = geometry.boundingBox.getSize(new Three.Vector3());
  const uv = [];
  for (let i = 0; i < positions.count; i++) {
    uv.push(.5 - (positions.getZ(i) - center.z) / range.z, .5 + (positions.getY(i) - center.y) / range.y);
  }
  const standard = [], outward = [];
  for (let i = 0; i < indices.count; i += 3) {
    const a = indices.getX(i), b = indices.getX(i + 1), c = indices.getX(i + 2);
    const facesOut = normals.getX(a) + normals.getX(b) + normals.getX(c) < -.6;
    (facesOut ? outward : standard).push(a, b, c);
  }
  geometry.setAttribute('uv', new Three.Float32BufferAttribute(uv, 2));
  geometry.setIndex([...standard, ...outward]);
  geometry.clearGroups();
  geometry.addGroup(0, standard.length, 0);
  geometry.addGroup(standard.length, outward.length, 1);
  mesh.geometry = geometry;
  mesh.material = [mesh.material, ceramic];
}

async function source(id) {
  if (!models.has(id)) {
    const entry = sources[id];
    if (!entry) return null;
    const [file, subset] = entry;
    if (!files.has(file)) files.set(file, loader.loadAsync(new URL(file + '.glb', directory).href));
    models.set(id, files.get(file).then(({ scene }) => {
      if (!subset) return scene;
      const group = new Three.Group();
      scene.updateMatrixWorld(true);
      scene.traverse(node => {
        if (!node.isMesh || !subset.test(node.userData.name || node.name)) return;
        const mesh = node.clone(false);
        mesh.matrix.copy(node.matrixWorld);
        mesh.matrixAutoUpdate = false;
        if (id === 'plate') decoratePlate(mesh);
        group.add(mesh);
      });
      return group.children.length ? group : null;
    }));
  }
  return models.get(id);
}

function centered(model) {
  const child = model.clone(true);
  const box = new Three.Box3().setFromObject(child);
  const group = new Three.Group();
  child.position.sub(box.getCenter(new Three.Vector3()));
  group.add(child);
  return { group, size: box.getSize(new Three.Vector3()) };
}

function carPart(model, slot, id) {
  const { group, size } = centered(model);
  let scale = 1;
  if (slot === 'drive') {
    if (id !== 'mixer') scale = .64 / Math.max(size.x, size.y, size.z);
    group.rotation.y = Math.PI;
  }
  if (slot.includes('-')) {
    scale = id === 'plate' ? 1 : .70 / Math.max(size.y, id === 'pan' ? .70 : size.z);
    if (id === 'plate' ? slot.endsWith('right') : slot.endsWith('left')) group.rotation.y = Math.PI;
  }
  group.scale.setScalar(scale);
  group.position.fromArray(attachment[slot]);
  return group;
}

export function createPreview(host, screen, onProject) {
  let renderer;
  try { renderer = new Three.WebGLRenderer({ antialias: false, alpha: true }); }
  catch { return null; }
  const shop = screen === 'shop';
  const canvas = renderer.domElement;
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none';
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Объёмная модель. Потяните или нажмите клавиши со стрелками, чтобы повернуть.');
  host.append(canvas);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = Three.SRGBColorSpace;
  renderer.toneMapping = Three.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.22;

  const scene = new Three.Scene();
  const camera = new Three.PerspectiveCamera(31, 1, .025, 45);
  const pivot = new Three.Group();
  scene.add(pivot, new Three.HemisphereLight(0xfff6e3, 0xac9b8f, 2.0));
  let stand;
  for (const [position, color, intensity] of [
    [[3, 6, 4], 0xffead1, 2.5], [[-3, 2, -4], 0xd2e1ff, 1.6], [[0, 0, 4], 0xffffff, .65]
  ]) {
    const light = new Three.DirectionalLight(color, intensity);
    light.position.fromArray(position);
    scene.add(light);
  }
  const fitSize = host.closest('[data-view]')?.dataset.variant === 'b' ? 2.12 : defaultSize;
  let yaw = shop ? .44 : .63, pitch = shop ? .24 : .28;
  let modelKey = '', request = 0, animation = 0;
  let pointer, ready = false;

  function draw() {
    animation = 0;
    const bounds = host.getBoundingClientRect();
    if (!bounds.width || !bounds.height || !ready) return;
    camera.aspect = bounds.width / bounds.height;
    const height = shop ? 1.48 : 2.58;
    const distance = Math.max(height, (shop ? 1.6 : fitSize * 1.52) / camera.aspect) / (2 * Math.tan(Three.MathUtils.degToRad(camera.fov / 2)));
    const aim = shop ? 0 : .57;
    camera.position.set(0, aim + distance * Math.sin(pitch), distance * Math.cos(pitch));
    camera.lookAt(0, aim, 0);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    pivot.rotation.y = yaw;
    pivot.updateMatrixWorld(true);
    renderer.setSize(Math.round(bounds.width), Math.round(bounds.height), false);
    renderer.render(scene, camera);
    if (shop) return;
    const points = {};
    for (const [slot, values] of Object.entries(attachment)) {
      const pt = pivot.localToWorld(new Three.Vector3(...values)).project(camera);
      points[slot] = { x: bounds.left + (pt.x + 1) * bounds.width / 2, y: bounds.top + (1 - pt.y) * bounds.height / 2 };
    }
    onProject(points);
  }

  function redraw() {
    if (!animation) animation = requestAnimationFrame(draw);
  }

  function rotate(dx, dy) {
    yaw += dx * .009;
    pitch = Three.MathUtils.clamp(pitch + dy * .008, -.46, .95);
    redraw();
  }

  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(pointer.id);
  });
  canvas.addEventListener('pointermove', event => {
    if (pointer?.id !== event.pointerId) return;
    rotate(event.clientX - pointer.x, event.clientY - pointer.y);
    pointer.x = event.clientX;
    pointer.y = event.clientY;
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(name, event => { if (pointer?.id === event.pointerId) pointer = null; });
  }
  canvas.addEventListener('keydown', event => {
    const direction = { ArrowRight: [18, 0], ArrowLeft: [-18, 0], ArrowUp: [0, 18], ArrowDown: [0, -18] }[event.key];
    if (direction) { event.preventDefault(); rotate(...direction); }
  });
  new ResizeObserver(redraw).observe(host);

  async function update(id, build) {
    const key = shop ? id : JSON.stringify(build);
    if (!key || key === modelKey) { redraw(); return; }
    modelKey = key;
    const stamp = ++request;
    const rendered = new Three.Group();
    try {
      await finishTextures;
      if (shop) {
        const model = await source(id);
        if (model) {
          const { group, size } = centered(model);
          group.scale.setScalar(1.14 / Math.max(size.x, size.y, size.z));
          if (size.x < Math.min(size.y, size.z) * .36) group.rotation.y = id === 'plate' ? .72 : -.99;
          rendered.add(group);
        }
      } else {
        const slots = Object.entries(build);
        const [assets, podium] = await Promise.all([
          Promise.all([...baseParts, ...slots.map(([, item]) => item)].map(source)),
          podiumModel()
        ]);
        if (!stand) {
          stand = podium.scene.clone(true);
          stand.scale.setScalar(.63);
          scene.add(stand);
        }
        const [basket, driver, cushion, axles] = assets;
        const chassis = centered(basket).group;
        chassis.position.y = .56;
        rendered.add(chassis);
        const axleVisual = centered(axles).group;
        axleVisual.position.y = .41;
        axleVisual.rotation.y = Math.PI;
        rendered.add(axleVisual);
        const mira = centered(driver).group;
        const height = centered(cushion).size.y;
        mira.rotation.y = Math.PI;
        mira.position.set(0, attachment.seat[1] + height / 2 + .31, .33);
        rendered.add(mira);
        slots.forEach(([slot, item], i) => {
          if (assets[baseParts.length + i]) rendered.add(carPart(assets[baseParts.length + i], slot, item));
        });
      }
      if (stamp !== request) return;
      pivot.clear().add(rendered);
      ready = rendered.children.length > 0;
      host.classList.toggle('is-live', ready);
      host.dataset.liveModel = key;
      canvas.hidden = !ready;
      canvas.style.display = ready ? 'block' : 'none';
      if (ready) redraw();
    } catch (error) {
      if (stamp !== request) return;
      ready = false;
      host.classList.remove('is-live');
      canvas.hidden = true;
      canvas.style.display = 'none';
      console.warn('Не удалось загрузить модель витрины', error);
    }
  }
  canvas.hidden = true;
  canvas.style.display = 'none';
  return { update };
}
