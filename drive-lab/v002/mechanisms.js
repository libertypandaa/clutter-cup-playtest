import * as THREE from 'three';

const TAU = Math.PI * 2;
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const PAW_DUTY=.60;
const pawArc=trackRadius=>Math.min(.105,.04/trackRadius);
const wrap = (n, m) => ((n % m) + m) % m;
const vector = value => Array.isArray(value) && value.length >= 3
    ? new THREE.Vector3(...value) : value && typeof value.x === 'number'
        ? new THREE.Vector3(value.x, value.y, value.z) : null;
const axis = (value, fallback) => {
    if (typeof value === 'string') {
        const candidate = value.toLowerCase();
        const a = candidate.endsWith('x') ? X : candidate.endsWith('y') ? Y : candidate.endsWith('z') ? Z : null;
        if (a) return a.clone().multiplyScalar(candidate.startsWith('-') ? -1 : 1);
    }
    return vector(value)?.normalize() || fallback.clone();
};

function rootBounds(root, node) {
    root.updateWorldMatrix(true, true);
    const inverse = root.matrixWorld.clone().invert();
    const box = new THREE.Box3();
    node?.traverse(part => {
        if (!part.isMesh) return;
        part.geometry.computeBoundingBox();
        const {min,max} = part.geometry.boundingBox;
        const matrix = inverse.clone().multiply(part.matrixWorld);
        for (const x of [min.x,max.x]) for (const y of [min.y,max.y]) for (const z of [min.z,max.z])
            box.expandByPoint(new THREE.Vector3(x,y,z).applyMatrix4(matrix));
    });
    return box;
}

function describe(meta, kind) {
    if (!meta) return {};
    return meta.files?.[kind+'.glb'] || meta.files?.[kind] ||
        meta.drives?.[kind] || meta[kind] || meta;
}

function getPartMeta(data, name) {
    const list = data.nodes || data.parts || data;
    const record = Array.isArray(list) ? list.find(item => item.name === name || item.node === name) : list?.[name];
    return record ? {...record,...record.extras} : {};
}

function restNode(root, node, metadata, fallbackAxis = X) {
    if (!node) return null;
    let motionAxis=axis(metadata.axis_web || metadata.axis || metadata.rotationAxis || metadata.localAxis, fallbackAxis);
    if(metadata.axis_web)
        motionAxis=motionAxis.applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion()))
            .applyQuaternion(node.getWorldQuaternion(new THREE.Quaternion()).invert()).normalize();
    return {
        node, position: node.position.clone(), quaternion: node.quaternion.clone(),
        axis: motionAxis,
        rootCenter: root.worldToLocal(node.getWorldPosition(new THREE.Vector3())),
        bounds: rootBounds(root,node), metadata
    };
}

function rotate(part, angle) {
    if (part) part.node.quaternion.copy(part.quaternion)
        .multiply(new THREE.Quaternion().setFromAxisAngle(part.axis, angle));
}
function radius(part) {
    if (!part) return 0;
    const explicit = part.metadata.radius_m ?? part.metadata.radius ?? part.metadata.pitchRadius ?? part.metadata.outerRadius;
    if (Number.isFinite(explicit) && explicit > 0) return explicit;
    if (part.bounds.isEmpty()) return 0;
    const size = part.bounds.getSize(new THREE.Vector3());
    return Math.max(size.y,size.z)*.5;
}

// A closed path represented by ordered, root-local material points. Distances
// are arc lengths; marker speed follows the real axle angle and pulley radius.
function loop(points) {
    if (points.length < 3) return null;
    const vertices=points.filter((point,i)=>i===0||point.distanceToSquared(points[i-1])>1e-10)
        .map(point=>point.clone());
    if(vertices.length<3)return null;
    if(vertices[0].distanceToSquared(vertices[vertices.length-1])>1e-10)
        vertices.push(vertices[0].clone());
    const lengths=[0];
    for(let i=1;i<vertices.length;i++)lengths.push(lengths[i-1]+vertices[i].distanceTo(vertices[i-1]));
    const length=lengths[lengths.length-1];
    if(length<1e-5)return null;
    return {
        length,
        at(distance,position,tangent) {
            const s=wrap(distance,length);
            let left=0,right=lengths.length-1;
            while(right-left>1){const mid=(left+right)>>1;if(lengths[mid]<=s)left=mid;else right=mid;}
            position.copy(vertices[left]).lerp(vertices[right],(s-lengths[left])/Math.max(1e-8,lengths[right]-lengths[left]));
            tangent.copy(vertices[right]).sub(vertices[left]).normalize();
        },
        nearest(point) {
            let closest=Infinity, arc=0;
            for(let i=1;i<vertices.length;i++){
                const line=vertices[i].clone().sub(vertices[i-1]);
                const t=THREE.MathUtils.clamp(point.clone().sub(vertices[i-1]).dot(line)/line.lengthSq(),0,1);
                const error=vertices[i-1].clone().addScaledVector(line,t).distanceToSquared(point);
                if(error<closest){closest=error;arc=lengths[i-1]+line.length()*t;}
            }
            return arc;
        }
    };
}

