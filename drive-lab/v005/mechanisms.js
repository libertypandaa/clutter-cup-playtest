import * as THREE from 'three';
import {wrap,gaitSample,gaitOffsets,bodySample,sliderOffset,angleFromSignedRatio} from './mechanisms/kinematics.js';

const X=new THREE.Vector3(1,0,0),Y=new THREE.Vector3(0,1,0),Z=new THREE.Vector3(0,0,1);
const v=value=>Array.isArray(value)&&value.length===3?new THREE.Vector3(...value):null;
const num=(...values)=>values.find(value=>Number.isFinite(value)&&value>0);

function contractList(metadata,kind,body){
    const collection=metadata?.files??metadata?.models??metadata;
    const variant=body?`${body}-${kind}`:null;
    const entry=(variant?(collection?.[variant]??collection?.[variant+'.glb']??collection?.[body+'_'+kind]??collection?.[body]?.[kind]):null)
        ??collection?.[kind]??metadata;
    const list=entry?.nodes??entry;
    return Array.isArray(list)?list:[];
}

function locate(root,node,point){node.position.copy(node.parent.worldToLocal(root.localToWorld(point.clone())));}
function inherited(node,ancestor){for(let p=node?.parent;p;p=p.parent)if(p===ancestor)return true;return false;}
function rotate(part,angle){if(part)part.node.quaternion.copy(part.restQ).multiply(new THREE.Quaternion().setFromAxisAngle(part.localAxis,angle));}
function rotateInRoot(root,part,rotation){
    const rootQ=root.getWorldQuaternion(new THREE.Quaternion());
    const worldQ=rootQ.multiply(rotation).multiply(part.rootQ);
    part.node.quaternion.copy(part.node.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(worldQ));
}
function radius(part){return num(part?.info.pitch_radius_m,part?.info.radius_m,part?.info.radius,part?.info.pitch_radius_outer_m);}
function teeth(part){return num(part?.info.tooth_count,part?.info.teeth);}
function coefficient(part){
    const angle=part?.info.angle;if(typeof angle!=='string')return undefined;
    const match=angle.replaceAll(' ','').match(/^(-?\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?\*alpha$/);
    if(angle.trim()==='alpha')return 1;
    return match?Math.abs(Number(match[1])/(match[2]?Number(match[2]):1)):undefined;
}
function ratio(a,b){
    const n=teeth(a),d=teeth(b);if(n&&d)return n/d;
    const ar=radius(a),br=radius(b);if(ar&&br)return ar/br;
    return coefficient(b)/coefficient(a);
}
function sign(part,fallback){
    const explicit=part?.info.forward_rotation_sign??part?.info.forward_sign;
    if([-1,1].includes(explicit))return explicit;
    const angle=part?.info.angle;
    return typeof angle==='string'&&angle.includes('alpha')?(angle.trim().startsWith('-')?1:-1):fallback;
}

function closedPath(info){
    const encoded=info.path_segments_json;
    if(encoded){
        const segments=typeof encoded==='string'?JSON.parse(encoded):encoded;
        const total=segments.reduce((sum,s)=>sum+s.length,0);
        if(!(total>0))return null;
        return {total,sample(distance){
            let at=wrap(distance,total),i=0;
            while(i<segments.length-1&&at>=segments[i].length)at-=segments[i++].length;
            const s=segments[i],t=at/s.length;
            if(s.kind==='line')return {point:v(s.start).lerp(v(s.end),t),tangent:v(s.end).sub(v(s.start)).normalize()};
            const a=s.start+s.sweep*t;
            return {point:v(s.center).add(new THREE.Vector3(0,Math.cos(a)*s.radius,Math.sin(a)*s.radius)),tangent:new THREE.Vector3(0,-Math.sin(a),Math.cos(a)).multiplyScalar(Math.sign(s.sweep))};
        }};
    }
    let raw=info.closed_path_web;
    if(typeof raw==='string')raw=JSON.parse(raw);
    if(!Array.isArray(raw)||raw.length<3)return null;
    if(typeof raw[0]==='number')raw=Array.from({length:raw.length/3},(_,i)=>raw.slice(i*3,i*3+3));
    const points=raw.map(v);if(points.some(p=>!p))return null;
    if(points[0].distanceToSquared(points.at(-1))>1e-12)points.push(points[0].clone());
    const lengths=points.slice(1).map((p,i)=>p.distanceTo(points[i]));
    const total=lengths.reduce((sum,n)=>sum+n,0);
    if(!(total>0))return null;
    return {total,sample(distance){
        let at=wrap(distance,total),i=0;
        while(i<lengths.length-1&&at>=lengths[i])at-=lengths[i++];
        return {point:points[i].clone().lerp(points[i+1],at/lengths[i]),tangent:points[i+1].clone().sub(points[i]).normalize()};
    }};
}

function chainAnimator(root,part,owned,cleanup){
    if(!part)return null;
    const info=part.info,path=closedPath(info),pitch=info.link_pitch_m,count=info.link_count;
    const centers=info.link_rest_centers_web,tangents=info.link_rest_tangents_web;
    if(!path||!(pitch>0)||!count||centers?.length!==count*3||tangents?.length!==count*3)return null;
    const links=Array.from({length:count},(_,i)=>({center:v(Array.from(centers.slice(i*3,i*3+3))),tangent:v(Array.from(tangents.slice(i*3,i*3+3))),point:new THREE.Vector3(),rotation:new THREE.Quaternion()}));
    const meshes=[];
    part.node.traverse(mesh=>{
        if(!mesh.isMesh)return;
        const original=mesh.geometry,geometry=original.clone(),position=geometry.attributes.position,normal=geometry.attributes.normal;
        const transform=root.matrixWorld.clone().invert().multiply(mesh.matrixWorld),inverse=transform.clone().invert();
        const matrixNormal=new THREE.Matrix3().getNormalMatrix(transform),inverseNormal=new THREE.Matrix3().getNormalMatrix(inverse);
        const vertices=[];
        for(let i=0;i<position.count;i++){
            const p=new THREE.Vector3().fromBufferAttribute(position,i).applyMatrix4(transform);
            let best=links[0];for(const link of links)if(p.distanceToSquared(link.center)<p.distanceToSquared(best.center))best=link;
            vertices.push({link:best,offset:p.sub(best.center),normal:normal?new THREE.Vector3().fromBufferAttribute(normal,i).applyMatrix3(matrixNormal).normalize():null});
        }
        const culled=mesh.frustumCulled;mesh.geometry=geometry;mesh.frustumCulled=false;
        position.setUsage(THREE.DynamicDrawUsage);normal?.setUsage(THREE.DynamicDrawUsage);
        meshes.push({position,normal,vertices,inverse,inverseNormal});
        cleanup.push(()=>{mesh.geometry=original;mesh.frustumCulled=culled;});owned.push(geometry);
    });
    if(!meshes.length)return null;
    const work=new THREE.Vector3();
    return travel=>{
        links.forEach((link,i)=>{
            const state=path.sample((i+.5)*pitch+travel);link.point.copy(state.point);
            const turn=Math.atan2(state.tangent.z,state.tangent.y)-Math.atan2(link.tangent.z,link.tangent.y);
            link.rotation.setFromAxisAngle(X,turn);
        });
        for(const mesh of meshes){
            mesh.vertices.forEach((vertex,i)=>{
                work.copy(vertex.offset).applyQuaternion(vertex.link.rotation).add(vertex.link.point).applyMatrix4(mesh.inverse);
                mesh.position.setXYZ(i,work.x,work.y,work.z);
                if(vertex.normal){work.copy(vertex.normal).applyQuaternion(vertex.link.rotation).applyMatrix3(mesh.inverseNormal).normalize();mesh.normal.setXYZ(i,work.x,work.y,work.z);}
            });
            mesh.position.needsUpdate=true;if(mesh.normal)mesh.normal.needsUpdate=true;
        }
    };
}

function rodAnimation(root,crank,piston,rod){
    if(!crank||!piston||!rod)return null;
    const initialPin=v(crank.info.phase_zero_pin_web)??v(crank.info.pin_web)??v(rod.info.crank_pin_web);
    const initialUpper=v(rod.info.endpoint_web)??v(piston.info.rest_joint_web);
    if(!initialPin||!initialUpper)return null;
    const length=num(rod.info.length_m,initialUpper.distanceTo(initialPin));
    const startDirection=initialUpper.clone().sub(initialPin).normalize();
    const rodOffset=rod.center.clone().sub(initialPin),pistonOffset=piston.center.clone().sub(initialUpper);
    const pose=angle=>{
        const pin=initialPin.clone().sub(crank.center).applyAxisAngle(crank.axis,angle).add(crank.center);
        const offset=sliderOffset(pin,initialUpper,piston.axis,length);
        if(offset===null)return null;
        const upper=initialUpper.clone().addScaledVector(piston.axis,offset);
        const rotation=new THREE.Quaternion().setFromUnitVectors(startDirection,upper.clone().sub(pin).normalize());
        return {pin,upper,rotation};
    };
    for(let i=0;i<=720;i++)if(!pose(i*Math.PI/360))return null;
    return angle=>{
        const {pin,upper,rotation}=pose(angle);
        rotate(crank,angle);locate(root,piston.node,upper.add(pistonOffset));
        locate(root,rod.node,pin.add(rodOffset.clone().applyQuaternion(rotation)));rotateInRoot(root,rod,rotation);
    };
}

function phaseMarks(root,part,owned){
    if(!part)return;
    let outer=null,lower=null;
    part.node.traverse(mesh=>{
        if(!mesh.isMesh)return;
        const position=mesh.geometry.attributes.position;
        for(let i=0;i<position.count;i++){
            const p=root.worldToLocal(mesh.localToWorld(new THREE.Vector3().fromBufferAttribute(position,i)));
            if(!outer||p.x>outer.x)outer=p;
            if(!lower||p.y<lower.y)lower=p;
        }
    });
    const geometry=new THREE.SphereGeometry(.005,8,5),material=new THREE.MeshStandardMaterial({color:0xebc176,roughness:.59});
    owned.push(geometry,material);
    for(const point of [outer,lower].filter(Boolean)){
        const mark=new THREE.Mesh(geometry,material);mark.name='Rotating phase mark';part.node.add(mark);
        mark.position.copy(part.node.worldToLocal(root.localToWorld(point)));owned.push(mark);
    }
}

function vapor(root,socket,owned){
    if(!socket||typeof document==='undefined')return ()=>{};
    const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
    const context=canvas.getContext('2d'),gradient=context.createRadialGradient(32,32,0,32,32,31);
    gradient.addColorStop(0,'rgba(255,255,255,1)');gradient.addColorStop(.42,'rgba(247,250,255,.80)');gradient.addColorStop(1,'rgba(255,255,255,0)');
    context.fillStyle=gradient;context.fillRect(0,0,64,64);
    const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;owned.push(texture);
    const puffs=Array.from({length:7},()=>{
        const material=new THREE.SpriteMaterial({map:texture,transparent:true,depthWrite:false,toneMapped:false,opacity:0});
        const sprite=new THREE.Sprite(material);sprite.name='Steam puff';root.add(sprite);owned.push(sprite,material);return sprite;
    });
    const direction=(v(socket.info.direction_web)??Y.clone()).normalize();
    return (angle,throttle,visible)=>{
        const origin=root.worldToLocal(socket.node.getWorldPosition(new THREE.Vector3()));
        const age=Math.abs(angle)*.17;
        puffs.forEach((sprite,i)=>{
            const phase=wrap(age-i/7);sprite.visible=visible;
            sprite.position.copy(origin).addScaledVector(direction,phase*.39).add(new THREE.Vector3(phase*.07,0,phase*.045));
            sprite.scale.setScalar(.065+phase*.145);
            sprite.material.opacity=visible?Math.sin(phase*Math.PI)*.96*(.75+.25*throttle)*(.75+.25*Math.cos(angle*2-i*.5)):0;
        });
    };
}

function movingBelt(root,belt,owned){
    if(!belt)return null;const path=closedPath(belt.info);if(!path)return null;
    const count=Math.max(8,Math.round(path.total/.055)),geometry=new THREE.BoxGeometry(.005,.016,.010),material=new THREE.MeshStandardMaterial({color:0xe9ce8e,roughness:.68});
    const marks=new THREE.InstancedMesh(geometry,material,count);marks.name='Belt phase marks';marks.frustumCulled=false;
    root.add(marks);owned.push(marks,geometry,material);
    const matrix=new THREE.Matrix4(),rotation=new THREE.Quaternion();
    return travel=>{for(let i=0;i<count;i++){
        const {point,tangent}=path.sample(i*path.total/count+travel);
        point.x+=Math.sign(point.x||1)*(belt.info.width_m??.026)*.5;
        rotation.setFromUnitVectors(Y,tangent);matrix.compose(point,rotation,new THREE.Vector3(1,1,1));marks.setMatrixAt(i,matrix);
    }marks.instanceMatrix.needsUpdate=true;};
}

function beltDirection(belt,upper){
    const path=belt&&closedPath(belt.info),r=radius(upper);
    if(!path||!r)return 0;
    const top=upper.center.clone().addScaledVector(Y,r);
    let closest=null,distance=Infinity;
    for(let i=0;i<128;i++){
        const pose=path.sample(i*path.total/128),d=pose.point.distanceToSquared(top);
        if(d<distance){distance=d;closest=pose;}
    }
    const velocity=upper.axis.clone().multiplyScalar(sign(upper,-1)).cross(closest.point.clone().sub(upper.center));
    return Math.sign(velocity.dot(closest.tangent));
}

function pawAnimation(root,paw,drum,trackRadius,offset){
    const contact=v(paw?.info.contact_web);if(!paw||!contact||!drum||!(trackRadius>0))return null;
    const radial=contact.clone().sub(drum.center),axial=drum.axis.clone().multiplyScalar(radial.dot(drum.axis));radial.sub(axial).normalize();
    const sole=contact.clone().sub(paw.center);
    return (drumAngle,neutral)=>{
        const pose=gaitSample(drumAngle,trackRadius,offset,neutral);
        const turn=new THREE.Quaternion().setFromAxisAngle(drum.axis,pose.angle);
        const target=radial.clone().applyQuaternion(turn).multiplyScalar(trackRadius-pose.lift).add(axial).add(drum.center);
        locate(root,paw.node,target.sub(sole.clone().applyQuaternion(turn)));rotateInRoot(root,paw,turn);
    };
}

// With distinct leg and foot pivots, the hip follows the moving torso and
// the sole follows the treadmill. The soft leg adapts its span along its
// exported local long axis, preserving a continuous hip/ankle connection.
function articulatedPaw(root,leg,foot,drum,trackRadius,offset){
    const contact=v(foot?.info.contact_web)??v(foot?.info.sole_web)??v(leg?.info.contact_web);
    if(!leg||!foot||!contact||!drum||!(trackRadius>0))return null;
    const hip=v(leg.info.hip_web)??v(leg.info.shoulder_web)??leg.center;
    const ankle=v(leg.info.ankle_web)??v(foot.info.ankle_web)??foot.center;
    const legRest=ankle.clone().sub(hip),length=legRest.length();if(length<1e-5)return null;
    const footFromAnkle=foot.center.clone().sub(ankle),sole=contact.clone().sub(foot.center);
    const localSole=foot.node.worldToLocal(root.localToWorld(contact.clone()));
    const legFromHip=leg.center.clone().sub(hip);
    const radial=contact.clone().sub(drum.center),axial=drum.axis.clone().multiplyScalar(radial.dot(drum.axis));radial.sub(axial).normalize();
    const axisLocal=legRest.clone().normalize().applyQuaternion(leg.rootQ.clone().invert());
    const long=['x','y','z'].sort((a,b)=>Math.abs(axisLocal[b])-Math.abs(axisLocal[a]))[0];
    return (drumAngle,neutral,carried)=>{
        const gait=gaitSample(drumAngle,trackRadius,offset,neutral);
        const footTurn=new THREE.Quaternion().setFromAxisAngle(drum.axis,gait.angle);
        const soleTarget=radial.clone().applyQuaternion(footTurn).multiplyScalar(trackRadius-gait.lift).add(axial).add(drum.center);
        const footTarget=soleTarget.clone().sub(sole.clone().applyQuaternion(footTurn));
        const ankleTarget=footTarget.clone().sub(footFromAnkle.clone().applyQuaternion(footTurn));
        const hipTarget=carried(hip),direction=ankleTarget.clone().sub(hipTarget),stretch=direction.length()/length;
        if(direction.lengthSq()<1e-10)return;
        const legTurn=new THREE.Quaternion().setFromUnitVectors(legRest.clone().normalize(),direction.normalize());
        const displaced=legFromHip.clone().applyQuaternion(legTurn);
        locate(root,leg.node,hipTarget.clone().add(displaced));rotateInRoot(root,leg,legTurn);
        leg.node.scale.copy(leg.restScale);
        if(Math.abs(axisLocal[long])>.9)leg.node.scale[long]*=stretch;
        root.updateWorldMatrix(true,true);
        locate(root,foot.node,footTarget);rotateInRoot(root,foot,footTurn);
        root.updateWorldMatrix(true,true);
        const actual=root.worldToLocal(foot.node.localToWorld(localSole.clone()));
        locate(root,foot.node,footTarget.add(soleTarget.sub(actual)));
    };
}

function twoSegmentPaw(root,leg,shin,foot,drum,trackRadius){
    const info=foot?.info,hip=v(info?.hip_web),knee=v(info?.knee_web),ankle=v(info?.foot_center_web),contact=v(info?.contact_web);
    const l1=info?.upper_length_m,l2=info?.lower_length_m;
    if(!leg||!shin||!foot||!hip||!knee||!ankle||!contact||!(l1>0&&l2>0&&trackRadius>0))return null;
    const bend=v(leg.info.bend_direction_web)??X;
    const settings={sweep:info.stance_sweep_rad,duty:info.stance_fraction,lift:info.swing_lift_m,forwardSign:sign(drum,-1)};
    const offset=info.cycle_offset??0;
    const radial=contact.clone().sub(drum.center),axial=drum.axis.clone().multiplyScalar(radial.dot(drum.axis));radial.sub(axial).normalize();
    const sole=contact.clone().sub(foot.center),footOffset=foot.center.clone().sub(ankle);
    const segments=[{part:leg,start:hip,end:knee},{part:shin,start:knee,end:ankle}];
    function target(angle,neutral){
        const gait=gaitSample(angle,trackRadius,offset,neutral,settings);
        const turn=new THREE.Quaternion().setFromAxisAngle(drum.axis,gait.angle);
        const contactTarget=radial.clone().applyQuaternion(turn).multiplyScalar(trackRadius-gait.lift).add(axial).add(drum.center);
        const footTarget=contactTarget.clone().sub(sole.clone().applyQuaternion(turn));
        return {turn,footTarget,ankleTarget:footTarget.clone().sub(footOffset.clone().applyQuaternion(turn))};
    }
    function placeSegment(segment,start,end){
        const rest=segment.end.clone().sub(segment.start),direction=end.clone().sub(start);
        const turn=new THREE.Quaternion().setFromUnitVectors(rest.normalize(),direction.normalize());
        const origin=segment.part.center.clone().sub(segment.start).applyQuaternion(turn).add(start);
        locate(root,segment.part.node,origin);rotateInRoot(root,segment.part,turn);
    }
    function move(angle,neutral,carried){
        const {turn,footTarget,ankleTarget}=target(angle,neutral),hipTarget=carried(hip);
        const delta=ankleTarget.clone().sub(hipTarget),d=delta.length();if(d<1e-8)return;
        const direction=delta.clone().divideScalar(d);
        const perpendicular=new THREE.Vector3().crossVectors(drum.axis,direction).normalize();
        if(perpendicular.dot(bend)<0)perpendicular.negate();
        const along=THREE.MathUtils.clamp((l1*l1-l2*l2+d*d)/(2*d),-l1,l1);
        const height=Math.sqrt(Math.max(0,l1*l1-along*along));
        const kneeTarget=hipTarget.clone().addScaledVector(direction,along).addScaledVector(perpendicular,height);
        placeSegment(segments[0],hipTarget,kneeTarget);root.updateWorldMatrix(true,true);
        placeSegment(segments[1],kneeTarget,ankleTarget);root.updateWorldMatrix(true,true);
        locate(root,foot.node,footTarget);rotateInRoot(root,foot,turn);
    }
    move.violation=(angle,neutral,carried)=>{
        const distance=target(angle,neutral).ankleTarget.distanceTo(carried(hip));
        return Math.max(0,distance-l1-l2,Math.abs(l1-l2)-distance);
    };
    move.settings=settings;return move;
}

export function createMechanism(kind,root,metadata,body=metadata?.body){
    // In v005 each body has a differently fitted drive GLB. Metadata is
    // resolved for that asset once; only the absolute wheel phase crosses
    // between body selections. Neither model's offsets are transferred.
    const list=contractList(metadata,kind,body),missing=[],parts=[],owned=[],cleanup=[];root.updateWorldMatrix(true,true);
    function bind(label,names,fallback,required=true){
        const node=names.map(name=>root.getObjectByName(name)).find(Boolean);
        if(!node){if(required)missing.push(label);return null;}
        const record=list.find(n=>n.name===node.name),info={...record,...node.userData,...record?.extras};
        const axis=(v(info.axis_web)??fallback.clone()).normalize(),rootWorldQ=root.getWorldQuaternion(new THREE.Quaternion()),worldQ=node.getWorldQuaternion(new THREE.Quaternion());
        const part={node,info,axis,center:root.worldToLocal(node.getWorldPosition(new THREE.Vector3())),restPosition:node.position.clone(),restScale:node.scale.clone(),restQ:node.quaternion.clone(),rootQ:rootWorldQ.clone().invert().multiply(worldQ),localAxis:axis.clone().applyQuaternion(rootWorldQ).applyQuaternion(worldQ.clone().invert())};
        parts.push(part);return part;
    }
    function named(name,fallback=X,required=true){return bind(name,[name],fallback,required);}
    let animate;
    if(kind==='mixer'){
        const pairs=['L','R'].map((side,i)=>{
            const whisk=named('Mixer_Whisk_'+side,Y);
            const bevel=bind('Mixer input bevel '+side,['Mixer_BevelWhisk_'+side,'Mixer_WhiskBevel_'+side,'Mixer_BevelInput_'+side],Y,false);
            const axle=bind('Mixer axle bevel '+side,['Mixer_BevelAxle_'+side,'Mixer_AxleBevel_'+side,'Mixer_BevelOutput_'+side],X);
            const input=bevel??whisk;
            const r=ratio(axle,input);
            if(!Number.isFinite(r)||!(r>0))missing.push('Mixer transmission ratio '+side);
            phaseMarks(root,whisk,owned);
            return {whisk,bevel,axle,r,whiskSign:sign(whisk,i===0?1:-1),axleSign:sign(axle,-1)};
        });
        animate=wheel=>pairs.forEach(p=>{
            if(p.axle)rotate(p.axle,angleFromSignedRatio(wheel,p.axleSign,1));
            if(Number.isFinite(p.r)&&p.r>0){const angle=angleFromSignedRatio(wheel,p.whiskSign,p.r);rotate(p.whisk,angle);if(p.bevel&&!inherited(p.bevel.node,p.whisk?.node))rotate(p.bevel,angle);}
        });
    }else if(kind==='kettle'){
        const rods=['L','R'].map(side=>{
            const drive=rodAnimation(root,named('Kettle_Crank_'+side),named('Kettle_Piston_'+side,Y),named('Kettle_Rod_'+side));
            if(!drive)missing.push('Kettle full slider cycle '+side);return drive;
        });
        const lid=named('Kettle_Lid'),valve=named('Kettle_Valve',Y,false),gauge=named('Kettle_GaugeNeedle',Z),socket=named('Kettle_SteamSocket',Y);
        const steam=vapor(root,socket,owned);
        animate=(wheel,state)=>{
            const angle=-wheel;for(const rod of rods)rod?.(angle);
            const pulse=.5+.5*Math.sin(2*angle),throttle=THREE.MathUtils.clamp(state.throttle??1,0,1);
            if(lid){locate(root,lid.node,lid.center.clone().addScaledVector(Y,pulse*.014*throttle));rotate(lid,pulse*.025);}
            if(valve)rotate(valve,pulse*.12);
            if(gauge)rotate(gauge,(pulse-.5)*1.5*throttle);
            steam(angle,throttle,wheel!==0);
        };
    }else if(kind==='saw'){
        const drive=named('Saw_DriveSprocket'),ring=named('Saw_WheelRing'),chain=named('Saw_ChainLinks');
        const move=chainAnimator(root,chain,owned,cleanup),r=ratio(ring,drive),rad=radius(ring),pathSign=chain?.info.forward_path_sign;
        if(!move||!r||!rad||![-1,1].includes(pathSign))missing.push('Saw true continuous chain contract');
        animate=wheel=>{
            rotate(ring,-wheel);if(r>0)rotate(drive,-wheel*r);
            if(move&&rad&&[-1,1].includes(pathSign))move(wheel*rad*pathSign);
        };
    }else if(kind==='hamster'){
        const drum=named('Hamster_Drum',Z),body=named('Hamster_Body',Z),head=named('Hamster_Head',Z),
            ears=['L','R'].map(side=>bind('Hamster ear '+side,['Hamster_Ear_'+side,'Hamster_Ear'+side],Z));
        const input=named('Hamster_BevelInput',Z),output=named('Hamster_BevelOutput',X),upper=named('Hamster_OutputPulley'),axle=named('Hamster_AxlePulley'),belt=named('Hamster_Belt');
        const pulleyRatio=ratio(axle,upper),gearRatio=ratio(output,input),drumRatio=pulleyRatio*gearRatio,trackRadius=num(drum?.info.running_surface_inner_radius,drum?.info.inner_radius_m);
        const beltMarks=movingBelt(root,belt,owned),beltDir=belt?.info.forward_path_sign??beltDirection(belt,upper);
        if(!beltMarks||!beltDir||!Number.isFinite(drumRatio)||!(drumRatio>0)||!(trackRadius>0))missing.push('Hamster physical transmission contract');
        const paws=Object.entries(gaitOffsets).map(([id,phase])=>{
            const leg=named('Hamster_Leg_'+id,Z,false),shin=named('Hamster_Shin_'+id,Z,false),foot=named('Hamster_Foot_'+id,Z,false);
            const paw=leg&&foot?null:named('Hamster_Paw_'+id,Z,false);
            const move=leg&&shin&&foot?twoSegmentPaw(root,leg,shin,foot,drum,trackRadius):leg&&foot?articulatedPaw(root,leg,foot,drum,trackRadius,phase):pawAnimation(root,paw,drum,trackRadius,phase);
            if(!move)missing.push('Hamster contact '+id);return move;
        });
        animate=(wheel,state)=>{
            rotate(axle,-wheel);
            if(!(drumRatio>0)||!(trackRadius>0))return;
            const drumAngle=angleFromSignedRatio(wheel,sign(drum,-1),drumRatio),intermediate=wheel*pulleyRatio;
            rotate(drum,drumAngle);if(input&&!inherited(input.node,drum?.node))rotate(input,intermediate*gearRatio*sign(input,-1));rotate(output,intermediate*sign(output,-1));if(upper&&!inherited(upper.node,output?.node))rotate(upper,intermediate*sign(upper,-1));
            if(beltMarks&&radius(axle)&&[-1,1].includes(beltDir))beltMarks(wheel*radius(axle)*beltDir);
            // A newly selected drive at rest uses the very same phase as a
            // stopped drive at rest. No hidden reset on body selection.
            const neutral=false;
            const settings=paws.find(move=>move?.settings)?.settings;
            const sample=bodySample(gaitSample(drumAngle,trackRadius,0,neutral,settings).cycle);
            let rise=neutral?0:sample.rise,lean=neutral?0:sample.lean;
            const headPitch=neutral?0:sample.headPitch,bodyTurn=new THREE.Quaternion();
            const carried=point=>body?point.clone().sub(body.center).applyQuaternion(bodyTurn).add(body.center).addScaledVector(Y,rise):point.clone();
            bodyTurn.setFromAxisAngle(body?.axis??Z,lean);
            // Reduce the optional torso accent when the exported bones are
            // close to their reach limits; the tread angle stays untouched.
            for(let i=0;i<8&&paws.some(move=>move?.violation?.(drumAngle,neutral,carried)>1e-7);i++){
                rise*=.5;lean*=.5;bodyTurn.setFromAxisAngle(body?.axis??Z,lean);
            }
            if(body){locate(root,body.node,body.center.clone().addScaledVector(Y,rise));rotate(body,lean);}
            if(head){
                if(body&&!inherited(head.node,body.node)){
                    locate(root,head.node,carried(head.center));rotateInRoot(root,head,bodyTurn.clone().multiply(new THREE.Quaternion().setFromAxisAngle(head.axis,headPitch)));
                }else rotate(head,headPitch);
            }
            ears.forEach((ear,i)=>{
                if(!ear)return;
                const angle=neutral?0:sample.earPitch*(i===0?1:.7);
                if(head&&!inherited(ear.node,head.node)){
                    const headTurn=new THREE.Quaternion().setFromAxisAngle(head.axis,headPitch);
                    const target=carried(ear.center.clone().sub(head.center).applyQuaternion(headTurn).add(head.center));
                    locate(root,ear.node,target);rotateInRoot(root,ear,bodyTurn.clone().multiply(headTurn).multiply(new THREE.Quaternion().setFromAxisAngle(ear.axis,angle)));
                }else rotate(ear,angle);
            });
            root.updateWorldMatrix(true,true);paws.forEach(move=>move?.(drumAngle,neutral,carried));
        };
    }else throw new RangeError('Unknown drive '+kind);
    // Every non-kettle drive closes the common segmented rear shaft with
    // two couplers. These pivots belong to the drive GLB, not base 020.
    const couplers=[];
    if(kind!=='kettle')root.traverse(node=>{
        if(!/(coupler|shaftbridge|axlebridge)/i.test(node.name))return;
        if(couplers.some(p=>inherited(node,p.node))||parts.some(p=>inherited(node,p.node)))return;
        const part=bind(node.name,[node.name],X);if(part)couplers.push(part);
    });
    return {missing,update(state){const wheel=Number.isFinite(state.wheelAngle)?state.wheelAngle:0;animate(wheel,state);for(const part of couplers)rotate(part,-wheel);},dispose(){
        for(const remove of cleanup)remove();
        for(const part of parts){part.node.position.copy(part.restPosition);part.node.quaternion.copy(part.restQ);part.node.scale.copy(part.restScale);}
        for(const item of owned){if(item.isObject3D)item.removeFromParent();else item.dispose?.();}
    }};
}
