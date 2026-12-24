import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createTrack } from './track.js';
import { mountUI } from './ui.js';

const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const carScale = 1.22;
const radius = .34 * carScale;
const speed = 3.2;
const boot = document.getElementById('boot');
const canvas = document.getElementById('scene');

async function init() {
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.7));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = .94;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x000000, 0);
    const scene = new THREE.Scene();
    const environment = new RoomEnvironment();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(environment);
    scene.environment = env.texture;
    scene.environmentIntensity = .65;
    environment.dispose();
    pmrem.dispose();

    scene.add(new THREE.HemisphereLight(0xffefd6, 0x807466, 1.0));
    const key = new THREE.DirectionalLight(0xffe2bc, 2.7);
    key.position.set(-3.8, 7, 4.1);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 7, bottom: -5, near: .5, far: 22 });
    key.shadow.normalBias = .025;
    key.shadow.bias = -.00015;
    scene.add(key, key.target);
    const fill = new THREE.DirectionalLight(0xcbe0ef, .75);
    fill.position.set(3, 3, -5);
    scene.add(fill);

    const camera = new THREE.PerspectiveCamera(42, 1, .04, 100);
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = .12;
    controls.enablePan = false;
    controls.minPolarAngle = .28;
    controls.maxPolarAngle = 1.44;
    controls.minDistance = 4;
    controls.maxDistance = 15;

    const track = createTrack(scene);
    const car = await createCar(scene);
    const state = { phase: 'garage', elapsed: 0, distance: 0, blend: 0, kit: 0 };
    let returning = false;
    let last = performance.now();
    let garagePose = null;
    let sim = resetSimulation(car);
    let viewReady = false;
    let viewMoved = false;

    function poseFor(test) {
        const aspect = camera.aspect;
        const factor = aspect < 1 ? Math.max(1.12, (test ? .85 : .99) / aspect) : 1;
        return {
            eye: new THREE.Vector3(...(test ? [-5.7, 3.1, 4.6] : [-4.2, 2.85, 5.0])).multiplyScalar(factor),
            target: new THREE.Vector3(0, test ? .4 : -.18, test ? (aspect < 1 ? .5 : 1.0) : 0)
        };
    }

    function resize() {
        const width = canvas.clientWidth, height = canvas.clientHeight;
        if (!width || !height) return;
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        renderer.setSize(width, height, false);
        if (!viewReady || state.phase === 'garage' && !returning && !viewMoved) {
            const pose = poseFor(false);
            camera.position.copy(pose.eye);
            controls.target.copy(pose.target);
            controls.update();
            viewReady = true;
        }
    }
    controls.addEventListener('start', () => { if (state.phase === 'garage' && !returning) viewMoved = true; });
    canvas.addEventListener('keydown', event => {
        if (state.phase !== 'garage' || returning) return;
        const orbit = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
        if (event.key === 'ArrowLeft') orbit.theta += .14;
        else if (event.key === 'ArrowRight') orbit.theta -= .14;
        else if (event.key === 'ArrowUp') orbit.phi -= .10;
        else if (event.key === 'ArrowDown') orbit.phi += .10;
        else if (event.key === '+' || event.key === '=') orbit.radius *= .91;
        else if (event.key === '-') orbit.radius *= 1.1;
        else return;
        event.preventDefault();
        viewMoved = true;
        orbit.phi = clamp(orbit.phi, controls.minPolarAngle, controls.maxPolarAngle);
        orbit.radius = clamp(orbit.radius, controls.minDistance, controls.maxDistance);
        camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(orbit));
        controls.update();
    });
    window.addEventListener('resize', resize);
    resize();

    function start() {
        if (state.phase === 'test') return;
        if (!returning) garagePose = { eye: camera.position.clone(), target: controls.target.clone() };
        returning = false;
        controls.enabled = false;
        sim = resetSimulation(car);
        state.phase = 'test';
        state.elapsed = 0;
        state.distance = 0;
        canvas.dataset.maxDetached = '0';
        last = performance.now();
        updateUI();
    }

    function stop() {
        if (state.phase !== 'test') return;
        canvas.dataset.lastFinish = state.elapsed.toFixed(3);
        state.phase = 'garage';
        returning = true;
        controls.enabled = false;
        updateUI();
    }

    function pick(kit) {
        if (state.phase !== 'garage' || ![0, 1, 4].includes(kit)) return;
        state.kit = kit;
        setKit(car, kit);
        sim = resetSimulation(car);
        updateUI();
    }

    function updateUI() {
        ui.update({ ...state, progress: state.elapsed / 10 });
        canvas.dataset.phase = state.phase;
        canvas.dataset.elapsed = state.elapsed.toFixed(3);
        canvas.dataset.kit = state.kit;
        canvas.dataset.detached = String(sim.wheels.filter(w => w.detached).length);
        if (state.phase === 'test')
            canvas.dataset.maxDetached = String(Math.max(Number(canvas.dataset.maxDetached || 0), Number(canvas.dataset.detached)));
    }

    const ui = mountUI({ onTest: start, onStop: stop, onPick: pick });
    document.addEventListener('visibilitychange', () => { last = performance.now(); });
    window.addEventListener('keydown', event => {
        if (event.key === 'Escape' && state.phase === 'test') stop();
        if (event.key === 'Home' && state.phase === 'garage' && !returning) {
            event.preventDefault();
            viewMoved = false;
            resize();
        }
    });
    boot.hidden = true;
    updateUI();

    renderer.setAnimationLoop(now => {
        const dt = document.hidden ? 0 : Math.max(0, (now - last) / 1000);
        last = now;
        const visualDt = Math.min(dt, .12);
        if (state.phase === 'test') {
            const old = state.elapsed;
            state.elapsed = Math.min(10, old + dt);
            state.blend = clamp(state.blend + visualDt / .65, 0, 1);
            state.distance = speed * state.elapsed;
            track.update({ elapsed: state.elapsed, distance: state.distance,
                blend: THREE.MathUtils.smoothstep(state.blend, 0, 1) });
            const steps = Math.max(1, Math.ceil((state.elapsed - old) * 120));
            const step = (state.elapsed - old) / steps;
            for (let i = 0; i < steps; i++) {
                const time = old + (i + 1) * step;
                advance(sim, state.kit, time, step, track);
            }
            renderCar(car, sim);
            if (state.elapsed >= 10) stop();
        } else if (returning) {
            state.blend = Math.max(0, state.blend - visualDt / .55);
            if (state.blend === 0) {
                returning = false;
                state.distance = state.elapsed = 0;
                sim = resetSimulation(car);
                if (garagePose) {
                    camera.position.copy(garagePose.eye);
                    controls.target.copy(garagePose.target);
                }
                controls.enabled = true;
            }
        }

        const blend = THREE.MathUtils.smoothstep(state.blend, 0, 1);
        track.update({ elapsed: state.elapsed, distance: state.distance, blend });
        if (state.phase === 'test' || returning) {
            const test = poseFor(true), base = garagePose || poseFor(false);
            camera.position.lerpVectors(base.eye, test.eye, blend);
            controls.target.lerpVectors(base.target, test.target, blend);
            camera.lookAt(controls.target);
        } else controls.update();
        updateUI();
        renderer.render(scene, camera);
    });
}

