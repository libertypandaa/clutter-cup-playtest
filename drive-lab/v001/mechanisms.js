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

function measuredBeltPath(a,b) {
    if (!a || !b) return null;
    const ca=a.rootCenter, cb=b.rootCenter, ra=radius(a), rb=radius(b);
    const dy=cb.y-ca.y,dz=cb.z-ca.z,d=Math.hypot(dy,dz);
    if(ra<=0||rb<=0||d<=Math.abs(ra-rb))return null;
    const theta=Math.atan2(dz,dy), offset=Math.acos((ra-rb)/d);
    const plus=theta+offset, minus=theta-offset;
    const point=(c,r,t)=>new THREE.Vector3((ca.x+cb.x)*.5,c.y+r*Math.cos(t),c.z+r*Math.sin(t));
    const points=[point(ca,ra,plus),point(cb,rb,plus)];
    function arc(c,r,start,end){
        const delta=wrap(start-end,TAU);
        for(let i=1;i<=32;i++)points.push(point(c,r,start-delta*i/32));
    }
    arc(cb,rb,plus,minus);
    points.push(point(ca,ra,minus));
    arc(ca,ra,minus,plus);
    return loop(points);
}

// Internal tangents reverse the driven pulley. The two free spans are
// displaced axially at their crossing, keeping the finite-width belt apart.
function crossedHamsterBelt(root,axle,output,belt,owned,cleanup) {
    if(!axle||!output||!belt)return null;
    const a=axle.rootCenter,b=output.rootCenter,ra=radius(axle),rb=radius(output);
    const dy=b.y-a.y,dz=b.z-a.z,d=Math.hypot(dy,dz);
    if(!(ra>0&&rb>0&&d>ra+rb))return null;
    const theta=Math.atan2(dz,dy),offset=Math.acos((ra+rb)/d);
    const plus=theta+offset,minus=theta-offset;
    const width=belt.metadata.width||.028,thickness=.012,clearance=width*.5+.012;
    const point=(center,r,angle)=>new THREE.Vector3(center.x,center.y+r*Math.cos(angle),center.z+r*Math.sin(angle));
    const points=[point(a,ra,plus)];
    function span(end,side){
        const start=points.at(-1).clone();
        for(let i=1;i<=40;i++){
            const t=i/40,p=start.clone().lerp(end,t);
            p.x+=side*clearance*Math.sin(Math.PI*t)**2;
            points.push(p);
        }
    }
    function arc(center,r,start,end,sign){
        const delta=wrap(sign*(end-start),TAU);
        for(let i=1;i<=40;i++)points.push(point(center,r,start+sign*delta*i/40));
    }
    span(point(b,rb,plus+Math.PI),1);
    arc(b,rb,plus+Math.PI,minus+Math.PI,1);
    span(point(a,ra,minus),-1);
    arc(a,ra,minus,plus,-1);
    points.pop();
    const path=loop(points);
    if(!path)return null;

    const geometry=new THREE.BufferGeometry(),vertices=[],indices=[];
    const frame=(tangent)=>{
        const across=X.clone().addScaledVector(tangent,-X.dot(tangent)).normalize();
        return {across,normal:new THREE.Vector3().crossVectors(tangent,across).normalize()};
    };
    for(let i=0;i<points.length;i++){
        const tangent=points[(i+1)%points.length].clone().sub(points[(i+points.length-1)%points.length]).normalize();
        const {across,normal}=frame(tangent);
        for(const [w,h] of [[-1,-1],[1,-1],[1,1],[-1,1]])
            vertices.push(...points[i].clone().addScaledVector(across,w*width*.5).addScaledVector(normal,h*thickness*.5).toArray());
        const next=(i+1)%points.length;
        for(let j=0;j<4;j++){
            const k=(j+1)%4;
            indices.push(i*4+j,next*4+j,next*4+k,i*4+j,next*4+k,i*4+k);
        }
    }
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    geometry.setIndex(indices);geometry.computeVertexNormals();
    const material=new THREE.MeshStandardMaterial({color:0x38312b,roughness:.88,side:THREE.DoubleSide});
    const crossed=new THREE.Mesh(geometry,material);crossed.name='Hamster_CrossedBelt';
    const visible=belt.node.visible;belt.node.visible=false;
    cleanup.push(()=>{belt.node.visible=visible;});
    root.add(crossed);owned.push(crossed,geometry,material);

    const count=Math.max(12,Math.round(path.length/.09));
    const markerGeometry=new THREE.BoxGeometry(.008,.028,.014);
    const markerMaterial=new THREE.MeshStandardMaterial({color:0xf0d6a4,roughness:.7});
    const markers=new THREE.InstancedMesh(markerGeometry,markerMaterial,count);
    markers.name='Hamster_CrossedBeltMarkers';markers.frustumCulled=false;
    root.add(markers);owned.push(markers,markerGeometry,markerMaterial);
    const position=new THREE.Vector3(),tangent=new THREE.Vector3(),matrix=new THREE.Matrix4();
    return travel=>{
        for(let i=0;i<count;i++){
            path.at(i*path.length/count+travel,position,tangent);
            const {across,normal}=frame(tangent);
            position.addScaledVector(across,width*.5+.003);
            matrix.makeBasis(across,tangent,normal.clone().negate());matrix.setPosition(position);
            markers.setMatrixAt(i,matrix);
        }
        markers.instanceMatrix.needsUpdate=true;
    };
}

