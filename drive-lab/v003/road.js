import * as THREE from 'three';

const HALF_WIDTH = 3.2;
const HALF_LENGTH = 17;
const WOOD_TILE = 5.6;
const Z_ROWS = 68;
const X_COLUMNS = [-3.2, -3.05, -2.82, -1.6, 0, 1.6, 2.82, 3.05, 3.2];
const mod = (n, divisor) => ((n % divisor) + divisor) % divisor;
const smooth = (n, a, b) => {
  const t = Math.max(0, Math.min(1, (n-a)/(b-a)));
  return t*t*(3-2*t);
};
const opacityAt = z => 1-smooth(Math.abs(z), 10.5, HALF_LENGTH);

function vertexColor(colors, tint, alpha) {
  colors.push(tint.r, tint.g, tint.b, alpha);
}

function makeSurface() {
  const positions = [], uv = [], rgba = [], indices = [];
  const cols = X_COLUMNS.length;
  const edge = new THREE.Color(0xc9b99c);
  const center = new THREE.Color(0xffffff);
  for (let row=0; row<=Z_ROWS; row++) {
    const z = (row/Z_ROWS*2-1)*HALF_LENGTH;
    for (let col=0; col<cols; col++) {
      const x = X_COLUMNS[col];
      positions.push(x,0,z);
      uv.push(.5+x/WOOD_TILE,.5+z/WOOD_TILE);
      const shade = center.clone().lerp(edge,smooth(Math.abs(x),2.75,HALF_WIDTH));
      // Both far ends disappear gradually into the common warm workshop.
      shade.multiplyScalar(1-.20*smooth(Math.abs(z),8,HALF_LENGTH));
      vertexColor(rgba,shade,opacityAt(z));
      if (row<Z_ROWS && col<cols-1) {
        const a=row*cols+col, b=a+cols;
        indices.push(a,b,a+1,b,b+1,a+1);
      }
    }
  }
  const mesh=new THREE.BufferGeometry();
  mesh.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  mesh.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  mesh.setAttribute('color',new THREE.Float32BufferAttribute(rgba,4));
  mesh.setIndex(indices);
  mesh.computeVertexNormals();
  return mesh;
}

// A thin visible end-grain and bevel along either side of the wooden road.
// Keeping it at/below y=0 makes the wheel/road contact plane unambiguous.
function makeSides() {
  const positions=[],uv=[], colors=[],indices=[];
  const shades=[0xb0885e,0x9b744b,0x69503a].map(c=>new THREE.Color(c));
  const cross=[{dx:0,y:0},{dx:.055,y:-.065},{dx:.025,y:-.24}];
  for(const side of [-1,1]){
    const start=positions.length/3;
    for(let row=0;row<=Z_ROWS;row++){
      const z=(row/Z_ROWS*2-1)*HALF_LENGTH;
      for(let i=0;i<cross.length;i++){
        positions.push(side*(HALF_WIDTH+cross[i].dx),cross[i].y,z);
        uv.push(.5+z/WOOD_TILE,.5-cross[i].y/WOOD_TILE);
        const tint=shades[i].clone().multiplyScalar(1-.2*smooth(Math.abs(z),8,HALF_LENGTH));
        vertexColor(colors,tint,opacityAt(z));
        if(row<Z_ROWS && i<cross.length-1) {
          const a=start+row*cross.length+i,b=a+cross.length;
          if(side===1)indices.push(a,b,a+1,b,b+1,a+1);
          else indices.push(a,a+1,b,b,a+1,b+1);
        }
      }
    }
  }
  const mesh=new THREE.BufferGeometry();
  mesh.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  mesh.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  mesh.setAttribute('color',new THREE.Float32BufferAttribute(colors,4));
  mesh.setIndex(indices);
  mesh.computeVertexNormals();
  return mesh;
}

function material(color, texture, roughness) {
  return new THREE.MeshStandardMaterial({
    color, map:texture, roughness, metalness:0,
    vertexColors:true, transparent:true, alphaTest:.008
  });
}

