import * as THREE from 'three';

const SEGMENTS = 144;
const RINGS = 16;
const PLATFORM_RADIUS = 2.45;
const ROAD_HALF_WIDTH = 1.95;
const ROAD_HALF_LENGTH = 9;
const ROAD_CENTER_Z = .4;

const CORD = { s: 7.4, halfWidth: 1.8, radius: .17, height: .18 };
const BUMPS = [
  { s: 13.2, x: -.85, width: .62, depth: .47, h: .15 },
  { s: 13.2, x: .85, width: .62, depth: .47, h: .15 },
  { s: 14.65, x: -.85, width: .62, depth: .51, h: .23 },
  { s: 14.65, x: .85, width: .62, depth: .51, h: .18 },
  { s: 16.1, x: -.85, width: .62, depth: .47, h: .13 },
  { s: 16.1, x: .85, width: .62, depth: .47, h: .20 }
];
const RULER = { s: 23.8, length: 1.32, width: 3.45, height: .32 };

const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const ease = n => { const x = clamp(n, 0, 1); return x*x*(3-2*x); };
const lerp = (a,b,t) => a+(b-a)*t;
const phi = i => i*2*Math.PI/SEGMENTS;

function perimeter(angle, blend) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const p = 6;
  const roadRadius = (Math.abs(c/ROAD_HALF_WIDTH)**p + Math.abs(s/ROAD_HALF_LENGTH)**p)**(-1/p);
  const r = lerp(PLATFORM_RADIUS, roadRadius, blend);
  return [r*c, blend*ROAD_CENTER_Z+r*s];
}

function opacityAt(z, blend) {
  // With the approved three-quarter camera, +Z occupies the near right of
  // the frame. Fade before that end leaves the viewport; retain the far
  // span longer so the opposite edge does not disappear beside the car.
  const edge = Math.max(ease((-z-6.2)/2.4), ease((z-2.6)/4.4));
  return 1-blend*edge;
}

function cordZ(x) {
  return .08*Math.sin(x*2.8)+.025*Math.sin(x*6.8+.5);
}

function cordHeight(x, z) {
  if (Math.abs(x) > CORD.halfWidth) return 0;
  const section = (z-cordZ(x))/CORD.radius;
  return Math.abs(section) <= 1 ? CORD.height*Math.sqrt(Math.max(0,1-section*section)) : 0;
}

function bumpHeight(bump, x, z) {
  const d = Math.hypot((x-bump.x)/bump.width, z/bump.depth);
  return d < 1 ? bump.h*Math.cos(Math.PI*d/2)**2 : 0;
}

// Exposed for deterministic checks. All world-space obstacle meshes use these
// exact profiles; distance always advances toward the viewer in -Z.
export function trackHeightAt(x, z, distance, blend = 1) {
  const s = z+distance;
  let height = cordHeight(x, s-CORD.s);
  for (const bump of BUMPS) height = Math.max(height,bumpHeight(bump,x,s-bump.s));
  const along = s-RULER.s;
  if (Math.abs(x) <= RULER.width/2 && along >= 0 && along <= RULER.length)
    height = Math.max(height,RULER.height*along/RULER.length);
  return height*clamp(blend,0,1);
}

function makeDeck() {
  const positions = new Float32Array((1+RINGS*SEGMENTS)*3);
  const uvs = new Float32Array((1+RINGS*SEGMENTS)*2);
  const colors = new Float32Array((1+RINGS*SEGMENTS)*4);
  const indices = [];
  for(let r=0;r<RINGS;r++) for(let i=0;i<SEGMENTS;i++){
    const a=1+r*SEGMENTS+i, b=1+r*SEGMENTS+(i+1)%SEGMENTS;
    if(r===0) indices.push(0,b,a);
    else {
      const inner=a-SEGMENTS, nextInner=b-SEGMENTS;
      indices.push(inner,b,a,inner,nextInner,b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
  geometry.setAttribute('uv',new THREE.BufferAttribute(uvs,2));
  geometry.setAttribute('color',new THREE.BufferAttribute(colors,4));
  geometry.setIndex(indices);
  return geometry;
}

function makeRim() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(SEGMENTS*2*3),3));
  geometry.setAttribute('color',new THREE.BufferAttribute(new Float32Array(SEGMENTS*2*4),4));
  const triangles=[];
  for(let i=0;i<SEGMENTS;i++){
    const a=i*2,b=((i+1)%SEGMENTS)*2;
    triangles.push(a,b+1,a+1,a,b,b+1);
  }
  geometry.setIndex(triangles);
  return geometry;
}

