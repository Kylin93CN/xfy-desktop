import {useEffect,useState} from "react";
import {invoke,isTauri} from "@tauri-apps/api/core";
import {getCurrentWindow} from "@tauri-apps/api/window";
import {api} from "./api";
import {useAppearance,type Appearance} from "./appearance";
import {useDesktopConnection} from "./desktopConnection";
import {chooseIdle} from "./weightedIdle";
import {animationUrl,type Clip,type Frame,type Role} from "./types";

type PetRole=Pick<Role,"id"|"visible"|"animations"|"idle_animations"|"audio"> & {name:string};

export function Fish({phase="idle"}:{phase?:string}) {
  return <div className="fish" data-phase={phase} aria-hidden="true"><i/><i/><b/><span/></div>;
}

export default function PetWindow({identifier}:{identifier:string}) {
  const [role,setRole]=useState<PetRole>();
  const [frame,setFrame]=useState<Frame|null>(null);
  const [revision,refresh]=useState(0);
  const [clips,setClips]=useState<Clip[]>([]);
  const [idle,setIdle]=useState('');
  const [paused,setPaused]=useState(false);
  const [manual,setManual]=useState<{play_id:string;clip:Clip}>();
  const [error,setError]=useState('');
  const [continuous,setContinuous]=useState(false);
  const [appearance,setAppearance]=useState<Appearance>();
  useAppearance(appearance);
  const phase=frame?.phase??'idle';
  useDesktopConnection(({type,payload})=>{
    if(type==='state'){
      setRole(payload.roles[0]);setFrame(payload.frames[identifier]);setPaused(payload.paused);
      setContinuous(payload.active_role===identifier&&!payload.single_turn);setAppearance(payload.appearance);refresh(value=>value+1);
      if(payload.paused||!payload.roles[0]?.visible)setManual(undefined);
    }
    if(type==='asr.conversation')setContinuous(payload.role_id===identifier&&!payload.single_turn);
    if(type==='run'&&!payload.id)setFrame(null);
    if(type==='frame')setFrame(payload);
    if(type==='animations')refresh(value=>value+1);
    if(type==='animation.play')setManual(payload);
  },()=>{},identifier);
  useEffect(()=>{
    if(!revision)return;
    let active=true;
    void api<{manifest:{clips:Clip[]}}>(`/animations?role_id=${encodeURIComponent(identifier)}`).then(value=>{if(active)setClips(value.manifest.clips);}).catch(()=>{});
    return ()=>{active=false;};
  },[identifier,revision]);
  useEffect(()=>{if(phase==='idle'&&role)setIdle(chooseIdle(role.idle_animations)??'');},[phase,role]);
  useEffect(()=>{
    const lock=()=>{setPaused(true);setManual(undefined);},unlock=()=>setPaused(false);
    window.addEventListener('pet-session-lock',lock);window.addEventListener('pet-session-unlock',unlock);
    return ()=>{window.removeEventListener('pet-session-lock',lock);window.removeEventListener('pet-session-unlock',unlock);};
  },[]);
  const wanted=(phase==='idle'&&idle)||role?.animations[phase]||role?.animations.idle;
  const clip=manual?.clip??clips.find(item=>item.id===wanted&&item.enabled);
  if(!role||paused||!role.visible)return null;
  return <div className="pet-window-surface" data-phase={phase}
    onContextMenu={event=>{
      if(!isTauri())return;
      event.preventDefault();setError('');
      void invoke('open_pet_menu',{x:event.clientX,y:event.clientY,name:role.name,continuous,appearance:appearance??null})
        .catch(message=>setError(String(message)));
    }} onPointerDown={event=>{
      if(event.button===0&&isTauri())void getCurrentWindow().startDragging().catch(()=>{});
    }}>
    {frame?.text&&<div className="pet-bubble">{frame.text}</div>}
    <div className="pet-visual" key={manual?.play_id??clip?.id??phase}>
      {clip?<video src={animationUrl(clip)} autoPlay playsInline muted={!role.audio}
        loop={!manual&&(phase!=='idle'||role.idle_animations.length<2)} onError={()=>{
          if(manual){setManual(current=>current?.play_id===manual.play_id?undefined:current);setError('动画无法播放。');}
        }} onEnded={event=>{
          if(manual){setManual(current=>current?.play_id===manual.play_id?undefined:current);return;}
          const next=chooseIdle(role.idle_animations,idle);
          if(next===idle){event.currentTarget.currentTime=0;void event.currentTarget.play().catch(()=>{});}else setIdle(next);
        }}/>:<Fish phase={phase}/>}
    </div>
    <span className="pet-name">{role.name}</span>
    {error&&<div className="pet-menu-error" role="alert">{error}</div>}
  </div>;
}