function makeMarkers(root) {
  // These inlaid double marks and tiny end-grain fasteners are peripheral
  // references for travel, never raised roadway obstacles.
  const spacing=1.45, count=25, period=spacing*count;
  const markGeometry=new THREE.PlaneGeometry(.21,.044);
  markGeometry.rotateX(-Math.PI/2);
  const markMat=new THREE.MeshStandardMaterial({
    color:0x805b40,roughness:.86,metalness:.02
  });
  const marks=new THREE.InstancedMesh(markGeometry,markMat,count*2*2);
  marks.name='Etched double distance marks';
  marks.frustumCulled=false;
  marks.receiveShadow=true;
  marks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  root.add(marks);

  const pinSpacing=3.2, pinCount=12, pinPeriod=pinSpacing*pinCount;
  const pinGeometry=new THREE.CircleGeometry(.043,12);
  pinGeometry.rotateX(-Math.PI/2);
  const pinMat=new THREE.MeshStandardMaterial({color:0x8f7756,metalness:.48,roughness:.65});
  const pins=new THREE.InstancedMesh(pinGeometry,pinMat,pinCount*2);
  pins.name='Small flush brass inlays';
  pins.frustumCulled=false;
  pins.receiveShadow=true;
  pins.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  root.add(pins);

  const dummy=new THREE.Object3D();
  function place(mesh,index,x,z,scale){
    dummy.position.set(x,.004,z);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(index,dummy.matrix);
  }
  function update(distance){
    let index=0;
    for(const side of [-1,1]) for(let i=0;i<count;i++){
      const z=mod(i*spacing+distance+period*.5,period)-period*.5;
      const size=opacityAt(z);
      place(marks,index++,side*2.54,z,size);
      // One longer paired incision every third mark, visible at slow motion.
      const double=i%3===0;
      place(marks,index++,side*2.54,z+.095,double?size:0);
    }
    index=0;
    for(const side of [-1,1]) for(let i=0;i<pinCount;i++){
      const z=mod(i*pinSpacing+.45+distance+pinPeriod*.5,pinPeriod)-pinPeriod*.5;
      place(pins,index++,side*3.0,z,opacityAt(z));
    }
    marks.instanceMatrix.needsUpdate=true;
    pins.instanceMatrix.needsUpdate=true;
  }
  return {update, objects:[marks,pins]};
}

export function createRoad(scene) {
  const root=new THREE.Group();
  root.name='Moving oak workbench road';
  scene.add(root);

  const texture=new THREE.TextureLoader().load(new URL('./road-assets/oak.png',import.meta.url).href);
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  texture.anisotropy=4;
  const sideTexture=texture.clone();
  // TextureLoader may complete later; clones otherwise keep the same source.
  sideTexture.colorSpace=THREE.SRGBColorSpace;
  const surfaceGeometry=makeSurface();
  const surface=new THREE.Mesh(surfaceGeometry,material(0xd7bfa4,texture,.81));
  surface.name='Oak surface, y=0';
  surface.receiveShadow=true;
  root.add(surface);
  const sides=new THREE.Mesh(makeSides(),material(0xe9cdaa,sideTexture,.89));
  sides.name='Wooden shoulder and dark wooden bevel';
  sides.receiveShadow=true;
  root.add(sides);

  const landmarks=makeMarkers(root);
  // Detail meshes render after the alpha-faded solid deck, at sub-centimetre height.
  for(const object of landmarks.objects){
    object.material.transparent=true;
    object.material.alphaTest=.001;
    object.renderOrder=1;
  }

  let lastDistance=NaN;
  function update({distance=0}={}) {
    if(!Number.isFinite(distance)||distance===lastDistance)return;
    lastDistance=distance;
    // Travel is along -Z. It is the visible workbench grain, not the car
    // group, that passes rearwards (+Z). Wrapping at one tile is seamless.
    const phase=mod(distance,WOOD_TILE)/WOOD_TILE;
    texture.offset.y=-phase;
    sideTexture.offset.x=-phase;
    landmarks.update(distance);
  }
  function dispose(){
    root.removeFromParent();
    const geometries=new Set(), materials=new Set();
    root.traverse(obj=>{
      if(!obj.isMesh)return;
      geometries.add(obj.geometry);
      materials.add(obj.material);
    });
    for(const geometry of geometries)geometry.dispose();
    for(const mat of materials)mat.dispose();
    texture.dispose();
    sideTexture.dispose();
  }

  update();
  return {update,heightAt:()=>0,dispose,root};
}