function pathFrom(data,name,part) {
    const meta={...part?.metadata,...getPartMeta(data,name)};
    if(meta.path_segments_json){
        const segments=typeof meta.path_segments_json==='string'?JSON.parse(meta.path_segments_json):meta.path_segments_json;
        const lengths=[0];for(const segment of segments)lengths.push(lengths.at(-1)+segment.length);
        const length=lengths.at(-1);
        if(length>0&&segments.every(s=>['line','arc'].includes(s.kind)&&s.length>0)){
            return {length,at(distance,position,tangent){
                const local=wrap(distance,length);let i=0;while(i<segments.length-1&&local>=lengths[i+1])i++;
                const segment=segments[i],t=(local-lengths[i])/segment.length;
                if(segment.kind==='line'){
                    const start=vector(segment.start),end=vector(segment.end);
                    position.copy(start).lerp(end,t);tangent.copy(end).sub(start).normalize();
                }else{
                    const angle=segment.start+segment.sweep*t;
                    position.copy(vector(segment.center)).add(new THREE.Vector3(0,Math.cos(angle)*segment.radius,Math.sin(angle)*segment.radius));
                    tangent.set(0,-Math.sin(angle),Math.cos(angle)).multiplyScalar(Math.sign(segment.sweep));
                }
            }};
        }
    }
    let raw=data.paths?.[name] || data.path?.[name] || meta.closed_path_web || meta.path;
    if(typeof raw==='string'){try{raw=JSON.parse(raw);}catch{return null;}}
    let items=Array.isArray(raw)?raw:raw?.points;
    if (!Array.isArray(items)) return null;
    if(typeof items[0]==='number'){
        if(items.length%3!==0)return null;
        items=Array.from({length:items.length/3},(_,i)=>items.slice(3*i,3*i+3));
    }
    const points=items.map(vector);
    return points.every(Boolean)?loop(points):null;
}

function pathDirection(path,output,axle) {
    if(!path||!output||!axle)return -1;
    const outward=output.rootCenter.clone().sub(axle.rootCenter).normalize();
    const location=output.rootCenter.clone().addScaledVector(outward,radius(output));
    const at=new THREE.Vector3(),tangent=new THREE.Vector3();
    path.at(path.nearest(location),at,tangent);
    return Math.sign(new THREE.Vector3().crossVectors(X,at.sub(output.rootCenter)).dot(tangent))||-1;
}

function pathTurn(a,b) {
    return Math.atan2(b.z,b.y)-Math.atan2(a.z,a.y);
}

// The released Mixer contains three already textured cream markers, baked in
// place. Move those actual meshes, not a second set of stationary lookalikes.
function linkedComponents(geometry) {
    const position=geometry.attributes.position, count=position.count, parent=Array.from({length:count},(_,i)=>i);
    function find(i){while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;}
    function join(a,b){parent[find(a)]=find(b);}
    const welded=new Map();
    for(let i=0;i<count;i++){
        const key=[position.getX(i),position.getY(i),position.getZ(i)].map(n=>Math.round(n*1e6)).join('/');
        if(welded.has(key))join(i,welded.get(key));else welded.set(key,i);
    }
    const index=geometry.index;
    for(let i=0;i<(index?.count||count);i+=3){
        const a=index?index.getX(i):i,b=index?index.getX(i+1):i+1,c=index?index.getX(i+2):i+2;
        join(a,b);join(a,c);
    }
    const components=new Map();
    for(let i=0;i<count;i++){
        const id=find(i);
        if(!components.has(id))components.set(id,[]);
        components.get(id).push(i);
    }
    return [...components.values()];
}

