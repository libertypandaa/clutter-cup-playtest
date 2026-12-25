import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const viewport = document.querySelector('#viewport');
const overlay = document.querySelector('#controls');
const status = document.querySelector('#load-status');
const preparation = document.documentElement.dataset.preparation === 'true';
const kinds = ['mixer', 'kettle', 'saw', 'hamster'];
const state = { drive:'hamster', running:true, rate:1, view:'rear', ready:false, speed:0, distance:0, elapsed:0, throttle:0, wheelAngle:0 };
const loader = new GLTFLoader();
const load = name => loader.loadAsync(`./models/${name}.glb`).then(result => result.scene);
try { await start(); } catch(error) {
  status.hidden=false; status.textContent='Не удалось загрузить 3D-модель.';
  console.error(error);
}

async function start() {
  const [uiModule,roadModule,mechanisms] = await Promise.all([import('./ui.js'),import('./road.js'),preparation?null:import('./mechanisms.js')]);
  const renderer = new THREE.WebGLRenderer({antialias:false, alpha:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.8));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .94;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  viewport.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background=null;
  const environment = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment=pmrem.fromScene(environment).texture;
  scene.environmentIntensity=.32;
  environment.dispose(); pmrem.dispose();
  scene.add(new THREE.HemisphereLight(0xffe4bd,0x55504b,.85));
  const key=new THREE.DirectionalLight(0xffe0b6,2.7);
  key.position.set(-4,7,5); key.castShadow=true;
  key.shadow.mapSize.set(1024,1024);
  Object.assign(key.shadow.camera,{left:-5,right:5,top:5,bottom:-5,near:.5,far:20});
  key.shadow.bias=-.0002; key.shadow.normalBias=.035;
  scene.add(key);
  const fill=new THREE.DirectionalLight(0xe8eeff,.85); fill.position.set(4,3,-4); scene.add(fill);
  const road=roadModule.createRoad(scene);
  const car=new THREE.Group(); scene.add(car);
  const assembly=new THREE.Group(); car.add(assembly);
  const [base,...models]=await Promise.all([load('base'),...(preparation?[]:kinds.map(load))]);
  assembly.add(base);
  const wheels=wheelPivots(base);
  const plateTexture=await new THREE.TextureLoader().loadAsync('./models/plate.png');
  plateTexture.colorSpace=THREE.SRGBColorSpace; plateTexture.anisotropy=4;
  for(const wheel of wheels) addPlateArtwork(wheel.pivot,plateTexture);
  const contacts=contactShadows(scene,wheels);
  const drives=new Map(kinds.map((kind,index)=>[kind,models[index]]));
  const metadata=preparation?null:await fetch('./models/nodes.json').then(r=>{if(!r.ok)throw Error('Missing factory node metadata');return r.json();});
  markShadows(base);
  for(const model of models) markShadows(model);
  const camera=new THREE.PerspectiveCamera(42,1,.035,120);
  const controls=new OrbitControls(camera,renderer.domElement);
  controls.enableDamping=true; controls.dampingFactor=.09; controls.enablePan=false;
  controls.minPolarAngle=.18; controls.maxPolarAngle=Math.PI*.49;
  controls.minDistance=2.0; controls.maxDistance=15;
  controls.zoomSpeed=.9;
  let active=null, mechanism=null, manualCamera=false, interacting=false;
  const initialGesturePosition=new THREE.Vector3();
  controls.addEventListener('start',()=>{interacting=true;initialGesturePosition.copy(camera.position);});
  controls.addEventListener('change',()=>{if(interacting && camera.position.distanceToSquared(initialGesturePosition)>1e-7)manualCamera=true;});
  controls.addEventListener('end',()=>{interacting=false;});
  const aspectFactor=(view,aspect)=>Math.max(1,(view==='drive'?(state.drive==='kettle'?1.36:state.drive==='mixer'?1.25:state.drive==='hamster'?1.18:1.10):.94)/aspect);
  // Preliminary v002 views, calibrated with the unapproved attempt03 preview.
  const cameraTargets={rear:[.10,1.55,4.15],mixer:[.06,.80,2.95],kettle:[.035,1.65,3.05],saw:[.57,1.08,2.43],hamster:[.10,.64,2.55]};
  const driveTargets={mixer:[0,.57,.73],kettle:[0,.66,.54],saw:[-.62,.40,.49],hamster:[-.11,.81,.98]};
  function setView(view) {
    state.view=view; manualCamera=false; interacting=false;
    const target=new THREE.Vector3(state.drive==='hamster'?-.24:0,.42,.18);
    if(view==='drive') target.set(...driveTargets[state.drive]);
    const offset=new THREE.Vector3(...(view==='rear'?cameraTargets.rear:cameraTargets[state.drive]));
    const aspect=viewport.clientWidth/Math.max(1,viewport.clientHeight);
    if(view==='drive'&&aspect<.8){if(state.drive==='hamster')target.x=.18;else if(state.drive==='saw')target.x=-.32;}
    offset.multiplyScalar(aspectFactor(view,aspect));
    camera.fov=view==='drive'?34:42; camera.updateProjectionMatrix(); controls.target.copy(target); camera.position.copy(target).add(offset); controls.update();
    ui?.update(state);
  }
  function changeDrive(kind) {
    if(!kinds.includes(kind)) return;
    const changed=kind!==state.drive;
    state.drive=kind;
    mechanism?.dispose?.(); mechanism=null;
    if(active) assembly.remove(active);
    active=drives.get(kind)??null;
    if(active){ assembly.add(active); mechanism=mechanisms.createMechanism(kind,active,metadata?.files?.[kind]??metadata?.[kind]??null); }
    mechanism?.update(frameState(0));
    if(changed && state.view==='drive' && !manualCamera) setView('drive');
    renderer.domElement.dataset.drive=state.drive;
    ui?.update(state);
  }
  function frameState(dt){ return {...state,dt,playing:state.running}; }
  let ui=null;
  ui=uiModule.createUI({root:overlay,onDrive:changeDrive,onPause:()=>{state.running=!state.running;renderer.domElement.dataset.running=String(state.running);ui?.update(state);},onSlow:()=>{state.rate=state.rate===1?.35:1;renderer.domElement.dataset.rate=String(state.rate);ui?.update(state);},onView:setView});
  function resize(){
    const w=viewport.clientWidth,h=viewport.clientHeight;
    if(!w||!h) return;
    const oldAspect=camera.aspect;
    camera.aspect=w/h; camera.updateProjectionMatrix(); renderer.setSize(w,h,false);
    if(oldAspect!==camera.aspect && state.ready){
      const offset=camera.position.clone().sub(controls.target);
      const scale=aspectFactor(state.view,camera.aspect)/aspectFactor(state.view,oldAspect);
      camera.position.copy(controls.target).add(offset.multiplyScalar(scale)); controls.update();
    }
  }
  new ResizeObserver(resize).observe(viewport); resize();
  if(!preparation) changeDrive('hamster');
  setView('rear'); state.ready=!preparation; ui?.update(state);
  if(preparation){
    state.running=false; status.hidden=false; status.textContent='Подготовка базы · приводы v002 ожидаются';
    status.style.inset='14% 12px auto';
  }else status.hidden=true;
  renderer.domElement.dataset.shellReady='true';
  renderer.domElement.dataset.ready=String(state.ready);
  let previous=performance.now();
  renderer.setAnimationLoop(now=>{
    const wallDt=Math.min(.05,Math.max(0,(now-previous)/1000)); previous=now;
    const dt=state.running?wallDt*state.rate:0;
    if(dt){
      state.elapsed+=dt;
      state.speed=THREE.MathUtils.lerp(state.speed,3.2,1-Math.exp(-dt*1.6));
      state.throttle=THREE.MathUtils.clamp(1-state.speed/4.5,.3,1);
      state.distance+=state.speed*dt;
      state.wheelAngle=state.distance/.34;
    }
    assembly.position.y=.012*Math.sin(state.distance*9)+.008*Math.sin(state.distance*19);
    assembly.rotation.z=.012*Math.sin(state.distance*4.3);
    for(const w of wheels) w.pivot.quaternion.copy(w.initial).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0),-state.wheelAngle));
    const frame=frameState(dt);
    road.update(frame); mechanism?.update(frame); contacts.update(); controls.update(); renderer.render(scene,camera);
    renderer.domElement.dataset.drive=state.drive;
    renderer.domElement.dataset.distance=state.distance.toFixed(3);
    renderer.domElement.dataset.running=String(state.running);
    renderer.domElement.dataset.rate=String(state.rate);
    renderer.domElement.dataset.camera=camera.position.toArray().map(v=>v.toFixed(4)).join(',');
  });
}