function pathFrom(data,name,part) {
    const meta={...part?.metadata,...getPartMeta(data,name)};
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
function realBeltMarks(root,path,carrier) {
    if(!path||!carrier)return null;
    const marks=[];
    carrier.node.traverse(node=>{
        if(!node.isMesh||!node.name.startsWith('Mixer_BeltMark_'))return;
        const center=rootBounds(root,node).getCenter(new THREE.Vector3());
        const offset=path.nearest(center),point=new THREE.Vector3(),tangent=new THREE.Vector3();
        path.at(offset,point,tangent);
        marks.push({node,offset,point,tangent,origin:root.worldToLocal(node.getWorldPosition(new THREE.Vector3())),
            position:node.position.clone(),quaternion:node.quaternion.clone(),
            rootQ:root.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(node.getWorldQuaternion(new THREE.Quaternion()))});
    });
    if(!marks.length)return null;
    const point=new THREE.Vector3(),tangent=new THREE.Vector3(),turn=new THREE.Quaternion();
    return {
        update(travel){
            for(const mark of marks){
                path.at(mark.offset+travel,point,tangent);
                turn.setFromAxisAngle(X,pathTurn(mark.tangent,tangent));
                placeAtRoot(root,mark.node,mark.origin.clone().sub(mark.point).applyQuaternion(turn).add(point));
                const global=root.getWorldQuaternion(new THREE.Quaternion()).multiply(turn).multiply(mark.rootQ);
                mark.node.quaternion.copy(mark.node.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(global));
            }
        },
        dispose(){for(const mark of marks){
            mark.node.position.copy(mark.position);
            mark.node.quaternion.copy(mark.quaternion);
        }}
    };
}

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
    const mesh=root.getObjectByName('Saw_ChainLinks');
    if(!path||!carrier||!mesh?.isMesh)return null;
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

function motionMarkers(root,path,carrier,chain,owned) {
    if(!path || !carrier || carrier.bounds.isEmpty())return null;
    const size=carrier.bounds.getSize(new THREE.Vector3());
    const external=carrier.bounds.getCenter(new THREE.Vector3()).x<0?-1:1;
    const face=external<0?carrier.bounds.min.x:carrier.bounds.max.x;
    const count=chain?Math.max(16,Math.round(path.length/.045)):Math.max(12,Math.round(path.length/.095));
    const pitch=path.length/count;
    const geometry=chain
        ? new THREE.TorusGeometry(pitch*.24,pitch*.075,5,10).rotateY(Math.PI/2).scale(1,1.48,1)
        : new THREE.BoxGeometry(Math.max(.008,size.x*.09),pitch*.38,pitch*.19);
    const material=new THREE.MeshStandardMaterial({
        color:chain?0xc1bcb0:0xf0d6a4, metalness:chain?.76:.04, roughness:chain?.36:.62
    });
    const instance=new THREE.InstancedMesh(geometry,material,count);
    instance.name=chain?'Animated chain link highlights':'Moving belt markers';
    instance.frustumCulled=false;
    root.add(instance);
    owned.push(instance,geometry,material);
    const position=new THREE.Vector3(),tangent=new THREE.Vector3(),rotation=new THREE.Quaternion(),matrix=new THREE.Matrix4();
    const scale=new THREE.Vector3(1,1,1);
    return travel=>{
        for(let i=0;i<count;i++){
            path.at(i*pitch+travel,position,tangent);
            position.x=face+external*.004;
            rotation.setFromUnitVectors(Y,tangent);
            matrix.compose(position,rotation,scale);
            instance.setMatrixAt(i,matrix);
        }
        instance.instanceMatrix.needsUpdate=true;
    };
}

function steam(root,socket,owned) {
    if (!socket || typeof document==='undefined') return ()=>{};
    const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
    const ctx=canvas.getContext('2d');
    const radial=ctx.createRadialGradient(32,32,0,32,32,31);
    radial.addColorStop(0,'rgba(255,247,220,0.92)');
    radial.addColorStop(.35,'rgba(255,248,229,0.65)');
    radial.addColorStop(1,'rgba(255,255,255,0)');
    ctx.fillStyle=radial;ctx.fillRect(0,0,64,64);
    const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
    owned.push(texture);
    const puffs=[];
    for(let i=0;i<7;i++){
        const material=new THREE.SpriteMaterial({map:texture,transparent:true,depthWrite:false,opacity:0});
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
            sprite.position.y+=phase*.34;
            sprite.position.x+=Math.sin(phase*5+i)*phase*.055;
            sprite.position.z+=phase*.045;
            sprite.scale.setScalar(.07+phase*.15);
            const pulse=(.65+.35*Math.sin(time*TAU*1.5+i*.42))*Math.max(.30,throttle);
            sprite.material.opacity=active? Math.sin(phase*Math.PI)*.48*pulse:0;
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

function starterPull(root,starter,owned) {
    if(!starter)return ()=>{};
    const attachment=vector(starter.metadata.rest_attachment_web);
    const direction=vector(starter.metadata.pull_axis_web);
    if(!attachment||!direction)return ()=>{};
    direction.normalize();
    const original=starter.rootCenter;
    const gap=original.distanceTo(attachment);
    const stroke=starter.metadata.stroke_m ?? gap*1.4;
    const geometry=new THREE.CylinderGeometry(.006,.006,1,8);
    const material=new THREE.MeshStandardMaterial({color:0x332d26,roughness:.82});
    const cord=new THREE.Mesh(geometry,material);
    cord.name='Starter cord between mount and grip';
    root.add(cord);owned.push(cord,geometry,material);
    return value=>{
        const tip=original.clone().addScaledVector(direction,stroke*value);
        placeAtRoot(root,starter.node,tip);
        const line=tip.clone().sub(attachment);
        cord.position.copy(attachment).addScaledVector(line,.5);
        cord.scale.y=line.length();
        cord.visible=cord.scale.y>.005;
        cord.quaternion.setFromUnitVectors(Y,line.normalize());
    };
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

function pawMotion(root,paw,drum) {
    const contact=vector(paw?.metadata.contact_web);
    const trackRadius=drum?.metadata.running_surface_inner_radius;
    if(!paw||!contact||!(trackRadius>0))return null;
    const center=drum.rootCenter;
    const neutral=Math.atan2(contact.z-center.z,contact.y-center.y);
    const sole=contact.clone().sub(paw.rootCenter);
    const restAngle=Math.atan2(sole.z,sole.y);
    const amplitude=pawArc(trackRadius);
    return (phase,direction,neutralOnly)=>{
        const t=wrap(phase,1),stance=t<PAW_DUTY;
        const segment=stance?t/PAW_DUTY:(t-PAW_DUTY)/(1-PAW_DUTY);
        const arc=neutralOnly?0:(stance?THREE.MathUtils.lerp(-amplitude,amplitude,segment)
            :THREE.MathUtils.lerp(amplitude,-amplitude,segment))*direction;
        const lift=neutralOnly||stance?0:Math.sin(segment*Math.PI)*.025;
        const target=new THREE.Vector3(contact.x,
            center.y+Math.cos(neutral+arc)*(trackRadius-lift),
            center.z+Math.sin(neutral+arc)*(trackRadius-lift));
        const toward=target.clone().sub(paw.rootCenter);
        let turn=Math.atan2(toward.z,toward.y)-restAngle;
        turn=Math.atan2(Math.sin(turn),Math.cos(turn));
        const rotation=THREE.MathUtils.clamp(turn,-.20,.20);
        const posedSole=sole.clone().applyAxisAngle(X,rotation);
        const joint=target.clone().sub(posedSole);
        placeAtRoot(root,paw.node,joint);
        rotate(paw,rotation);
    };
}

function repairBakedChildren(root,pivot,cleanup) {
    // A provisional factory export placed these mesh vertices in root space
    // and then also set their parent pivot translation. Correct only detected
    // baked children; a subsequent proper pivot-local export is untouched.
    if(!['Kettle_Crank','Kettle_Piston','Kettle_Rod','Kettle_Lid','Saw_Starter'].includes(pivot.name))return;
    root.updateWorldMatrix(true,true);
    const origin=root.worldToLocal(pivot.getWorldPosition(new THREE.Vector3()));
    for(const child of pivot.children){
        if(!child.isMesh||child.position.lengthSq()>1e-8)continue;
        child.geometry.computeBoundingBox();
        const center=child.geometry.boundingBox.getCenter(new THREE.Vector3());
        const extent=child.geometry.boundingBox.getSize(new THREE.Vector3()).length();
        if(center.length()<.35||center.distanceTo(origin)>Math.max(.24,extent*.75))continue;
        const original=child.position.clone();
        child.position.copy(pivot.worldToLocal(root.localToWorld(new THREE.Vector3())));
        cleanup.push(()=>child.position.copy(original));
    }
}

function rodMover(root,rod,piston,crank,data) {
    const unavailable={update:()=>{},angle:()=>0,complete:false};
    if(!rod||!piston||!crank)return unavailable;
    // Endpoints are measured from the documented root-local pin coordinates.
    const rodMeta=rod.metadata;
    const pistonMeta=piston.metadata;
    const pin=vector(crank.metadata.phase_zero_pin_web || crank.metadata.pin_web || crank.metadata.pin ||
        rodMeta.crank_pin_web || crank.metadata.crankPin || data.crankPin) || rod.rootCenter;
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

export function createMechanism(kind,root,metadata=null) {
    if (!['mixer','kettle','saw','hamster'].includes(kind)) throw new RangeError('Unknown mechanism '+kind);
    const data=describe(metadata,kind);
    const parts=[],owned=[],cleanup=[],missing=[];
    function bind(name,fallback=X) {
        const node=root.getObjectByName(name);
        if(!node){missing.push(name);return null;}
        repairBakedChildren(root,node,cleanup);
        const part=restNode(root,node,{...node.userData,...getPartMeta(data,name)},fallback);
        parts.push(part);
        return part;
    }

    function pulleyDrive(prefix,beltName,chain=false) {
        const out=bind(prefix+(chain?'_OutputSprocket':'_OutputPulley'));
        const axle=bind(prefix+(chain?'_AxleSprocket':'_AxlePulley'));
        const belt=bind(beltName);
        const path=pathFrom(data,beltName,belt)||measuredBeltPath(out,axle);
        const real=chain?realChain(root,path,belt):realBeltMarks(root,path,belt);
        if(real)cleanup.push(real.dispose);
        const markers=real?real.update:motionMarkers(root,path,belt,chain,owned);
        const direction=pathDirection(path,out,axle);
        const outRadius=radius(out), axleRadius=radius(axle);
        const ratio=outRadius>0&&axleRadius>0?axleRadius/outRadius:1;
        return angle=>{
            rotate(axle,angle);
            rotate(out,angle*ratio);
            markers?.(direction*angle*axleRadius);
        };
    }

    let animate;
    if(kind==='mixer') {
        const turn=pulleyDrive('Mixer','Mixer_Belt');
        animate=state=>turn(state.wheelAngle);
    } else if(kind==='saw') {
        const turn=pulleyDrive('Saw','Saw_Chain',true);
        const starter=bind('Saw_Starter',Z);
        const pullStarter=starterPull(root,starter,owned);
        animate=state=>{
            turn(state.wheelAngle);
            const buildTime=state.age;
            const pull=Math.max(0,Math.sin(Math.PI*Math.min(1,buildTime/.65)));
            pullStarter(pull);
        };
    } else if(kind==='kettle') {
        const lid=bind('Kettle_Lid');
        const socket=bind('Kettle_SteamSocket',Y);
        const piston=bind('Kettle_Piston',Y);
        const rod=bind('Kettle_Rod');
        const crank=bind('Kettle_Crank');
        const driveRod=rodMover(root,rod,piston,crank,data);
        const moveLid=lidMotion(root,lid);
        if(!driveRod.complete)missing.push('Kettle crank geometry: full rotation unreachable');
        if(lid&&lid.bounds.isEmpty())missing.push('Kettle_Lid: empty geometry');
        const steamPuffs=steam(root,socket,owned);
        animate=state=>{
            const phase=driveRod.angle(state.wheelAngle);
            rotate(crank,phase);
            driveRod.update(phase);
            moveLid(Math.max(0,Math.sin(state.wheelAngle*2))*state.throttle);
            steamPuffs(state.age,state.throttle,state.running||state.age>0);
        };
    } else {
        const drum=bind('Hamster_Drum');
        const body=bind('Hamster_Body',Y);
        const paws=['FL','FR','RL','RR'].map(name=>bind('Hamster_Paw_'+name));
        const pawMoves=paws.map(paw=>pawMotion(root,paw,drum));
        const axle=bind('Hamster_AxlePulley'),output=bind('Hamster_OutputPulley'),belt=bind('Hamster_Belt');
        const crossed=crossedHamsterBelt(root,axle,output,belt,owned,cleanup);
        if(!crossed)missing.push('Hamster crossed belt: invalid pulley geometry');
        const drumRadius=radius(drum);
        const drumRatio=radius(output)>0&&radius(axle)>0?radius(axle)/radius(output):1;
        animate=state=>{
            rotate(axle,state.wheelAngle);
            const drumAngle=-state.wheelAngle*drumRatio;
            rotate(output,drumAngle);
            rotate(drum,drumAngle);
            crossed?.(-state.wheelAngle*radius(axle));
            const trackRadius=drum?.metadata.running_surface_inner_radius;
            // A planted sole travels exactly the same angular distance as the
            // tread. The remaining cycle is the brief inward return.
            const cycle=trackRadius>0?drumAngle/(2*pawArc(trackRadius)/PAW_DUTY):null;
            const phase=cycle!==null?cycle*TAU:drumAngle*(drumRadius>0?drumRadius/.065:6);
            if(body)body.node.position.copy(body.position).addScaledVector(Y,
                !state.running&&state.age===0?0:(1-Math.cos(phase*2))*.007);
            paws.forEach((paw,i)=>{
                if(!paw)return;
                if(pawMoves[i]){
                    pawMoves[i](cycle+[0,.5,.5,0][i],1,!state.running&&state.age===0);
                    return;
                }
                const p=phase+([0,Math.PI,Math.PI,0][i]);
                paw.node.position.copy(paw.position).addScaledVector(Y,Math.max(0,Math.sin(p))*.028)
                    .addScaledVector(Z,Math.cos(p)*.028);
                rotate(paw,Math.sin(p)*(12*Math.PI/180));
            });
        };
    }

    let age=0;
    const update=state=>{
        age+=state.running?Math.max(0,state.dt||0):0;
        animate({...state,age,wheelAngle:Number.isFinite(state.wheelAngle)?-state.wheelAngle:0,
            throttle:THREE.MathUtils.clamp(state.throttle||0,0,1)});
    };
    update({dt:0,running:false,wheelAngle:0,throttle:0});
    return {
        update, missing,
        dispose(){
            for(const release of cleanup)release();
            for(const part of parts){
                part.node.position.copy(part.position);
                part.node.quaternion.copy(part.quaternion);
            }
            for(const resource of owned){
                if(resource.isObject3D)resource.removeFromParent();
                else resource.dispose?.();
            }
        }
    };
}