// Uses the actual factory link mesh. Each disconnected metal link is rigid;
// distribute the pieces along the entire closed path (including straight runs).
function realChain(root,path,carrier) {
    if(!path||!carrier)return null;
    const centers=carrier.metadata.link_rest_centers_web,tangents=carrier.metadata.link_rest_tangents_web;
    if(Array.isArray(centers)&&Array.isArray(tangents)&&centers.length===tangents.length&&centers.length>=6){
        const links=Array.from({length:centers.length/3},(_,i)=>{
            const center=new THREE.Vector3(...centers.slice(i*3,i*3+3));
            const tangent=new THREE.Vector3(...tangents.slice(i*3,i*3+3));
            const pitch=carrier.metadata.link_pitch_m;
            return {center,tangent,distance:pitch>0?(i+.5)*pitch:path.nearest(center),point:new THREE.Vector3(),turn:new THREE.Quaternion()};
        });
        const meshes=[];
        carrier.node.traverse(mesh=>{
            if(!mesh.isMesh)return;
            const original=mesh.geometry,geometry=original.clone(),position=geometry.attributes.position,normal=geometry.attributes.normal;
            const matrix=root.matrixWorld.clone().invert().multiply(mesh.matrixWorld),inverse=matrix.clone().invert();
            const normalMatrix=new THREE.Matrix3().getNormalMatrix(matrix),normalInverse=new THREE.Matrix3().getNormalMatrix(inverse);
            const vertices=[];
            for(let i=0;i<position.count;i++){
                const point=new THREE.Vector3().fromBufferAttribute(position,i).applyMatrix4(matrix);
                const link=links.reduce((closest,next)=>point.distanceToSquared(next.center)<point.distanceToSquared(closest.center)?next:closest);
                vertices.push({link,offset:point.sub(link.center),normal:normal?new THREE.Vector3().fromBufferAttribute(normal,i).applyMatrix3(normalMatrix).normalize():null});
            }
            mesh.geometry=geometry;const culled=mesh.frustumCulled;mesh.frustumCulled=false;
            position.setUsage(THREE.DynamicDrawUsage);normal?.setUsage(THREE.DynamicDrawUsage);
            meshes.push({mesh,original,geometry,position,normal,vertices,inverse,normalInverse,culled});
        });
        if(!meshes.length)return null;
        const tangent=new THREE.Vector3(),value=new THREE.Vector3();
        return {
            update(travel){
                for(const link of links){path.at(link.distance+travel,link.point,tangent);link.turn.setFromAxisAngle(X,pathTurn(link.tangent,tangent));}
                for(const {position,normal,vertices,inverse,normalInverse} of meshes){
                    vertices.forEach((vertex,i)=>{
                        value.copy(vertex.offset).applyQuaternion(vertex.link.turn).add(vertex.link.point).applyMatrix4(inverse);
                        position.setXYZ(i,value.x,value.y,value.z);
                        if(normal&&vertex.normal){value.copy(vertex.normal).applyQuaternion(vertex.link.turn).applyMatrix3(normalInverse).normalize();normal.setXYZ(i,value.x,value.y,value.z);}
                    });
                    position.needsUpdate=true;if(normal)normal.needsUpdate=true;
                }
            },
            dispose(){for(const item of meshes){item.mesh.geometry=item.original;item.mesh.frustumCulled=item.culled;item.geometry.dispose();}}
        };
    }
    const mesh=carrier.node;
    if(!mesh.isMesh)return null;
    const original=mesh.geometry,geometry=original.clone();
    const positions=geometry.attributes.position,normals=geometry.attributes.normal;
    let groups=linkedComponents(geometry);
    if(groups.length<2&&positions.count%24===0)
        groups=Array.from({length:positions.count/24},(_,i)=>Array.from({length:24},(_,j)=>i*24+j));
    if(groups.length<2){geometry.dispose();return null;}
    root.updateWorldMatrix(true,true);
    const matrix=root.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
    const inverse=matrix.clone().invert();
    const normalMatrix=new THREE.Matrix3().getNormalMatrix(matrix);
    const normalInverse=new THREE.Matrix3().getNormalMatrix(inverse);
    const rest=[],restNormals=[];
    for(let i=0;i<positions.count;i++){
        rest.push(new THREE.Vector3().fromBufferAttribute(positions,i).applyMatrix4(matrix));
        if(normals)restNormals.push(new THREE.Vector3().fromBufferAttribute(normals,i).applyMatrix3(normalMatrix).normalize());
    }
    const links=groups.map(vertices=>{
        const center=vertices.reduce((v,i)=>v.add(rest[i]),new THREE.Vector3()).multiplyScalar(1/vertices.length);
        const distance=path.nearest(center),point=new THREE.Vector3(),tangent=new THREE.Vector3();
        path.at(distance,point,tangent);
        return {vertices,distance,point,tangent};
    }).sort((a,b)=>a.distance-b.distance);
    positions.setUsage(THREE.DynamicDrawUsage);
    normals?.setUsage(THREE.DynamicDrawUsage);
    mesh.geometry=geometry;
    mesh.frustumCulled=false;
    const point=new THREE.Vector3(),tangent=new THREE.Vector3(),turn=new THREE.Quaternion(),v=new THREE.Vector3();
    return {
        update(travel){
            links.forEach((link,i)=>{
                path.at(i*path.length/links.length+travel,point,tangent);
                turn.setFromAxisAngle(X,pathTurn(link.tangent,tangent));
                for(const k of link.vertices){
                    v.copy(rest[k]).sub(link.point).applyQuaternion(turn).add(point).applyMatrix4(inverse);
                    positions.setXYZ(k,v.x,v.y,v.z);
                    if(normals){
                        v.copy(restNormals[k]).applyQuaternion(turn).applyMatrix3(normalInverse).normalize();
                        normals.setXYZ(k,v.x,v.y,v.z);
                    }
                }
            });
            positions.needsUpdate=true;
            if(normals)normals.needsUpdate=true;
        },
        dispose(){mesh.geometry=original;geometry.dispose();}
    };
}

