import {useEffect,useMemo,useRef,useState,type CSSProperties,type PointerEvent,type ReactNode} from "react";
import {Focus, Minus, Plus} from "lucide-react";
import type {Theme} from "./appearance";
import {fibers,homeView,origin,paintStarfield,projector,sparks,type Projected,type Vector} from "./memory-nebula-field";

export type NebulaHub = {type:string;name:string;color:string;point:Vector};
export type NebulaNode = {id:string;label:string;hub:NebulaHub;point:Vector};
type Recall = {ids:string[];time:string;run_id:string};
type Route = {start:Vector;end:Vector;color:string;lit:boolean;kind:"root"|"memory"|"peer"};
const fullTurn=Math.PI*2;
const fiberColors=["#797dff","#b97dff","#74e5fc","#7199ff","#ec81c0"];

function position(point:Projected,color:string):CSSProperties {
  return {left:`${point.x*100}%`,top:`${point.y*100}%`,"--node-color":color,
    "--node-scale":.85+(point.depth+.6)*.29,zIndex:2+Math.round((point.depth+1)*10)} as CSSProperties;
}

function routesFor(hubs:NebulaHub[],nodes:NebulaNode[],active:ReadonlySet<string>):Route[] {
  const routes:Route[]=[];
  for(const hub of hubs) {
    const group=nodes.filter(node=>node.hub===hub);
    const lit=group.some(node=>active.has(node.id));
    routes.push({start:origin,end:hub.point,color:hub.color,lit,kind:"root"});
    group.forEach((node,index)=>{
      routes.push({start:hub.point,end:node.point,color:hub.color,lit:active.has(node.id),kind:"memory"});
      if(index>0) routes.push({start:group[index-1].point,end:node.point,color:hub.color,lit:false,kind:"peer"});
      if(index>2 && index%3===0) routes.push({start:group[index-3].point,end:node.point,color:hub.color,lit:false,kind:"peer"});
    });
  }
  return routes.sort((first,second)=>Number(first.lit)-Number(second.lit));
}

function paintNetwork(ctx:CanvasRenderingContext2D,width:number,height:number,
                      project:ReturnType<typeof projector>,routes:Route[],hubs:NebulaHub[],pulse:number,theme:Theme) {
  ctx.clearRect(0,0,width,height);
  const trace=(points:Vector[])=>{
    ctx.beginPath();
    points.forEach((point,index)=>{
      const {x,y}=project(point);
      if(index===0) ctx.moveTo(x*width,y*height);
      else ctx.lineTo(x*width,y*height);
    });
    ctx.stroke();
  };
  function glow(point:Projected,radius:number,color:string,alpha:number) {
    const x=point.x*width,y=point.y*height;
    const haze=ctx.createRadialGradient(x,y,0,x,y,radius);
    haze.addColorStop(0,color);haze.addColorStop(1,`${color}00`);
    ctx.globalAlpha=alpha;ctx.fillStyle=haze;ctx.fillRect(x-radius,y-radius,radius*2,radius*2);
    ctx.globalAlpha=1;
  }
  const light=theme==='light';
  ctx.globalCompositeOperation=light?'multiply':'screen';
  const span=Math.min(width,height);
  glow(project(origin),span*.4,light?'#8b91e2':'#5145c9',light?.20:.31);
  glow(project(origin),span*.15,"#aca1ff",.32);
  for(const hub of hubs) glow(project(hub.point),span*.23,hub.color,.145);

  for(let index=0;index<fibers.length;index++) {
    ctx.strokeStyle=fiberColors[index%fiberColors.length];
    ctx.globalAlpha=index%9===0?.34:.10+(index%4)*.017;
    ctx.lineWidth=index%9===0?.97:.55;
    trace(fibers[index]);
  }
  for(const spark of sparks) {
    const {x,y,depth}=project(spark);
    const size=(.47+spark.light*1.38)*(1+.35*depth);
    ctx.globalAlpha=(.10+spark.light*.72)*(1+.31*depth);
    ctx.fillStyle=light?(depth<-.15?'#9b90df':depth>.15?'#6eaacb':'#ad8dd2'):(depth<-.15?'#9a8df7':depth>.15?'#a5e9ff':'#e1b8ff');
    ctx.fillRect(x*width,y*height,size,size);
  }
  ctx.globalAlpha=1;

  for(const {start,end,color,kind,lit} of routes) {
    const a=project(start),b=project(end);
    const x=a.x*width,y=a.y*height,tx=b.x*width,ty=b.y*height;
    const curl=kind==="peer"?.16:kind==="root"?.32:-.19;
    const cx=(x+tx)*.5+(ty-y)*curl,cy=(y+ty)*.5-(tx-x)*curl;
    const gradient=ctx.createLinearGradient(x,y,tx,ty);
    gradient.addColorStop(0,`${color}28`);
    gradient.addColorStop(.5,lit?"#e0dcff":`${color}ac`);
    gradient.addColorStop(1,color);
    ctx.beginPath();ctx.moveTo(x,y);ctx.quadraticCurveTo(cx,cy,tx,ty);
    ctx.strokeStyle=gradient;
    ctx.globalAlpha=lit?.92:kind==="peer"?.24:.54;
    ctx.lineWidth=lit?1.3:kind==="peer"?.55:.86;
    ctx.stroke();
    if(!lit) continue;
    ctx.globalAlpha=.15;ctx.lineWidth=5;ctx.stroke();
    for(let wave=0;wave<3;wave++) {
      const t=pulse*1.5-wave*.24-(kind==="root"?.0:.21);
      if(t<=0 || t>=1) continue;
      const u=1-t;
      const px=u*u*x+2*t*u*cx+t*t*tx,py=u*u*y+2*t*u*cy+t*t*ty;
      glow({x:px/width,y:py/height,depth:0},17,color,Math.sin(t*Math.PI)*.8);
      ctx.fillStyle="#f5fcff";ctx.beginPath();ctx.arc(px,py,2.4,0,fullTurn);ctx.fill();
    }
  }
  ctx.globalAlpha=1;
  ctx.globalCompositeOperation="source-over";
}