function meshWithMotif(mesh, center, texture) {
    const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    geometry.translate(-center.x, -center.y, -center.z);
    geometry.rotateY(Math.PI);
    const pos = geometry.attributes.position;
    const normals = geometry.attributes.normal;
    const uv = new Float32Array(pos.count * 2);
    const side = -Math.sign(center.x);
    for (let i = 0; i < pos.count; i++) {
        uv[2*i] = .5 + side * pos.getZ(i) / (2 * .34);
        uv[2*i+1] = .5 + pos.getY(i) / (2 * .34);
    }
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const material = mesh.material.clone();
    material.map = texture;
    material.color.set(0xffffff);
    material.roughness = .34;
    geometry.clearGroups();
    const inwardTriangles = [], outwardTriangles = [];
    for (let i = 0; i < pos.count; i += 3) {
        const outward = side * (normals.getX(i) + normals.getX(i+1) + normals.getX(i+2)) / 3 > .2;
        (outward ? outwardTriangles : inwardTriangles).push(i,i+1,i+2);
    }
    geometry.setIndex([...inwardTriangles,...outwardTriangles]);
    geometry.addGroup(0,inwardTriangles.length,0);
    geometry.addGroup(inwardTriangles.length,outwardTriangles.length,1);
    return new THREE.Mesh(geometry, [mesh.material, material]);
}