function steam(root,socket,owned) {
    if (!socket || typeof document==='undefined') return ()=>{};
    const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
    const ctx=canvas.getContext('2d');
    const radial=ctx.createRadialGradient(32,32,0,32,32,31);
    radial.addColorStop(0,'rgba(255,255,255,0.98)');
    radial.addColorStop(.40,'rgba(247,250,255,0.82)');
    radial.addColorStop(1,'rgba(255,255,255,0)');
    ctx.fillStyle=radial;ctx.fillRect(0,0,64,64);
    const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
    owned.push(texture);
    const puffs=[];
    for(let i=0;i<7;i++){
        const material=new THREE.SpriteMaterial({map:texture,transparent:true,depthWrite:false,toneMapped:false,opacity:0});
        const sprite=new THREE.Sprite(material);
        sprite.name='Kettle steam puff';
        root.add(sprite);owned.push(sprite,material);puffs.push(sprite);
    }
    return (time,throttle,active)=>{
        const origin=root.worldToLocal(socket.node.getWorldPosition(new THREE.Vector3()));
        for(let i=0;i<puffs.length;i++){
            const sprite=puffs[i],phase=wrap(time*.95-i/7,1);
            sprite.visible=active;
            sprite.position.copy(origin);
            sprite.position.y+=phase*.48;
            sprite.position.x+=phase*.20+Math.sin(phase*5+i)*phase*.055;
            sprite.position.z+=phase*.12;
            sprite.scale.setScalar(.115+phase*.23);
            const pulse=(.76+.24*Math.sin(time*TAU*1.5+i*.42))*(.72+.28*throttle);
            sprite.material.opacity=active? Math.sin(phase*Math.PI)*.92*pulse:0;
        }
    };
}

function rootDirection(root,part,localAxis) {
    const rootQ=root.getWorldQuaternion(new THREE.Quaternion()).invert();
    return localAxis.clone().applyQuaternion(part.node.getWorldQuaternion(new THREE.Quaternion()))
        .applyQuaternion(rootQ).normalize();
}
function placeAtRoot(root,node,point) {
    node.position.copy(node.parent.worldToLocal(root.localToWorld(point.clone())));
}

function lidMotion(root,lid) {
    if(!lid)return ()=>{};
    const lift=axis(lid.metadata.lift_axis_web,Y);
    const height=lid.bounds.isEmpty()?0:lid.bounds.getSize(new THREE.Vector3()).y;
    const stroke=Math.min(.028,height*.35);
    return pulse=>{
        placeAtRoot(root,lid.node,lid.rootCenter.clone().addScaledVector(lift,pulse*stroke));
        rotate(lid,pulse*.055);
    };
}