function vertex(g,i,x,y,z,alpha,red=1,green=1,blue=1) {
  g.attributes.position.setXYZ(i,x,y,z);
  g.attributes.color.setXYZW(i,red,green,blue,alpha);
}

function refresh(g, hasUv=false) {
  g.attributes.position.needsUpdate=true;
  g.attributes.color.needsUpdate=true;
  if(hasUv) g.attributes.uv.needsUpdate=true;
  g.computeVertexNormals();
  g.computeBoundingSphere();
}

function morphDeck(deck,rim,blend) {
  const center=ROAD_CENTER_Z*blend;
  const angle=lerp(.43,0,blend), ca=Math.cos(angle), sa=Math.sin(angle);
  const teal=new THREE.Color(0x285657), wood=new THREE.Color(0x996644);
  const edge=teal.lerp(wood,blend);
  function writeTop(i,x,z){
    const shade=1-.23*blend*Math.max(ease((-z-4.9)/3.7),ease((z-2.1)/4.9));
    vertex(deck,i,x,0,z,opacityAt(z,blend),shade,shade,shade);
    deck.attributes.uv.setXY(i,(x*ca-z*sa)/5.6+.5,(x*sa+z*ca)/5.6+.5);
  }
  writeTop(0,0,center);
  for(let i=0;i<SEGMENTS;i++){
    const [x,z]=perimeter(phi(i),blend);
    for(let r=1;r<=RINGS;r++){
      const t=r/RINGS;
      writeTop(1+(r-1)*SEGMENTS+i,x*t,lerp(center,z,t));
    }
    const alpha=opacityAt(z,blend);
    vertex(rim,2*i,x,-.003,z,alpha,edge.r,edge.g,edge.b);
    vertex(rim,2*i+1,x,-lerp(.30,.12,blend),z,alpha,edge.r*.79,edge.g*.79,edge.b*.79);
  }
  refresh(deck,true);
  refresh(rim);
}

function makeCord() {
  const geometry=new THREE.BufferGeometry();
  const points=[],colors=[],indices=[];
  const steps=64, sections=12;
  const dark=new THREE.Color(0x4b3a31), light=new THREE.Color(0x76604d);
  for(let i=0;i<=steps;i++){
    const x=lerp(-CORD.halfWidth,CORD.halfWidth,i/steps);
    for(let j=0;j<=sections;j++){
      const a=Math.PI*j/sections;
      points.push(x,CORD.height*Math.sin(a),cordZ(x)+CORD.radius*Math.cos(a));
      const weave=.5+.5*Math.sin(x*40+a*3.8);
      const c=dark.clone().lerp(light,ease(weave));
      colors.push(c.r,c.g,c.b);
      if(i>0&&j>0){
        const k=points.length/3-1, old=k-sections-1;
        indices.push(old-1,k-1,old,old,k-1,k);
      }
    }
  }
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({
    vertexColors:true,roughness:.92,side:THREE.DoubleSide
  }));
}

function makeBump(spec) {
  const rings=8,segments=36;
  const points=[0,spec.h,0],indices=[],colors=[];
  const crown=new THREE.Color(spec.h>.19?0x956743:0x9e744b);
  const foot=new THREE.Color(0x63432e);
  colors.push(crown.r,crown.g,crown.b);
  for(let r=1;r<=rings;r++) for(let i=0;i<segments;i++){
    const a=i*2*Math.PI/segments;
    const x=Math.cos(a)*spec.width*r/rings,z=Math.sin(a)*spec.depth*r/rings;
    points.push(x,bumpHeight({...spec,x:0},x,z),z);
    const color=crown.clone().lerp(foot,ease(r/rings));
    colors.push(color.r,color.g,color.b);
    const k=1+(r-1)*segments+i,n=1+(r-1)*segments+(i+1)%segments;
    if(r===1) indices.push(0,n,k);
    else indices.push(k-segments,n,k,k-segments,n-segments,n);
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({
    vertexColors:true,roughness:.9
  }));
}

