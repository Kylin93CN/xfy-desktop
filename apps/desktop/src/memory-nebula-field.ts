export type Vector = {x:number;y:number;z:number};
export type View = {yaw:number;pitch:number;zoom:number};
export type Projected = {x:number;y:number;depth:number};

export const homeView:View = {yaw:-.24,pitch:.19,zoom:1};
const turn = Math.PI * 2;
const goldenAngle = Math.PI * (3-Math.sqrt(5));
export const origin:Vector = {x:0,y:0,z:0};

function random(seed:number) {
  return () => {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  };
}

export function cluster(index:number,total:number) {
  const angle=-.7+index*goldenAngle;
  const radius=total===1?.42:.38+.1*Math.sin(index*2.31);
  return {angle,point:{x:Math.cos(angle)*radius,y:Math.sin(angle)*radius,z:.3*Math.sin(index*3.85+.2)}};
}

export function memoryPosition(hub:Vector,angle:number,index:number,count:number,onlyCluster:boolean) {
  const spread=Math.min(onlyCluster?4.4:1.9,.78+.1*count);
  const bearing=angle+spread*((index+.5)/count-.5)+.2*Math.sin(index*4.1+1);
  const radius=.57+.29*((index*.618+.53)%1);
  return {x:Math.cos(bearing)*radius,y:Math.sin(bearing)*radius,z:hub.z+.24*Math.sin(index*2.75+1.3)};
}

export function projector(view:View) {
  const {yaw,pitch,zoom}=view;
  const cy=Math.cos(yaw),sy=Math.sin(yaw),cx=Math.cos(pitch),sx=Math.sin(pitch);
  return (point:Vector):Projected=>{
    const x=cy*point.x+sy*point.z;
    const z=cy*point.z-sy*point.x;
    const depth=sx*point.y+cx*z;
    const perspective=zoom/(1-.24*depth);
    return {x:.5+.48*x*perspective,y:.49+.45*(cx*point.y-sx*z)*perspective,depth};
  };
}

function lattice(x:number,y:number) {
  const n=Math.imul(x,374761393)+Math.imul(y,668265263);
  return ((Math.imul(n^(n>>>13),1274126177)>>>0)%65536)/65535;
}

function noise(x:number,y:number) {
  const ix=Math.floor(x),iy=Math.floor(y);
  const u=x-ix,v=y-iy;
  const a=u*u*(3-2*u),b=v*v*(3-2*v);
  const top=lattice(ix,iy)*(1-a)+lattice(ix+1,iy)*a;
  const bottom=lattice(ix,iy+1)*(1-a)+lattice(ix+1,iy+1)*a;
  return top*(1-b)+bottom*b;
}

function mist(x:number,y:number) {
  return .49*noise(x,y)+.27*noise(2.07*x,2.07*y)+.15*noise(4.19*x,4.19*y)+.09*noise(8.53*x,8.53*y);
}

// Cache the expensive cloud texture in its own canvas, independent of camera movement.
export function paintStarfield(canvas:HTMLCanvasElement,theme:'light'|'dark') {
  const ctx=canvas.getContext("2d");
  if(!ctx) return;
  const {width,height}=canvas;
  const light=theme==='light';
  const pixels=ctx.createImageData(width,height);
  for(let row=0;row<height;row++) {
    const y=row/height*2-1;
    for(let col=0;col<width;col++) {
      const x=col/width*2-1;
      const band=y+.49*x;
      const turbulence=mist(x*3+8,y*3+11);
      const grain=mist(x*7+turbulence*4+77,y*7+41);
      const ridges=(1-Math.abs(.53-grain)*1.65)**2;
      const sheet=Math.exp(-((band+.47*(turbulence-.5))**2)*7.7-1.3*x*x);
      const blue=sheet*Math.max(0,turbulence-.19)*ridges*2.3;
      const violet=Math.exp(-7.2*(band+.34+.55*(grain-.5))**2-2.3*(x+.43)**2)*Math.max(0,turbulence-.4)*1.65;
      const ember=Math.exp(-10*(band-.24+.44*(grain-.5))**2-3.1*(x-.23)**2)*Math.max(0,grain-.46)*1.35;
      const shadow=1-.62*Math.exp(-52*(band-.08+(noise(x*5+48,y*3+21)-.5)*.34)**2);
      const offset=(row*width+col)*4;
      pixels.data[offset]=light?237-shadow*(blue*58+violet*24+ember*5):5+shadow*(blue*45+violet*125+ember*170);
      pixels.data[offset+1]=light?241-shadow*(blue*37+violet*50+ember*18):7+shadow*(blue*85+violet*27+ember*55);
      pixels.data[offset+2]=light?254-shadow*(blue*16+violet*23+ember*26):19+shadow*(blue*139+violet*160+ember*118);
      pixels.data[offset+3]=255;
    }
  }
  ctx.putImageData(pixels,0,0);
  const next=random(8167);
  for(let index=0;index<1550;index++) {
    const x=next()*width;
    const band=height*(.5-.48*(x/width-.5));
    const y=index<820 ? next()*height : band+(next()+next()-1)*height*.5;
    const strength=next()**4;
    const radius=.22+strength*(index%19===0?1.7:.65);
    const warm=next()>.75;
    ctx.fillStyle=light?(warm?`rgba(151,104,160,${.07+.48*strength})`:`rgba(75,111,186,${.07+.52*strength})`)
      :(warm?`rgba(255,183,218,${.08+.69*strength})`:`rgba(187,216,255,${.08+.74*strength})`);
    ctx.beginPath();ctx.arc(x,y,radius,0,turn);ctx.fill();
    if(radius>1.15) {
      const glow=ctx.createRadialGradient(x,y,0,x,y,9);
      glow.addColorStop(0,warm?"#ffc1df99":"#a7cbffbb");glow.addColorStop(1,"#a7cbff00");
      ctx.fillStyle=glow;ctx.fillRect(x-9,y-9,18,18);
      ctx.strokeStyle=warm?"#ffdbeb88":"#cadbff99";
      ctx.beginPath();ctx.moveTo(x-4,y);ctx.lineTo(x+4,y);ctx.moveTo(x,y-5);ctx.lineTo(x,y+5);ctx.stroke();
    }
  }
}

const next=random(12817);
export const fibers=Array.from({length:105},(_,index)=>{
  const angle=index*goldenAngle;
  const radius=.14+next()*.77;
  const curl=.23+next()*.95;
  const depth=(next()-.5)*.76;
  return Array.from({length:15},(_,step):Vector=>{
    const t=step/14;
    const spiral=angle+curl*t;
    const distance=radius*(.4+.69*t)+.065*Math.sin(angle*2+t*8);
    return {x:Math.cos(spiral)*distance,y:Math.sin(spiral)*distance*.9,z:depth*(.45+t*.55)+.12*Math.sin(angle+t*6)};
  });
});

export const sparks=Array.from({length:950},()=>{
  const angle=next()*turn;
  const radius=.13+.87*next()**.75;
  return {x:Math.cos(angle)*radius,y:Math.sin(angle)*radius*.97,z:(next()-.5)*.95,light:next()**3};
});