function makePan() {
    const metal = new THREE.MeshStandardMaterial({ color: 0x39474b, metalness: .75, roughness: .42 });
    const inset = new THREE.MeshStandardMaterial({ color: 0x24272a, metalness: .18, roughness: .63 });
    const profile = [[0,-.075],[.23,-.075],[.32,-.037],[.34,.035],[.33,.065],[.29,.06],[.26,.02],[0,.02]];
    const group = new THREE.Group();
    const g = new THREE.LatheGeometry(profile.map(([x,y])=>new THREE.Vector2(x,y)), 40);
    g.rotateZ(-Math.PI/2);
    group.add(new THREE.Mesh(g, metal));
    const disk = new THREE.Mesh(new THREE.CylinderGeometry(.24,.24,.025,36), inset);
    disk.rotation.z = Math.PI/2;
    disk.position.x = .018;
    group.add(disk);
    return group;
}

async function createCar(scene) {
    const [gltf,texture] = await Promise.all([
        new GLTFLoader().loadAsync('./models/K01.glb'),
        new THREE.TextureLoader().loadAsync('./models/plate.png')
    ]);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    const body = new THREE.Group(), model = gltf.scene;
    model.rotation.y = Math.PI;
    model.scale.setScalar(carScale);
    model.position.y = -radius;
    body.add(model);
    const wheels = [];
    const axleMaterial = new THREE.MeshStandardMaterial({color:0x555858, metalness:.65, roughness:.38});
    const axleGeometry = new THREE.CylinderGeometry(.055,.055,1,12);
    const parts = [];
    model.traverse(object => { if (object.isMesh) parts.push(object); });
    for (const [prefix, center] of [
        ['FrontHubLeft',[-.972,.34,-.74]], ['FrontHubRight',[.972,.34,-.74]],
        ['RearHubLeft',[-.817,.34,.74]], ['RearHubRight',[.817,.34,.74]]
    ]) {
        const c = new THREE.Vector3(...center);
        const pivot = new THREE.Group(), plate = new THREE.Group(), pan = makePan();
        if (center[0] > 0) pan.rotation.y = Math.PI;
        const hub = new THREE.Group();
        for (const part of parts.filter(p => p.name.startsWith(prefix))) {
            if (/Concave|glazed/i.test(part.name)) plate.add(meshWithMotif(part,c,texture));
            else {
                const geometry = part.geometry.clone();
                geometry.translate(-c.x,-c.y,-c.z);
                geometry.rotateY(Math.PI);
                hub.add(new THREE.Mesh(geometry,part.material));
            }
            part.removeFromParent();
        }
        if (!plate.children.length) throw new Error('Missing K01 wheel '+prefix);
        pivot.add(plate,pan,hub);
        pivot.scale.setScalar(carScale);
        scene.add(pivot);
        const axle = new THREE.Mesh(axleGeometry, axleMaterial);
        axle.castShadow = true;
        axle.receiveShadow = true;
        scene.add(axle);
        wheels.push({ pivot, plate, pan, axle, x:-center[0]*carScale, z:-center[2]*carScale });
    }
    body.position.y = radius;
    scene.add(body);
    for (const object of [body,...wheels.map(w=>w.pivot)]) object.traverse(node=>{
        if (node.isMesh) node.castShadow = node.receiveShadow = true;
    });
    const shadowCanvas=document.createElement('canvas');
    shadowCanvas.width=shadowCanvas.height=64;
    const ctx=shadowCanvas.getContext('2d');
    const gradient=ctx.createRadialGradient(32,32,3,32,32,32);
    gradient.addColorStop(0,'rgba(34,22,11,0.44)');
    gradient.addColorStop(.55,'rgba(34,22,11,0.21)');
    gradient.addColorStop(1,'rgba(34,22,11,0)');
    ctx.fillStyle=gradient;
    ctx.fillRect(0,0,64,64);
    const shadowTexture=new THREE.CanvasTexture(shadowCanvas);
    shadowTexture.colorSpace=THREE.SRGBColorSpace;
    const shadowMaterial=new THREE.MeshBasicMaterial({map:shadowTexture,transparent:true,depthWrite:false});
    const shadow=new THREE.Mesh(new THREE.PlaneGeometry(2.6*carScale,2.35*carScale),shadowMaterial);
    shadow.rotation.x=-Math.PI/2;
    shadow.position.y=.012;
    scene.add(shadow);
    const car={body,wheels,shadow};
    setKit(car,0);
    return car;
}