function markShadows(root){root.traverse(node=>{if(node.isMesh){ node.castShadow=true;node.receiveShadow=true; }});}
function wheelPivots(base){
  base.updateMatrixWorld(true);
  return ['Wheel_FL','Wheel_FR','Wheel_RL','Wheel_RR'].map(name=>{
    const pivot=base.getObjectByName(name);
    if(!pivot) throw new Error('Missing factory wheel '+name);
    const origin=pivot.getWorldPosition(new THREE.Vector3());
    const center=new THREE.Box3().setFromObject(pivot).getCenter(new THREE.Vector3());
    if(Math.hypot(center.y-origin.y,center.z-origin.z)>.012) throw new Error('Misaligned factory wheel pivot '+name);
    return {pivot,initial:pivot.quaternion.clone()};
  });
}
function addPlateArtwork(pivot,texture){
  pivot.updateWorldMatrix(true,true);
  const center=new THREE.Box3().setFromObject(pivot).getCenter(new THREE.Vector3());
  const side=Math.sign(center.x);
  pivot.traverse(mesh=>{
    if(!mesh.isMesh || !/Gloss|glaz/i.test(mesh.material?.name||'')&&!/Concave|glaz/i.test(mesh.name))return;
    const geometry=mesh.geometry.index?mesh.geometry.toNonIndexed():mesh.geometry.clone();
    const pos=geometry.attributes.position, normals=geometry.attributes.normal;
    if(!normals)return;
    const uv=new Float32Array(pos.count*2), outward=[],inward=[];
    const vertex=new THREE.Vector3(),normal=new THREE.Vector3();const normalMatrix=new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
    for(let i=0;i<pos.count;i++){
      vertex.fromBufferAttribute(pos,i).applyMatrix4(mesh.matrixWorld).sub(center);
      uv[i*2]=.5+side*vertex.z/.68;uv[i*2+1]=.5+vertex.y/.68;
    }
    for(let i=0;i<pos.count;i+=3){
      let direction=0; for(let k=0;k<3;k++)direction+=normal.fromBufferAttribute(normals,i+k).applyMatrix3(normalMatrix).normalize().x;
      (side*direction/3>.2?outward:inward).push(i,i+1,i+2);
    }
    if(!outward.length)return;
    geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2)); geometry.setIndex([...inward,...outward]);geometry.clearGroups();
    geometry.addGroup(0,inward.length,0);geometry.addGroup(inward.length,outward.length,1);
    const glaze=mesh.material.clone();glaze.map=texture;glaze.color.set(0xffffff);glaze.roughness=.33;
    mesh.geometry=geometry;mesh.material=[mesh.material,glaze];
  });
}
function contactShadows(scene,wheels){
  const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
  const ctx=canvas.getContext('2d');const gradient=ctx.createRadialGradient(32,32,2,32,32,32);
  gradient.addColorStop(0,'rgba(32,18,8,0.62)');gradient.addColorStop(.4,'rgba(32,18,8,0.28)');gradient.addColorStop(1,'rgba(32,18,8,0)');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,64,64);
  const texture=new THREE.CanvasTexture(canvas), material=new THREE.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false});
  const nodes=[];for(const wheel of wheels){const shadow=new THREE.Mesh(new THREE.PlaneGeometry(.55,.65),material);shadow.rotation.x=-Math.PI/2;shadow.position.y=.012;shadow.renderOrder=2;scene.add(shadow);nodes.push([wheel,shadow]);}
  const body=new THREE.Mesh(new THREE.PlaneGeometry(2.1,2.55),material.clone());body.material.opacity=.65;body.rotation.x=-Math.PI/2;body.position.y=.01;body.renderOrder=1;scene.add(body);
  return {update(){for(const [wheel,shadow] of nodes){const p=wheel.pivot.getWorldPosition(new THREE.Vector3());shadow.position.x=p.x;shadow.position.z=p.z;}}};
}