function rulerTexture() {
  const canvas = document.createElement('canvas');
  canvas.width=1024; canvas.height=256;
  const ctx=canvas.getContext('2d');
  const paper=ctx.createLinearGradient(0,0,0,256);
  paper.addColorStop(0,'#d8b37b');
  paper.addColorStop(.5,'#bb8c48');
  paper.addColorStop(1,'#cca163');
  ctx.fillStyle=paper;ctx.fillRect(0,0,1024,256);
  ctx.lineWidth=2;ctx.strokeStyle='#b58a52';
  for(let i=0;i<8;i++){
    ctx.beginPath();ctx.moveTo(0,41+i*25);
    ctx.bezierCurveTo(350,38+i*25,640,46+i*25,1024,39+i*25);ctx.stroke();
  }
  ctx.fillStyle='#493425';
  ctx.font='30px sans-serif';ctx.textAlign='center';
  for(let i=0;i<=30;i++){
    const x=25+i*32.4; const long=i%5===0;
    ctx.fillRect(x,10,2,long?39:18);
    ctx.fillRect(x,246-(long?39:18),2,long?39:18);
    if(long) ctx.fillText(String(i),x,84);
  }
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.anisotropy=4;
  return texture;
}

function makeRuler() {
  const {width,length,height}=RULER;
  const a=-width/2,b=width/2;
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute([
    a,0,0, a,height,length, b,height,length, b,0,0
  ],3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,0,1,1,1,1,0],2));
  g.setIndex([0,1,2,0,2,3]);
  g.computeVertexNormals();
  const result=new THREE.Group();
  const surface=new THREE.Mesh(g,new THREE.MeshStandardMaterial({
    map:rulerTexture(), roughness:.64, side:THREE.DoubleSide
  }));
  surface.castShadow=true; surface.receiveShadow=true;
  result.add(surface);
  const edge=new THREE.BufferGeometry();
  edge.setAttribute('position',new THREE.Float32BufferAttribute([
    a,0,0,a,0,length,a,height,length,
    b,0,0,b,height,length,b,0,length,
    a,0,length,b,0,length,b,height,length,a,height,length
  ],3));
  edge.setIndex([0,1,2,3,4,5,6,7,8,6,8,9]);
  edge.computeVertexNormals();
  const support=new THREE.Mesh(edge,new THREE.MeshStandardMaterial({
    color:0x9a683d, roughness:.8, side:THREE.DoubleSide
  }));
  support.castShadow=true; support.receiveShadow=true;
  result.add(support);
  return result;
}

function contactTexture() {
  const n=48, pixels=new Uint8Array(n*n*4);
  for(let y=0;y<n;y++) for(let x=0;x<n;x++){
    const radius=Math.hypot((x+.5-n/2)/(n/2),(y+.5-n/2)/(n/2));
    const i=(y*n+x)*4;
    pixels[i]=pixels[i+1]=pixels[i+2]=255;
    pixels[i+3]=Math.round(255*(1-ease(radius)));
  }
  const texture=new THREE.DataTexture(pixels,n,n);
  texture.minFilter=texture.magFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return texture;
}