function setKit(car, kit) {
    car.wheels.forEach((w, i)=>{
        w.pan.visible = kit === 4 || kit === 1 && i === 1;
        w.plate.visible = !w.pan.visible;
    });
}

function resetSimulation(car) {
    const sim = {
        bodyY: radius, bodyVelocity: 0, pitch: 0, roll: 0,
        wheels: car.wheels.map(w=>({ x:w.x, z:w.z, y:radius, v:0, spin:0, detached:false, vx:0, vz:0, strain:0 }))
    };
    renderCar(car,sim);
    return sim;
}

function advance(sim, kit, time, dt, track) {
    if (dt <= 0) return;
    const distance = speed*time;
    for (let i=0;i<sim.wheels.length;i++) {
        const w=sim.wheels[i];
        const pan=kit===4 || kit===1 && i===1;
        w.spin+= (w.detached ? Math.max(.4,Math.abs(w.vz-speed)) : speed)*dt/radius;
        if (w.detached) {
            w.x += w.vx*dt; w.z += w.vz*dt; w.v-=9.81*dt;
            const ground=Math.abs(w.x)>2.0 ? radius-.28 : track.heightAt(w.x,w.z,distance)+radius;
            w.y+=w.v*dt;
            if(w.y<ground){w.y=ground;w.v=Math.max(0,-w.v*.34);w.vx*=.97;w.vz*=.94;}
            continue;
        }
        const ground=track.heightAt(w.x,w.z,distance)+radius;
        const previous=w.y;
        const previousV=w.v;
        w.v-=9.81*dt;
        w.y+=w.v*dt;
        if(w.y<ground) {
            const compression=ground-w.y;
            const rise=(ground-previous)/dt;
            const impact=Math.max(0,rise-previousV);
            w.y=ground;
            w.v=clamp(Math.max(0, rise*.50, -previousV*.16),0,pan?1.5:.84);
            w.strain = Math.max(0, w.strain - dt*.42) + compression*2 + Math.max(0,impact-.45)*dt*2.3;
            if (kit===1 && pan && w.strain > .16) {
                w.detached=true;
                w.vx=Math.sign(w.x)*.85;
                w.vz=-1.25;
                w.v=Math.max(.75,w.v);
            }
        } else w.strain=Math.max(0,w.strain-dt*.42);
    }
    const heights=sim.wheels.map(w=>w.detached ? Math.max(radius,sim.bodyY-.12) : w.y);
    const target=heights.reduce((a,b)=>a+b,0)/4;
    sim.bodyVelocity+=(target-sim.bodyY)*90*dt;
    sim.bodyVelocity*=Math.exp(-10*dt);
    sim.bodyY+=sim.bodyVelocity*dt;
    sim.bodyY=Math.max(target-.12,sim.bodyY);
    const pitch=clamp(-Math.atan2((heights[0]+heights[1]-heights[2]-heights[3])*.5,1.48*carScale),-.22,.22);
    const roll=clamp(Math.atan2((heights[0]-heights[1]+heights[2]-heights[3])*.5,1.79*carScale),-.18,.18);
    const smoothing=1-Math.exp(-12*dt);
    sim.pitch=lerp(sim.pitch,pitch,smoothing);
    sim.roll=lerp(sim.roll,roll,smoothing);
}

function renderCar(car, sim) {
    car.body.position.y=sim.bodyY;
    car.body.rotation.set(sim.pitch,0,sim.roll);
    car.body.updateMatrixWorld(true);
    sim.wheels.forEach((w,i)=>{
        const visual=car.wheels[i], pivot=visual.pivot;
        pivot.position.set(w.x,w.y,w.z);
        pivot.rotation.set(w.spin,0,w.detached ? Math.sign(w.x)*.22 : 0);
        visual.axle.visible=!w.detached;
        if (!w.detached) {
            const anchor = car.body.localToWorld(new THREE.Vector3(visual.x*.73,0,visual.z));
            const delta = pivot.position.clone().sub(anchor);
            visual.axle.position.copy(anchor).addScaledVector(delta,.5);
            visual.axle.scale.y = delta.length();
            visual.axle.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),delta.normalize());
        }
    });
}

init().catch(error => {
    boot.textContent='Не удалось открыть гараж. Обновите страницу.';
    console.error(error);
});
