import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const cars = [
  { id: 'K01', name: 'Корзина с миксером', detail: 'Деревянный куб и колёса-тарелки', color: '#5fc4bc' },
  { id: 'K02', name: 'Ящик с бензопилой', detail: 'Колёса из скотча и щит-дуршлаг', color: '#edc46a' },
  { id: 'K03', name: 'Ящик с чайником', detail: 'Поршневой привод и щит-сковорода', color: '#aab3a1' },
  { id: 'K04', name: 'Барабан с хомяком', detail: 'Деревянный корпус и щит-крышка', color: '#cb9665' }
];

const viewport = document.getElementById('viewport');
const title = document.getElementById('model-title');
const detail = document.getElementById('model-detail');
const status = document.getElementById('status');
const tools = [...document.querySelectorAll('.tools button')];
const modelList = document.getElementById('models');
const switches = cars.map(car => {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.model = car.id;
  button.setAttribute('aria-pressed', 'false');
  const swatch = document.createElement('span');
  swatch.className = 'swatch';
  swatch.style.setProperty('--swatch', car.color);
  swatch.setAttribute('aria-hidden', 'true');
  button.append(swatch, document.createTextNode(car.name));
  modelList.append(button);
  return button;
});

try {
  init();
} catch (error) {
  tools.forEach(button => { button.disabled = true; });
  switches.forEach(button => { button.disabled = true; });
  status.textContent = 'WebGL 2 недоступен. Откройте просмотрщик в браузере с аппаратным ускорением.';
  console.error(error);
}

function init() {
  // Canvas MSAA adds a native framebuffer resolve in Chromium's SwiftShader path.
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute('aria-label', '3D-модель. Стрелки вращают камеру, плюс и минус меняют масштаб, Home возвращает ракурс.');
  viewport.append(renderer.domElement);
  const scene = new THREE.Scene();
  const environment = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(environment).texture;
  scene.environmentIntensity = .58;
  environment.dispose();
  pmrem.dispose();

  scene.add(new THREE.HemisphereLight(0xfff3e0, 0x736a60, 1.15));
  const key = new THREE.DirectionalLight(0xffeddb, 2.5);
  key.position.set(3.5, 6, -4.5);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xc2d9e0, 1.45);
  fill.position.set(-3, 3, 3.8);
  scene.add(fill);

  const grid = new THREE.GridHelper(6, 30, '#b8aa88', '#827a67');
  grid.position.y = -.009;
  grid.material.transparent = true;
  grid.material.opacity = .26;
  grid.material.depthWrite = false;
  scene.add(grid);

  const camera = new THREE.PerspectiveCamera(36, 1, .012, 120);
  camera.position.set(4, 2, -4.5);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = .095;
  controls.zoomToCursor = true;
  controls.minPolarAngle = .03;
  controls.maxPolarAngle = Math.PI - .03;
  controls.rotateSpeed = .85;
  controls.minDistance = .12;
  const initialDirection = new THREE.Vector3(.92, .59, -1.38).normalize();
  const loader = new GLTFLoader();
  const cache = new Map();
  let current;
  let bounds;
  let request = 0;
  let resetPending = true;

  function resetView() {
    if (!bounds) return;
    controls.enableDamping = false;
    controls.update();
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const vertical = THREE.MathUtils.degToRad(camera.fov * .5);
    const horizontal = Math.atan(Math.tan(vertical) * camera.aspect);
    const radius = size.length() * .5;
    const distance = radius / Math.tan(Math.min(vertical, horizontal)) * .98;
    controls.target.copy(center);
    controls.cursor.copy(center);
    controls.maxTargetRadius = radius * .92;
    controls.maxDistance = distance * 2.5;
    camera.position.copy(center).addScaledVector(initialDirection, distance);
    controls.update();
    controls.enableDamping = true;
    resetPending = true;
  }

  function resize() {
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    if (resetPending) resetView();
  }

  const observer = new ResizeObserver(resize);
  observer.observe(viewport);
  resize();
  controls.addEventListener('start', () => { resetPending = false; });
  renderer.setAnimationLoop(() => {
    controls.update();
    grid.visible = camera.position.y > .015;
    renderer.render(scene, camera);
  });

  function getModel(id) {
    if (!cache.has(id)) {
      const url = new URL(`./models/${id}.glb`, import.meta.url).href;
      cache.set(id, loader.loadAsync(url).catch(error => {
        cache.delete(id);
        throw error;
      }));
    }
    return cache.get(id);
  }

  async function select(index) {
    const currentRequest = ++request;
    const car = cars[index];
    switches.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    title.textContent = car.name;
    detail.textContent = car.detail;
    tools.forEach(button => { button.disabled = true; });
    status.hidden = false;
    status.textContent = 'Загружаем машину…';
    viewport.setAttribute('aria-busy', 'true');
    delete viewport.dataset.readyModel;
    if (current) scene.remove(current);
    current = null;
    bounds = null;
    try {
      const { scene: model } = await getModel(car.id);
      if (request !== currentRequest) return;
      current = model;
      scene.add(current);
      bounds = new THREE.Box3().setFromObject(current);
      resetView();
      status.hidden = true;
      viewport.dataset.readyModel = car.id;
      tools.forEach(button => { button.disabled = false; });
    } catch (error) {
      if (request !== currentRequest) return;
      status.textContent = 'Машина не загрузилась. Нажмите её название, чтобы повторить.';
      console.error(`Unable to load ${car.id}`, error);
    } finally {
      if (request === currentRequest) viewport.setAttribute('aria-busy', 'false');
    }
  }

  function zoom(factor) {
    if (!bounds) return;
    const offset = camera.position.clone().sub(controls.target);
    const length = THREE.MathUtils.clamp(offset.length() * factor, controls.minDistance, controls.maxDistance);
    camera.position.copy(controls.target).add(offset.setLength(length));
    resetPending = false;
    controls.update();
  }

  document.getElementById('zoom-in').addEventListener('click', () => zoom(.78));
  document.getElementById('zoom-out').addEventListener('click', () => zoom(1 / .78));
  document.getElementById('reset').addEventListener('click', resetView);
  switches.forEach((button, index) => button.addEventListener('click', () => select(index)));
  renderer.domElement.addEventListener('keydown', event => {
    if (!bounds) return;
    const spherical = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    switch (event.key) {
      case 'ArrowLeft': spherical.theta -= .15; break;
      case 'ArrowRight': spherical.theta += .15; break;
      case 'ArrowUp': spherical.phi -= .15; break;
      case 'ArrowDown': spherical.phi += .15; break;
      case '+': case '=': event.preventDefault(); zoom(.78); return;
      case '-': event.preventDefault(); zoom(1 / .78); return;
      case 'Home': event.preventDefault(); resetView(); return;
      default: return;
    }
    event.preventDefault();
    resetPending = false;
    spherical.makeSafe();
    camera.position.setFromSpherical(spherical).add(controls.target);
    controls.update();
  });
  select(0);
}