export function createTrack(scene) {
  const root = new THREE.Group();
  root.name='Garage platform and moving road';
  scene.add(root);

  const oak = new THREE.TextureLoader().load(new URL('./track-assets/oak.png',import.meta.url).href);
  oak.colorSpace=THREE.SRGBColorSpace;
  oak.wrapS=oak.wrapT=THREE.RepeatWrapping;
  oak.anisotropy=4;
  const transparent={vertexColors:true,transparent:true,alphaTest:.01,roughness:.72};
  const deck=makeDeck(),rim=makeRim();
  const table=new THREE.Mesh(deck,new THREE.MeshStandardMaterial({...transparent,map:oak}));
  table.name='Oak deck';
  table.receiveShadow=true;
  table.renderOrder=0;
  root.add(table);
  const edge=new THREE.Mesh(rim,new THREE.MeshStandardMaterial(transparent));
  edge.name='Deck edge';
  edge.receiveShadow=true;
  root.add(edge);
  const brass=new THREE.MeshStandardMaterial({
    color:0xb89758,metalness:.65,roughness:.35,transparent:true
  });
  const trim=new THREE.Mesh(new THREE.TorusGeometry(PLATFORM_RADIUS,.022,8,SEGMENTS),brass);
  trim.rotation.x=Math.PI/2;
  trim.position.y=-.065;
  root.add(trim);
  const screws=new THREE.Group();
  const screwGeo=new THREE.CylinderGeometry(.062,.070,.023,12);
  const slitGeo=new THREE.BoxGeometry(.083,.004,.009);
  const slitMat=new THREE.MeshStandardMaterial({color:0x645033,roughness:.85});
  for(let i=0;i<12;i++){
    const a=2*Math.PI*i/12+.14;
    const screw=new THREE.Group();
    const screwRadius=PLATFORM_RADIUS-.18;
    screw.position.set(screwRadius*Math.cos(a),.006,screwRadius*Math.sin(a));
    screw.rotation.y=a*.7;
    const head=new THREE.Mesh(screwGeo,brass);
    const slit=new THREE.Mesh(slitGeo,slitMat);
    slit.position.y=.012;
    screw.add(head,slit);
    screws.add(screw);
  }
  root.add(screws);

  const activeObstacles=new THREE.Group();
  root.add(activeObstacles);
  const cord=makeCord();
  cord.name='Twisted cord';
  const obstacles=[{object:cord,s:CORD.s,x:0,length:.4,shadowWidth:3.75,shadowLength:.55,shadowCenter:0}];
  for(const spec of BUMPS) {
    const object=makeBump(spec);
    object.name='Rounded bump';
    obstacles.push({object,s:spec.s,x:spec.x,length:spec.depth*2,
      shadowWidth:spec.width*2.45,shadowLength:spec.depth*2.45,shadowCenter:0});
  }
  obstacles.push({object:makeRuler(),s:RULER.s,x:0,length:RULER.length,
    shadowWidth:RULER.width*1.1,shadowLength:RULER.length*1.25,shadowCenter:RULER.length/2});
  const contact=contactTexture();
  for(const entry of obstacles) {
    entry.materials=[];
    entry.casters=[];
    entry.object.traverse(obj=>{
      if(obj.isMesh){
        obj.castShadow=true;
        obj.receiveShadow=true;
        obj.material.transparent=true;
        obj.material.alphaTest=.01;
        entry.materials.push(obj.material);
        entry.casters.push(obj);
        obj.renderOrder=2;
      }
    });
    activeObstacles.add(entry.object);
    const contactMaterial=new THREE.MeshBasicMaterial({
      color:0x473321, map:contact,transparent:true,depthWrite:false,
      polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1
    });
    const contactShadow=new THREE.Mesh(new THREE.PlaneGeometry(entry.shadowWidth,entry.shadowLength),contactMaterial);
    contactShadow.rotation.x=-Math.PI/2;
    contactShadow.position.set(entry.x,.002,entry.s+entry.shadowCenter);
    contactShadow.renderOrder=1;
    contactShadow.name='Soft obstacle contact';
    activeObstacles.add(contactShadow);
    entry.contactShadow=contactShadow;
  }

  let currentBlend=-1;
  const garageTint=new THREE.Color(0xf7ead7), roadTint=new THREE.Color(0xc0a17b);
  function update({distance=0,blend=0}={}) {
    blend=clamp(blend,0,1);
    if (blend!==currentBlend){
      morphDeck(deck,rim,blend);
      currentBlend=blend;
      table.material.color.lerpColors(garageTint,roadTint,blend);
      table.material.roughness=lerp(.72,.89,blend);
      const hardware=1-ease(blend/.35);
      brass.opacity=hardware;
      trim.visible=hardware>.02;
      screws.visible=hardware>.02;
      screws.scale.y=hardware;
    }
    const scroll=distance/5.6;
    oak.offset.y=(scroll-Math.round(scroll))*ease(blend/.35);
    activeObstacles.visible=blend>0;
    for(const entry of obstacles){
      const z=entry.s-distance;
      entry.object.position.set(entry.x,0,z);
      entry.object.scale.y=blend;
      const midpoint=z+(entry.length>1?entry.length/2:0);
      const opacity=opacityAt(midpoint,1)*ease(blend/.55);
      for(const material of entry.materials) material.opacity=opacity;
      entry.object.visible=z+entry.length>=ROAD_CENTER_Z-ROAD_HALF_LENGTH &&
        z<=ROAD_CENTER_Z+ROAD_HALF_LENGTH;
      for(const caster of entry.casters) caster.castShadow=opacity>.5;
      entry.contactShadow.position.z=z+entry.shadowCenter;
      entry.contactShadow.visible=entry.object.visible;
      entry.contactShadow.material.opacity=.45*opacity;
    }
  }

  update();
  return {
    update,
    heightAt:(x,z,distance)=>trackHeightAt(x,z,distance,currentBlend),
    root
  };
}
