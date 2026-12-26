const TAU=2*Math.PI;
export const wrap=(value,period=1)=>((value%period)+period)%period;

// A lateral-sequence run, four distinct phases; the timing is derived from
// tread rotation so the loaded foot cannot slide in the direction of travel.
export const gaitOffsets={FL:.00,FR:.49,RL:.26,RR:.76};
export const stanceFraction=.64;

export function gaitSample(drumAngle,trackRadius,offset=0,neutral=false,settings={}){
    if(!(trackRadius>0))throw new RangeError('Missing running surface radius');
    const stride=Math.min(.082,trackRadius*.34);
    const amplitude=(settings.sweep??stride/trackRadius)*.5;
    const duty=settings.duty??stanceFraction;
    // The shaft direction is a property of the transmission, not the sign
    // of the instantaneous input. A reversal traverses the same cycle back.
    const direction=settings.forwardSign??-1;
    const cycle=drumAngle*direction*duty/(2*amplitude);
    const phase=wrap(cycle+offset),stance=phase<duty;
    if(neutral)return {angle:0,lift:0,stance:true,cycle,phase};
    if(stance){
        const t=phase/duty;
        return {angle:direction*(-amplitude+2*amplitude*t),lift:0,stance,cycle,phase};
    }
    const t=(phase-duty)/(1-duty);
    const t2=t*t,t3=t2*t;
    const velocity=direction*2*amplitude*(1-duty)/duty;
    // Hermite return has the same tangential velocity at both transition
    // points. The lifted foot accelerates forward and then decelerates.
    const angle=(2*t3-3*t2+1)*direction*amplitude+(t3-2*t2+t)*velocity
        +(-2*t3+3*t2)*-direction*amplitude+(t3-t2)*velocity;
    const lift=(settings.lift??Math.min(.036,trackRadius*.15))*Math.sin(Math.PI*t)**2;
    return {angle,lift,stance,cycle,phase};
}

export function bodySample(cycle){
    const p=cycle*TAU;
    return {rise:.003*(1-Math.cos(2*p))+.001*Math.sin(p),lean:.035*Math.sin(p),headPitch:.04*Math.sin(2*p-.6),earPitch:.06*Math.sin(2*p-1.1)};
}

// Slider constraint in the plane of each actual exported crank. All values
// are root-space vectors; the axis of the fixed cylinder need not be Y.
export function sliderOffset(pin,upper,sliderAxis,rodLength){
    const delta=upper.clone().sub(pin);
    const projected=delta.dot(sliderAxis);
    const perpendicular=delta.addScaledVector(sliderAxis,-projected).lengthSq();
    const remaining=rodLength*rodLength-perpendicular;
    if(remaining< -1e-10)return null;
    return Math.sign(projected||1)*Math.sqrt(Math.max(0,remaining))-projected;
}

export function angleFromSignedRatio(wheelAngle,forwardSign,ratio){
    if(![-1,1].includes(forwardSign)||!(ratio>0))throw new RangeError('Missing signed transmission ratio');
    return wheelAngle*forwardSign*ratio;
}