function rodMover(root,rod,piston,crank,data) {
    const unavailable={update:()=>{},angle:()=>0,complete:false};
    if(!rod||!piston||!crank)return unavailable;
    // Endpoints are measured from the documented root-local pin coordinates.
    const rodMeta=rod.metadata;
    const pistonMeta=piston.metadata;
    const pin=vector(crank.metadata.phase_zero_pin_web || crank.metadata.pin_web || crank.metadata.pin ||
        rodMeta.crank_pin_web || crank.metadata.crankPin || data.crankPin) || rod.rootCenter;
    if(Number.isFinite(crank.metadata.crank_pin_x_web))pin.x=crank.metadata.crank_pin_x_web;
    const upper=vector(rodMeta.endpoint_web || rodMeta.pistonEnd || rodMeta.upperEnd || rodMeta.endpointA || pistonMeta.pin);
    const lower=vector(rodMeta.crankEnd || rodMeta.lowerEnd || rodMeta.endpointB) || pin;
    if(!upper || !lower || !pin)return unavailable;
    const pistonRest=piston.position.clone();
    const crankCenter=crank.rootCenter;
    const kAxis=rootDirection(root,crank,crank.axis);
    const pAxis=rootDirection(root,piston,piston.axis);
    const connector=upper.clone().sub(lower);
    const originalLength=connector.length();
    if(originalLength<1e-5)return unavailable;
    const restAxis=connector.clone().normalize();
    const restOffset=rod.rootCenter.clone().sub(lower);
    const rodWorldQ=rod.node.getWorldQuaternion(new THREE.Quaternion());
    const rootQ=root.getWorldQuaternion(new THREE.Quaternion());
    const restRootQ=rootQ.clone().invert().multiply(rodWorldQ);
    function pinAt(angle){
        return pin.clone().sub(crankCenter).applyAxisAngle(kAxis,angle).add(crankCenter);
    }
    function reachable(angle){
        const gap=upper.clone().sub(pinAt(angle));
        return gap.addScaledVector(pAxis,-gap.dot(pAxis)).length()<=originalLength+1e-5;
    }
    let complete=true,limits=[Math.PI,Math.PI];
    for(let sign of [-1,1]){
        for(let i=1;i<=180;i++){
            if(!reachable(sign*i*Math.PI/180)){
                complete=false;
                limits[sign<0?0:1]=(i-1)*Math.PI/180;
                break;
            }
        }
    }
    // For a provisional impossible rod, show only its physically reachable
    // range instead of letting a disconnected endpoint or stretching mesh hide the issue.
    const angle=raw=>complete?raw:Math.sin(raw)*Math.min(...limits)*.94;
    function update(angle){
        const movingPin=pinAt(angle);
        const gap=upper.clone().sub(movingPin);
        const parallel=gap.dot(pAxis);
        const perpendicular=gap.clone().addScaledVector(pAxis,-parallel);
        const reach=Math.sqrt(Math.max(0,originalLength*originalLength-perpendicular.lengthSq()));
        const extension=(parallel>=0?1:-1)*reach-parallel;
        piston.node.position.copy(pistonRest)
            .addScaledVector(piston.axis.clone().applyQuaternion(piston.quaternion),extension);
        const movingUpper=upper.clone().addScaledVector(pAxis,extension);
        const pose=new THREE.Quaternion().setFromUnitVectors(restAxis,movingUpper.clone().sub(movingPin).normalize());
        const rodCenter=restOffset.clone().applyQuaternion(pose).add(movingPin);
        placeAtRoot(root,rod.node,rodCenter);
        const targetQ=root.getWorldQuaternion(new THREE.Quaternion()).multiply(pose).multiply(restRootQ);
        const parentQ=rod.node.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
        rod.node.quaternion.copy(parentQ.multiply(targetQ));
    }
    return {update,angle,complete};
}

function pointFrom(part,...keys) {
    for(const key of keys){const point=vector(part?.metadata[key]);if(point)return point;}
    return null;
}

function radial(center,contact,axis) {
    const delta=contact.clone().sub(center);
    return delta.addScaledVector(axis,-delta.dot(axis));
}

// Friction contacts are signed by their tangent velocities, so mirrored
// vertical spindles can drive the two rear discs in the same direction.
function frictionRatio(root,spindle,disc,contact) {
    if(!spindle||!disc||!contact)return null;
    const spindleAxis=rootDirection(root,spindle,spindle.axis),discAxis=rootDirection(root,disc,disc.axis);
    const motorVelocity=spindleAxis.cross(radial(spindle.rootCenter,contact,spindleAxis));
    const discVelocity=discAxis.cross(radial(disc.rootCenter,contact,discAxis));
    if(motorVelocity.lengthSq()<1e-9||discVelocity.lengthSq()<1e-9)return null;
    const factor=discVelocity.dot(motorVelocity)/motorVelocity.lengthSq();
    if(discVelocity.clone().addScaledVector(motorVelocity,-factor).length()>.003)return null;
    return factor;
}