export default function MemoryNebula({hubs,nodes,active,recall,selected,onSelect,children,theme}:{
  hubs:NebulaHub[];nodes:NebulaNode[];active:ReadonlySet<string>;recall:Recall|null;
  selected:string;onSelect:(id:string)=>void;children?:ReactNode;theme:Theme;
}) {
  const scene=useRef<HTMLDivElement>(null);
  const background=useRef<HTMLCanvasElement>(null);
  const network=useRef<HTMLCanvasElement>(null);
  const drag=useRef<{id:number;x:number;y:number;moving:boolean;target:Element}|null>(null);
  const suppressClick=useRef(false);
  const movement=useRef({x:0,y:0,frame:0});
  const [view,setView]=useState(homeView);
  const [dragging,setDragging]=useState(false);
  const [size,setSize]=useState({width:0,height:0});
  const project=useMemo(()=>projector(view),[view]);
  const routes=useMemo(()=>routesFor(hubs,nodes,active),[hubs,nodes,active]);
  useEffect(()=>()=>cancelAnimationFrame(movement.current.frame),[]);
  useEffect(()=>{if(background.current)paintStarfield(background.current,theme);},[theme]);

  useEffect(()=>{
    const element=scene.current;
    if(!element) return;
    const observer=new ResizeObserver(([entry])=>{
      const {width,height}=entry.contentRect;
      setSize({width,height});
    });
    observer.observe(element);
    return ()=>observer.disconnect();
  },[]);

  useEffect(()=>{
    const canvas=network.current;
    const ctx=canvas?.getContext("2d");
    const {width,height}=size;
    if(!canvas || !ctx || width===0 || height===0) return;
    const ratio=Math.min(window.devicePixelRatio || 1,1.75);
    const w=Math.round(width*ratio),h=Math.round(height*ratio);
    if(canvas.width!==w || canvas.height!==h){canvas.width=w;canvas.height=h;}
    ctx.setTransform(ratio,0,0,ratio,0,0);
    const quiet=window.matchMedia("(prefers-reduced-motion: reduce)");
    const start=recall?Date.parse(recall.time):0;
    let frame=0;
    const render=()=>{
      const age=(Date.now()-start)/2100;
      const animate=!quiet.matches && active.size>0 && age>=0 && age<1;
      paintNetwork(ctx,width,height,project,routes,hubs,animate?age:0,theme);
      if(animate) frame=requestAnimationFrame(render);
    };
    render();
    return ()=>cancelAnimationFrame(frame);
  },[size,project,routes,hubs,active,recall,theme]);

  function rotate(x:number,y:number) {
    setView(value=>({...value,yaw:(value.yaw+x)%fullTurn,pitch:(value.pitch+y)%fullTurn}));
  }
  function begin(event:PointerEvent<HTMLDivElement>) {
    const target=event.target as Element;
    if(event.button!==0 || target.closest('.mg-nav'))return;
    if(drag.current?.target.hasPointerCapture(drag.current.id))return;
    suppressClick.current=false;
    setDragging(false);
    const capture=target.closest('.mg-neuron')??event.currentTarget;
    drag.current={id:event.pointerId,x:event.clientX,y:event.clientY,moving:false,target:capture};
    capture.setPointerCapture(event.pointerId);
  }
  function move(event:PointerEvent<HTMLDivElement>) {
    const last=drag.current;
    if(!last || last.id!==event.pointerId)return;
    const dx=event.clientX-last.x,dy=event.clientY-last.y;
    if(!last.moving){
      if(Math.hypot(dx,dy)<4)return;
      last.moving=true;
      suppressClick.current=true;
      setDragging(true);
    }
    last.x=event.clientX;last.y=event.clientY;
    const delta=movement.current;
    delta.x+=dx/155;delta.y+=dy/155;
    if(!delta.frame)delta.frame=requestAnimationFrame(()=>{
      rotate(delta.x,delta.y);
      delta.x=0;delta.y=0;delta.frame=0;
    });
  }
  function end(event:PointerEvent<HTMLDivElement>) {
    if(drag.current?.id===event.pointerId){drag.current=null;setDragging(false);}
  }
  function zoom(amount:number) {
    setView(value=>({...value,zoom:Math.round(Math.max(.7,Math.min(1.7,value.zoom+amount))*100)/100}));
  }

  return <div ref={scene} className={"mg-scene"+(dragging?" is-dragging":"")} tabIndex={0}
    role="group" aria-label="记忆星云，用方向键旋转视角" onPointerDown={begin} onPointerMove={move}
    onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onKeyDown={event=>{
      if(event.target!==event.currentTarget) return;
      const steps:Record<string,[number,number]>={ArrowLeft:[-.14,0],ArrowRight:[.14,0],ArrowUp:[0,-.14],ArrowDown:[0,.14]};
      const step=steps[event.key];
      if(step){event.preventDefault();rotate(...step);}
    }}>
    <canvas ref={background} className="mg-stars" width={640} height={460} aria-hidden="true"/>
    <canvas ref={network} className="mg-canvas" aria-hidden="true"/>
    <div className="mg-core" style={position(project(origin),"#d6ceff")} aria-hidden="true"/>
    {hubs.map(hub=><span key={hub.type} className="mg-hub" style={position(project(hub.point),hub.color)}><i/>{hub.name}</span>)}
    {nodes.map(node=><button key={node.id} type="button" aria-label={`查看记忆：${node.label}`} aria-pressed={selected===node.id}
      title={node.label} style={position(project(node.point),node.hub.color)} onClick={event=>{
        if(!event.detail||!suppressClick.current)onSelect(node.id);
      }}
      className={"mg-neuron"+(active.has(node.id)?" is-recalled":"")+(selected===node.id?" is-selected":"")}><span/></button>)}
    {children}
    <div className="mg-nav" role="group" aria-label="星云视角">
      <span>拖动旋转</span>
      <button type="button" title="缩小" aria-label="缩小" disabled={view.zoom<=.7} onClick={()=>zoom(-.15)}><Minus size={16}/></button>
      <button type="button" title="放大" aria-label="放大" disabled={view.zoom>=1.7} onClick={()=>zoom(.15)}><Plus size={16}/></button>
      <button type="button" title="重置视角" aria-label="重置视角" onClick={()=>setView(homeView)}><Focus size={15}/></button>
    </div>
  </div>;
}
