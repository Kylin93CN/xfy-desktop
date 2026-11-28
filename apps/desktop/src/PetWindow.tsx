import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {ChevronRight,Film,LogOut,Mic,MicOff,Monitor} from "lucide-react";
import {invoke,isTauri} from "@tauri-apps/api/core";
import {emitTo} from "@tauri-apps/api/event";
import {getCurrentWindow} from "@tauri-apps/api/window";
import {api} from "./api";
import {useAppearance,type Appearance} from "./appearance";
import {useDesktopConnection} from "./desktopConnection";
import PetAnimationMenu,{animationRoles,animationTrigger} from "./PetAnimationMenu";
import {petMenuLayout} from "./petMenuLayout";
import {chooseIdle} from "./weightedIdle";
import {animationUrl,balanceAmount,type Clip,type DeepSeekBalance,type Frame,type Role} from "./types";

type PetRole=Pick<Role,"id"|"visible"|"animations"|"idle_animations"|"animation_scale"|"audio"> & {name:string};
type MenuBalance={status:'loading'}|{status:'ready';result:DeepSeekBalance}|{status:'error';message:string};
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
  const [showAnimations,setShowAnimations]=useState(false);
  const [manual,setManual]=useState<{play_id:string;clip:Clip}>();
  const menuElement=useRef<HTMLDivElement>(null);
  const triggerElement=useRef<HTMLButtonElement>(null);
  const hideAnimations=useRef<number|undefined>(undefined);
  const [menuError,setMenuError]=useState('');
  const [balance,setBalance]=useState<MenuBalance>();
  const [continuous,setContinuous]=useState(false);
  const [appearance,setAppearance]=useState<Appearance>();
  useAppearance(appearance);
  const phase=frame?.phase??"idle";
  useDesktopConnection(({type,payload})=>{
    if(type==="state"){setRole(payload.roles[0]);setFrame(payload.frames[identifier]);setPaused(payload.paused);setContinuous(payload.active_role===identifier&&!payload.single_turn);setAppearance(payload.appearance);refresh(value=>value+1);if(payload.paused||!payload.roles[0]?.visible){setManual(undefined);setMenu(null);}}
    if(type==="asr.conversation")setContinuous(payload.role_id===identifier&&!payload.single_turn);
    if(type==="run"&&!payload.id)setFrame(null);
    if(type==="frame")setFrame(payload);
    if(type==="animations")refresh(value=>value+1);
    if(type==="animation.play")setManual(payload);
  },()=>{},identifier);
  useEffect(()=>{
    if(!revision)return;
    let active=true;
    void api<{manifest:{clips:Clip[]}}>(`/animations?role_id=${encodeURIComponent(identifier)}`).then(value=>{if(active)setClips(value.manifest.clips);}).catch(()=>{});
    return ()=>{active=false;};
  },[identifier,revision]);
  useEffect(()=>{if(phase==="idle"&&role)setIdle(chooseIdle(role.idle_animations)??"");},[phase,role]);
  useEffect(()=>{const lock=()=>{setPaused(true);setManual(undefined);setMenu(null);},unlock=()=>setPaused(false);window.addEventListener('pet-session-lock',lock);window.addEventListener('pet-session-unlock',unlock);
    return ()=>{window.removeEventListener('pet-session-lock',lock);window.removeEventListener('pet-session-unlock',unlock);};},[]);
  useEffect(()=>{
    const dismiss=()=>setMenu(null);
    window.addEventListener('blur',dismiss);
    let closed=false,detach:(()=>void)|undefined;
    if(isTauri())void getCurrentWindow().onFocusChanged(({payload})=>{if(!payload)dismiss();})
      .then(off=>{if(closed)off();else detach=off;}).catch(()=>{});
    return ()=>{closed=true;detach?.();window.removeEventListener('blur',dismiss);};
  },[]);
  useEffect(()=>{
    if(!menu)return;
    const dismiss=(event:PointerEvent)=>{if(!menuElement.current?.contains(event.target as Node))setMenu(null);};
    document.addEventListener('pointerdown',dismiss,true);
    return ()=>{document.removeEventListener('pointerdown',dismiss,true);window.clearTimeout(hideAnimations.current);};
  },[menu]);
  useLayoutEffect(()=>{
    const element=menuElement.current;
    const trigger=triggerElement.current;
    if(!menu||!element||!trigger)return;
    const position=()=>{
      const layout=petMenuLayout({...menu,width:element.offsetWidth,height:element.offsetHeight},
        {top:trigger.offsetTop,height:trigger.offsetHeight},{width:innerWidth,height:innerHeight});
      element.style.left=`${layout.left}px`;
      element.style.top=`${layout.top}px`;
      element.dataset.flyoutSide=layout.side;
      element.style.setProperty('--flyout-x',`${layout.flyoutX}px`);
      element.style.setProperty('--flyout-y',`${layout.flyoutY}px`);
      element.style.setProperty('--flyout-width',`${layout.width}px`);
      element.style.setProperty('--flyout-height',`${layout.height}px`);
    };
    position();
    const observer=new ResizeObserver(position);observer.observe(element);
    window.addEventListener('resize',position);
    return ()=>{observer.disconnect();window.removeEventListener('resize',position);};
  },[menu]);
  useEffect(()=>{
    if(!menu)return;
    let active=true;
    setBalance({status:'loading'});
    void api<DeepSeekBalance>('/deepseek/balance').then(result=>{if(active)setBalance({status:'ready',result});},
      error=>{if(active)setBalance({status:'error',message:error.message});});
    return ()=>{active=false;};
  },[menu]);
  function menuAction(action:()=>Promise<unknown>){
    setMenu(null);
    void action().catch(error=>setMenuError(String(error)));
  }
  function openAnimations(){
    window.clearTimeout(hideAnimations.current);setShowAnimations(true);
  }
  function scheduleHideAnimations(){
    window.clearTimeout(hideAnimations.current);
    hideAnimations.current=window.setTimeout(()=>setShowAnimations(false),160);
  }
  const wanted=(phase==="idle"&&idle)||role?.animations[phase]||role?.animations.idle;
  const clip=manual?.clip??clips.find(item=>item.id===wanted&&item.enabled);
  if(!role||paused||!role.visible)return null;
  return <div className="pet-window-surface" data-phase={phase}
    onKeyDown={event=>{if(event.key==='Escape')setMenu(null);}}
    onContextMenu={event=>{
      if(!isTauri())return;
      event.preventDefault();setMenuError('');
      setBalance(undefined);setShowAnimations(false);
      void getCurrentWindow().setFocus().catch(()=>{});
      setMenu({x:event.clientX,y:event.clientY});
    }} onPointerDown={event=>{
      if(menu){setMenu(null);return;}
      if(event.button===0&&isTauri())void getCurrentWindow().startDragging().catch(()=>{});
    }}>
    {frame?.text&&<div className="pet-bubble">{frame.text}</div>}
    <div className="pet-visual" key={manual?.play_id??clip?.id??phase}>
      {clip?<video src={animationUrl(clip)} autoPlay playsInline muted={!role.audio}
        loop={!manual&&(phase!=="idle"||role.idle_animations.length<2)} onError={()=>{
          if(manual){setManual(current=>current?.play_id===manual.play_id?undefined:current);setMenuError('动画无法播放。');}
        }} onEnded={event=>{
          if(manual){setManual(current=>current?.play_id===manual.play_id?undefined:current);return;}
          const next=chooseIdle(role.idle_animations,idle);
          if(next===idle){event.currentTarget.currentTime=0;void event.currentTarget.play().catch(()=>{});}else setIdle(next);
        }}/>:<Fish phase={phase}/>}
    </div>
    <span className="pet-name">{role.name}</span>
    {menu&&<div className="pet-menu" role="menu" aria-label={`${role.name}的快捷菜单`} ref={menuElement} onPointerDown={event=>event.stopPropagation()}
      onKeyDown={event=>{
        const focused=document.activeElement as HTMLElement|null;
        const submenu=focused?.closest('[role=menu]')??event.currentTarget;
        const leftward=event.currentTarget.dataset.flyoutSide==='left';
        if(event.key===(leftward?'ArrowLeft':'ArrowRight')){
          const target=document.getElementById(focused?.getAttribute('aria-controls')??'')?.querySelector<HTMLButtonElement>('button');
          if(target){target.focus();event.preventDefault();}
          return;
        }
        if(event.key===(leftward?'ArrowRight':'ArrowLeft')){
          const target=document.getElementById(submenu.getAttribute('aria-labelledby')??'');
          if(target){target.focus();event.preventDefault();}
          return;
        }
        if(event.key!=='ArrowDown'&&event.key!=='ArrowUp')return;
        const items=[...submenu.querySelectorAll<HTMLButtonElement>('button')].filter(button=>button.closest('[role=menu]')===submenu);
        const index=items.indexOf(document.activeElement as HTMLButtonElement);
        items[(index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();
        event.preventDefault();
      }}>
      <div className="pet-menu-heading"><span>{identifier==='default'?<img src="/app-icon.png" alt=""/>:<Monitor size={17}/>}</span>
        <div><strong>{role.name}</strong><small>{continuous?'长对话中':'桌面伙伴'}</small></div>
      </div>
      <button role="menuitem" autoFocus onPointerEnter={scheduleHideAnimations} onClick={()=>menuAction(()=>continuous?
        api(`/asr/conversation/${identifier}`,'PUT',{enabled:false}):emitTo('main','pet-start-conversation',identifier))}>
        {continuous?<MicOff size={16}/>:<Mic size={16}/>}<span>{continuous?'结束长对话':'开始长对话'}</span>
      </button>
      <button id={animationTrigger} ref={triggerElement} role="menuitem" type="button" aria-haspopup="menu"
        aria-controls={animationRoles} aria-expanded={showAnimations} onPointerEnter={openAnimations} onFocus={openAnimations} onClick={openAnimations}>
        <Film size={16}/><span>播放动画</span><ChevronRight className="pet-menu-chevron" size={14}/>
      </button>
      <div className="pet-menu-balance" role="status" aria-label="DeepSeek 余额" title={balance?.status==='error'?balance.message:undefined} onPointerEnter={scheduleHideAnimations}>
        <small>DeepSeek 余额</small>
        {!balance||balance.status==='loading'?<span>正在查询…</span>:balance.status==='error'?<span>暂不可用</span>:
          balance.result.balance_infos.length?balance.result.balance_infos.map(row=><strong key={row.currency}>{balanceAmount(row)}</strong>):
          <span>{balance.result.is_available?'暂无余额记录':'余额不足'}</span>}
      </div>
      <div className="pet-menu-divider" role="separator"/>
      <button role="menuitem" className="pet-quit" onPointerEnter={scheduleHideAnimations} onClick={()=>menuAction(()=>invoke('exit_desktop'))}><LogOut size={16}/><span>退出</span></button>
      {showAnimations&&<PetAnimationMenu keepOpen={()=>window.clearTimeout(hideAnimations.current)}
        play={(roleId,clipId)=>menuAction(()=>api('/animations/playback','POST',{role_id:roleId,clip_id:clipId}))}/>}
    </div>}
    {menuError&&<div className="pet-menu-error" role="alert">{menuError}</div>}
  </div>;
}