// Root-space contact and pivot are preserved separately. During stance the
// angular motion of the sole is exactly that of the tread; the return lifts it.
function cylindricalPaw(root,paw,drum,drumAxis,trackRadius) {
    const contact=pointFrom(paw,'contact_web','rest_contact_web','sole_web');
    if(!contact||!(trackRadius>0)||!paw||!drum)return null;
    const fromCenter=contact.clone().sub(drum.rootCenter);
    const axial=drumAxis.clone().multiplyScalar(fromCenter.dot(drumAxis));
    const radialRest=fromCenter.clone().sub(axial).normalize();
    const sole=contact.clone().sub(paw.rootCenter);
    const amplitude=pawArc(trackRadius);
    return (drumAngle,offset,neutral)=>{
        const t=wrap(drumAngle/(2*amplitude/PAW_DUTY)+offset,1);
        const stance=t<PAW_DUTY;
        const progress=stance?t/PAW_DUTY:(t-PAW_DUTY)/(1-PAW_DUTY);
        const arc=neutral?0:stance?THREE.MathUtils.lerp(-amplitude,amplitude,progress):THREE.MathUtils.lerp(amplitude,-amplitude,progress);
        const lift=neutral||stance?0:Math.sin(progress*Math.PI)*.025;
        const rotation=new THREE.Quaternion().setFromAxisAngle(drumAxis,arc);
        const target=radialRest.clone().applyQuaternion(rotation).multiplyScalar(trackRadius-lift).add(axial).add(drum.rootCenter);
        const pivot=target.sub(sole.clone().applyQuaternion(rotation));
        placeAtRoot(root,paw.node,pivot);
        const rootRotation=root.getWorldQuaternion(new THREE.Quaternion());
        const worldDelta=rootRotation.clone().multiply(rotation).multiply(rootRotation.invert());
        const parentRotation=paw.node.parent.getWorldQuaternion(new THREE.Quaternion());
        const localDelta=parentRotation.clone().invert().multiply(worldDelta).multiply(parentRotation);
        paw.node.quaternion.copy(localDelta.multiply(paw.quaternion));
    };
}

function phaseMarker(root,part,owned) {
    if(!part||part.bounds.isEmpty())return;
    // Mark actual mesh vertices in the lower and upper portions, so marks
    // attach to the roller and wire even if their bounding boxes are hollow.
    const middle=part.bounds.getCenter(new THREE.Vector3()).y;
    const extrema=[null,null];
    part.node.traverse(mesh=>{
        if(!mesh.isMesh||!mesh.geometry.attributes.position)return;
        mesh.updateWorldMatrix(true,false);
        const position=mesh.geometry.attributes.position;
        for(let i=0;i<position.count;i++){
            const p=root.worldToLocal(mesh.localToWorld(new THREE.Vector3().fromBufferAttribute(position,i)));
            const index=p.y<middle?0:1;
            if(!extrema[index]||p.x>extrema[index].x)extrema[index]=p;
        }
    });
    const geometry=new THREE.SphereGeometry(.009,8,5),material=new THREE.MeshStandardMaterial({color:0xf2cf72,roughness:.58});
    owned.push(geometry,material);
    for(const position of extrema.filter(Boolean)){
        const marker=new THREE.Mesh(geometry,material);marker.name='Mixer rotating phase mark';
        part.node.add(marker);marker.position.copy(part.node.worldToLocal(root.localToWorld(position)));owned.push(marker);
    }
}

function beltMarkers(root,belt,path,owned) {
    if(!belt||!path)return null;
    const count=Math.max(8,Math.round(path.length/.075));
    const geometry=new THREE.BoxGeometry(.008,.024,.012);
    const material=new THREE.MeshStandardMaterial({color:0xf0d6a4,roughness:.7});
    const markers=new THREE.InstancedMesh(geometry,material,count);
    markers.name='Hamster moving belt marks';markers.frustumCulled=false;
    root.add(markers);owned.push(markers,geometry,material);
    const point=new THREE.Vector3(),tangent=new THREE.Vector3(),rotation=new THREE.Quaternion(),matrix=new THREE.Matrix4();
    const face=belt.bounds.max.x+.003;
    return travel=>{
        for(let i=0;i<count;i++){
            path.at(i*path.length/count+travel,point,tangent);point.x=face;
            rotation.setFromUnitVectors(Y,tangent);
            matrix.compose(point,rotation,new THREE.Vector3(1,1,1));markers.setMatrixAt(i,matrix);
        }
        markers.instanceMatrix.needsUpdate=true;
    };
}

