import {useEffect,useState} from "react";
import {invoke,isTauri} from "@tauri-apps/api/core";
import {getCurrentWindow} from "@tauri-apps/api/window";
import {api} from "./api";
import {useDesktopConnection} from "./desktopConnection";
import {chooseIdle} from "./weightedIdle";
import {animationUrl,type Clip,type Frame,type Role} from "./types";

type PetRole=Pick<Role,"id"|"visible"|"animations"|"idle_animations"|"animation_scale"|"audio"> & {name:string};
export function Fish({phase="idle"}:{phase?:string}) {
  return <div className="fish" data-phase={phase} aria-hidden="true"><i/><i/><b/><span/></div>;
}

export default function PetWindow({identifier}:{identifier:string}) {
  const [role,setRole]=useState<PetRole>();
  const [frame,setFrame]=useState<Frame|null>(null);
  const [revision,refresh]=useState(0);
  const [clips,setClips]=useState<Clip[]>([]);
  const [idle,setIdle]=useState("");
  const [paused,setPaused]=useState(false);
  const [menu,setMenu]=useState<{x:number;y:number}|null>(null);
  const [menuError,setMenuError]=useState('');
  const phase=frame?.phase??"idle";
  useDesktopConnection(({type,payload})=>{
    if(type==="state"){setRole(payload.roles[0]);setFrame(payload.frames[identifier]);setPaused(payload.paused);refresh(value=>value+1);}
    if(type==="run"&&!payload.id)setFrame(null);
    if(type==="frame")setFrame(payload);
    if(type==="animations")refresh(value=>value+1);
  },()=>{},identifier);
  useEffect(()=>{
    if(!revision)return;
    let active=true;
    void api<{manifest:{clips:Clip[]}}>(`/animations?role_id=${encodeURIComponent(identifier)}`).then(value=>{if(active)setClips(value.manifest.clips);}).catch(()=>{});
    return ()=>{active=false;};
  },[identifier,revision]);
  useEffect(()=>{if(phase==="idle"&&role)setIdle(chooseIdle(role.idle_animations)??"");},[phase,role]);
  useEffect(()=>{const lock=()=>setPaused(true),unlock=()=>setPaused(false);window.addEventListener('pet-session-lock',lock);window.addEventListener('pet-session-unlock',unlock);
    return ()=>{window.removeEventListener('pet-session-lock',lock);window.removeEventListener('pet-session-unlock',unlock);};},[]);
  const wanted=(phase==="idle"&&idle)||role?.animations[phase]||role?.animations.idle;
  const clip=clips.find(item=>item.id===wanted&&item.enabled);
  if(!role||paused||!role.visible)return null;
  return <div className="pet-window-surface" data-phase={phase}
    onKeyDown={event=>{if(event.key==='Escape')setMenu(null);}}
    onContextMenu={event=>{
      if(!isTauri())return;
      event.preventDefault();setMenuError('');
      setMenu({x:Math.max(4,Math.min(event.clientX,window.innerWidth-178)),y:Math.max(4,Math.min(event.clientY,window.innerHeight-60))});
    }} onPointerDown={event=>{
      if(menu){setMenu(null);return;}
      if(event.button===0&&isTauri())void getCurrentWindow().startDragging().catch(()=>{});
    }}>
    {frame?.text&&<div className="pet-bubble">{frame.text}</div>}
    <div className="pet-visual" key={clip?.id??phase}>
      {clip?<video src={animationUrl(clip)} autoPlay playsInline muted={!role.audio}
        loop={phase!=="idle"||role.idle_animations.length<2} onEnded={event=>{
          const next=chooseIdle(role.idle_animations,idle);
          if(next===idle){event.currentTarget.currentTime=0;void event.currentTarget.play().catch(()=>{});}else setIdle(next);
        }}/>:<Fish phase={phase}/>}
    </div>
    <span className="pet-name">{role.name}</span>
    {menu&&<div className="pet-menu" role="menu" style={{left:menu.x,top:menu.y}} onPointerDown={event=>event.stopPropagation()}>
      <button role="menuitem" autoFocus onClick={()=>{
        setMenu(null);void invoke('toggle_desktop_icons').catch(error=>setMenuError(String(error)));
      }}>显示／隐藏桌面图标</button>
    </div>}
    {menuError&&<div className="pet-menu-error" role="alert">{menuError}</div>}
  </div>;
}
