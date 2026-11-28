import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {LogOut,Mic,MicOff,Monitor,Wallet} from "lucide-react";
import {invoke,isTauri} from "@tauri-apps/api/core";
import {emitTo} from "@tauri-apps/api/event";
import {getCurrentWindow} from "@tauri-apps/api/window";
import {api} from "./api";
import {useAppearance,type Appearance} from "./appearance";
import {useDesktopConnection} from "./desktopConnection";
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
  const menuElement=useRef<HTMLDivElement>(null);
  const [menuError,setMenuError]=useState('');
  const [balance,setBalance]=useState<MenuBalance>();
  const balanceRequest=useRef(0);
  const [continuous,setContinuous]=useState(false);
  const [appearance,setAppearance]=useState<Appearance>();
  useAppearance(appearance);
  const phase=frame?.phase??"idle";
  useDesktopConnection(({type,payload})=>{
    if(type==="state"){setRole(payload.roles[0]);setFrame(payload.frames[identifier]);setPaused(payload.paused);setContinuous(payload.active_role===identifier&&!payload.single_turn);setAppearance(payload.appearance);refresh(value=>value+1);}
    if(type==="asr.conversation")setContinuous(payload.role_id===identifier&&!payload.single_turn);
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
    return ()=>document.removeEventListener('pointerdown',dismiss,true);
  },[menu]);
  useLayoutEffect(()=>{
    const element=menuElement.current;
    if(!menu||!element)return;
    element.style.left=`${Math.max(6,Math.min(menu.x,window.innerWidth-element.offsetWidth-6))}px`;
    element.style.top=`${Math.max(6,Math.min(menu.y,window.innerHeight-element.offsetHeight-6))}px`;
  },[menu,balance]);
  function menuAction(action:()=>Promise<unknown>){
    setMenu(null);
    void action().catch(error=>setMenuError(String(error)));
  }
  async function showBalance(){
    if(balance?.status==='loading')return;
    const request=++balanceRequest.current;
    setBalance({status:'loading'});
    try{
      const result=await api<DeepSeekBalance>('/deepseek/balance');
      if(request===balanceRequest.current)setBalance({status:'ready',result});
    }catch(error){
      if(request===balanceRequest.current)setBalance({status:'error',message:(error as Error).message});
    }
  }
  const wanted=(phase==="idle"&&idle)||role?.animations[phase]||role?.animations.idle;
  const clip=clips.find(item=>item.id===wanted&&item.enabled);
  if(!role||paused||!role.visible)return null;
  return <div className="pet-window-surface" data-phase={phase}
    onKeyDown={event=>{if(event.key==='Escape')setMenu(null);}}
    onContextMenu={event=>{
      if(!isTauri())return;
      event.preventDefault();setMenuError('');
      balanceRequest.current++;setBalance(undefined);
      void getCurrentWindow().setFocus().catch(()=>{});
      setMenu({x:event.clientX,y:event.clientY});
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
    {menu&&<div className="pet-menu" role="menu" aria-label={`${role.name}的快捷菜单`} ref={menuElement} onPointerDown={event=>event.stopPropagation()}
      onKeyDown={event=>{
        if(event.key!=='ArrowDown'&&event.key!=='ArrowUp')return;
        const items=[...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
        const index=items.indexOf(document.activeElement as HTMLButtonElement);
        items[(index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();
        event.preventDefault();
      }}>
      <div className="pet-menu-heading"><span>{identifier==='default'?<img src="/app-icon.png" alt=""/>:<Monitor size={17}/>}</span>
        <div><strong>{role.name}</strong><small>{continuous?'长对话中':'桌面伙伴'}</small></div>
      </div>
      <button role="menuitem" autoFocus onClick={()=>menuAction(()=>continuous?
        api(`/asr/conversation/${identifier}`,'PUT',{enabled:false}):emitTo('main','pet-start-conversation',identifier))}>
        {continuous?<MicOff size={16}/>:<Mic size={16}/>}<span>{continuous?'结束长对话':'开始长对话'}</span>
      </button>
      <button role="menuitem" type="button" aria-label="查询 DeepSeek 余额" aria-disabled={balance?.status==='loading'}
        title={balance?.status==='error'?balance.message:undefined} onClick={()=>void showBalance()}>
        <Wallet size={16}/><span className="pet-menu-balance" aria-live="polite">
          {!balance?'DeepSeek 余额':balance.status==='loading'?'正在查询…':balance.status==='error'?'查询失败 · 重试':
            balance.result.balance_infos.length?balance.result.balance_infos.map(row=><span key={row.currency}>{balanceAmount(row)}</span>):
            (balance.result.is_available?'暂无余额记录':'余额不足')}
        </span>
      </button>
      <div className="pet-menu-divider" role="separator"/>
      <button role="menuitem" className="pet-quit" onClick={()=>menuAction(()=>invoke('exit_desktop'))}><LogOut size={16}/><span>退出</span></button>
    </div>}
    {menuError&&<div className="pet-menu-error" role="alert">{menuError}</div>}
  </div>;
}