function sawReferenceLink(root,path,owned) {
    if(!path)return ()=>{};
    const geometry=new THREE.BoxGeometry(.008,.023,.016);
    const material=new THREE.MeshStandardMaterial({color:0xe9bc64,metalness:.55,roughness:.48});
    const reference=new THREE.Mesh(geometry,material);reference.name='Saw moving reference link';
    root.add(reference);owned.push(reference,geometry,material);
    const point=new THREE.Vector3(),tangent=new THREE.Vector3();
    return travel=>{
        path.at(travel,point,tangent);
        point.x+=Math.sign(point.x||1)*.009;
        reference.position.copy(point);reference.quaternion.setFromUnitVectors(Y,tangent);
    };
}

export function createMechanism(kind,root,metadata=null) {
    if(!['mixer','kettle','saw','hamster'].includes(kind))throw new RangeError('Unknown mechanism '+kind);
    const data=describe(metadata,kind),parts=[],owned=[],cleanup=[],missing=[];
    function bind(label,names,fallback=X,required=true){
        const node=names.map(name=>root.getObjectByName(name)).find(Boolean);
        if(!node){if(required)missing.push(label);return null;}
        const part=restNode(root,node,{...node.userData,...getPartMeta(data,node.name)},fallback);
        parts.push(part);return part;
    }
    function pair(prefix,side,other,axis,required=true){
        return bind(`${prefix}_${side}`,[`${prefix}_${side}`,`${prefix}_${other}`,`${prefix}${side}`,`${prefix}${other}`],axis,required);
    }
    let animate;
    if(kind==='mixer'){
        const contacts=['L','R'].map((side,i)=>{
            const other=i===0?'Left':'Right';
            const spindle=pair('Mixer_Whisk',side,other,Y);
            const roller=pair('Mixer_Roller',side,other,Y,false);
            const disc=pair('Mixer_Disc',side,other,X);
            const contact=pointFrom(roller,'contact_web','contact_point_web')||pointFrom(spindle,'contact_web','contact_point_web')||pointFrom(disc,'contact_web','contact_point_web');
            const ratio=frictionRatio(root,roller||spindle,disc,contact);
            if(ratio===null)missing.push(`Mixer ${side}: friction contact geometry`);
            phaseMarker(root,spindle,owned);
            if(roller&&roller.node.parent!==spindle?.node)phaseMarker(root,roller,owned);
            return {spindle,roller,disc,ratio};
        });
        animate=angle=>contacts.forEach(({spindle,roller,disc,ratio})=>{
            rotate(disc,angle);
            if(ratio===null)return;
            rotate(spindle,angle*ratio);
            if(roller&&roller.node.parent!==spindle?.node)rotate(roller,angle*ratio);
        });
    }else if(kind==='kettle'){
        const cylinders=['L','R'].map((side,i)=>{
            const other=i===0?'Left':'Right';
            const crank=pair('Kettle_Crank',side,other,X),piston=pair('Kettle_Piston',side,other,Z),rod=pair('Kettle_Rod',side,other,X);
            const linkage=rodMover(root,rod,piston,crank,data);
            if(!linkage.complete)missing.push(`Kettle ${side}: full crank rotation`);
            return {crank,linkage};
        });
        const lid=bind('Kettle lid',['Kettle_Lid']),gauge=bind('Kettle gauge needle',['Kettle_GaugeNeedle','Kettle_ManometerNeedle','Kettle_Needle'],Z);
        const socket=bind('Kettle steam',['Kettle_SteamSocket','Kettle_SteamValve'],Y);
        const valve=bind('Kettle valve',['Kettle_Valve'],Y,false);
        const moveLid=lidMotion(root,lid),puffs=steam(root,socket,owned);
        animate=(angle,state)=>{
            cylinders.forEach(({crank,linkage})=>{if(linkage.complete){rotate(crank,angle);linkage.update(angle);}});
            // Phase offset is embodied by the two real rest pin locations.
            const pulse=.5+.5*Math.sin(angle*2);
            moveLid(pulse*state.throttle);
            const sweep=gauge?.metadata.sweep_degrees;
            const span=Array.isArray(sweep)?(sweep[1]-sweep[0])*Math.PI/180:.9;
            rotate(gauge,(pulse-.5)*span*.65*state.throttle);
            if(valve?.metadata.axis_web)rotate(valve,pulse*.16*state.throttle);
            puffs(state.elapsed||0,state.throttle,state.running||state.elapsed>0);
        };
    }else if(kind==='saw'){
        const axle=bind('Saw rear ring',['Saw_AxleSprocket','Saw_WheelRing','Saw_RearRing']);
        const output=bind('Saw motor sprocket',['Saw_OutputSprocket','Saw_DriveSprocket']);
        const idler=bind('Saw guide roller',['Saw_Idler','Saw_Tensioner','Saw_IdlerSprocket'],X,false);
        const chain=bind('Saw single chain',['Saw_Chain','Saw_ChainLinks']);
        const path=chain&&pathFrom(data,chain.node.name,chain);
        const links=realChain(root,path,chain);
        if(!links)missing.push('Saw continuous real chain geometry');
        else cleanup.push(links.dispose);
        const ratio=radius(axle)/radius(output),direction=chain?.metadata.forward_path_sign? -chain.metadata.forward_path_sign:pathDirection(path,output,axle);
        const reference=chain?.metadata.link_rest_centers_web?()=>{}:sawReferenceLink(root,path,owned);
        if(!Number.isFinite(ratio)||!(ratio>0))missing.push('Saw sprocket radii');
        animate=angle=>{
            rotate(axle,angle);
            if(Number.isFinite(ratio))rotate(output,angle*ratio);
            if(radius(idler)>0)rotate(idler,angle*radius(axle)/radius(idler));
            const travel=direction*angle*radius(axle);
            links?.update(travel);reference(travel);
        };
    }else{
        const drum=bind('Hamster drum',['Hamster_Drum'],Z),body=bind('Hamster body',['Hamster_Body'],Y,false);
        const axle=bind('Hamster axle pulley',['Hamster_AxlePulley'],X);
        const output=bind('Hamster output pulley',['Hamster_OutputPulley','Hamster_IntermediatePulley'],X);
        const bevelX=bind('Hamster transverse bevel',['Hamster_BevelOutput'],X);
        const bevelZ=bind('Hamster longitudinal bevel',['Hamster_BevelInput'],Z);
        const belt=bind('Hamster short belt',['Hamster_Belt']);
        const path=belt&&pathFrom(data,belt.node.name,belt);
        const marks=beltMarkers(root,belt,path,owned);
        if(!marks)missing.push('Hamster short belt closed path');
        const beltDirection=pathDirection(path,output,axle);
        const drumAxis=drum?rootDirection(root,drum,drum.axis):Z;
        const trackRadius=drum?.metadata.running_surface_inner_radius;
        const facing=pointFrom(drum,'animal_facing_web')||pointFrom(body,'animal_facing_web','facing_web');
        const sign=facing?Math.sign(new THREE.Vector3().crossVectors(drumAxis,Y.clone().negate()).dot(facing))*-1:0;
        const beltRatio=radius(axle)/radius(output);
        const bevelRatio=(bevelX?.metadata.teeth||radius(bevelX))/(bevelZ?.metadata.teeth||radius(bevelZ));
        const ratio=beltRatio*bevelRatio;
        if(!sign||!(ratio>0)||!Number.isFinite(ratio))missing.push('Hamster direction or transmission ratio');
        const paws=['FL','FR','RL','RR'].map(name=>{
            const paw=bind('Hamster paw '+name,['Hamster_Paw_'+name],Z);
            const move=cylindricalPaw(root,paw,drum,drumAxis,trackRadius);
            if(!move)missing.push('Hamster paw contact '+name);
            return move;
        });
        animate=(angle,state)=>{
            rotate(axle,angle);
            if(!sign||!Number.isFinite(ratio))return;
            const intermediate=angle*beltRatio,drumAngle=-angle*ratio*sign;
            rotate(output,intermediate);
            if(bevelX)rotate(bevelX,intermediate*rootDirection(root,bevelX,bevelX.axis).dot(X));
            rotate(bevelZ,drumAngle);rotate(drum,drumAngle);
            marks?.(beltDirection*angle*radius(axle));
            if(body)body.node.position.copy(body.position).addScaledVector(Y,Math.abs(Math.sin(drumAngle*12))*.005);
            paws.forEach((move,i)=>move?.(drumAngle,[0,.5,.5,0][i],!state.running&&state.wheelAngle===0));
        };
    }
    return {
        missing,
        update(state){animate(Number.isFinite(state.wheelAngle)?-state.wheelAngle:0,state);},
        dispose(){
            for(const release of cleanup)release();
            for(const part of parts){part.node.position.copy(part.position);part.node.quaternion.copy(part.quaternion);}
            for(const resource of owned){if(resource.isObject3D)resource.removeFromParent();else resource.dispose?.();}
        }
    };
}

