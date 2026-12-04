import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {ChevronRight,Film,LogOut,Mic,MicOff,Monitor} from "lucide-react";
import {invoke} from "@tauri-apps/api/core";
import {emitTo,listen} from "@tauri-apps/api/event";
import {api} from "./api";
import {useAppearance,type Appearance} from "./appearance";
import PetAnimationMenu,{animationRoles,animationTrigger} from "./PetAnimationMenu";
import {petMenuLayout} from "./petMenuLayout";
import {RoleAvatar} from "./RoleAvatar";
import {balanceAmount,type DeepSeekBalance} from "./types";

type Request={generation:number;roleId:string;name:string;continuous:boolean;localVoice?:boolean;appearance:Appearance|null;x:number;y:number};

export default function PetContextMenu(){
  const [request,setRequest]=useState<Request|null>(null);
  useAppearance(request?.appearance??undefined);
  useEffect(()=>{
    let active=true;
    const off=Promise.all([listen<Request>('pet-context-open',event=>{if(active)setRequest(event.payload);}),
      listen('pet-context-close',()=>{if(active)setRequest(null);})]);
    void off.then(()=>invoke<Request|null>('current_pet_menu')).then(value=>{
      if(active&&value)setRequest(current=>!current||value.generation>=current.generation?value:current);
    }).catch(()=>{});
    return ()=>{active=false;void off.then(handlers=>handlers.forEach(handler=>handler())).catch(()=>{});};
  },[]);
  return request?<Menu key={request.generation} request={request}/>:null;
}

function Menu({request}:{request:Request}){
  const [showAnimations,setShowAnimations]=useState(false);
  const [balance,setBalance]=useState<DeepSeekBalance>();
  const [balanceError,setBalanceError]=useState('');
  const [error,setError]=useState('');
  const [avatar,setAvatar]=useState<string|null>(null);
  const elementRef=useRef<HTMLDivElement>(null);
  const triggerRef=useRef<HTMLButtonElement>(null);
  const hideAnimations=useRef<number|undefined>(undefined);
  const close=()=>invoke('close_pet_menu',{generation:request.generation});

  useEffect(()=>{
    let active=true;
    const session=api('/session');
    void session.then(()=>api<{roles:{avatar:string|null}[]}>(`/state?role_id=${encodeURIComponent(request.roleId)}`))
      .then(value=>{if(active)setAvatar(value.roles[0]?.avatar??null);}).catch(()=>{});
    void session.then(()=>api<DeepSeekBalance>('/deepseek/balance'))
      .then(value=>{if(active)setBalance(value);},problem=>{if(active)setBalanceError(problem.message);});
    return ()=>{active=false;window.clearTimeout(hideAnimations.current);};
  },[request.roleId]);
  useLayoutEffect(()=>{
    const element=elementRef.current,trigger=triggerRef.current;
    if(!element||!trigger)return;
    const position=()=>{
      const layout=petMenuLayout({x:request.x,y:request.y,width:element.offsetWidth,height:element.offsetHeight},
        {top:trigger.offsetTop,height:trigger.offsetHeight},{width:innerWidth,height:innerHeight});
      element.style.left=`${layout.left}px`;element.style.top=`${layout.top}px`;element.dataset.flyoutSide=layout.side;
      element.style.setProperty('--flyout-x',`${layout.flyoutX}px`);
      element.style.setProperty('--flyout-y',`${layout.flyoutY}px`);
      element.style.setProperty('--flyout-width',`${layout.width}px`);
      element.style.setProperty('--flyout-height',`${layout.height}px`);
      element.dispatchEvent(new Event('pet-menu-position'));
    };
    position();
    const observer=new ResizeObserver(position);observer.observe(element);
    window.addEventListener('resize',position);
    return ()=>{observer.disconnect();window.removeEventListener('resize',position);};
  },[request.x,request.y]);

  function action(run:()=>Promise<unknown>){
    setError('');
    void run().then(close).catch(problem=>setError(String(problem instanceof Error?problem.message:problem)));
  }
  function openAnimations(){window.clearTimeout(hideAnimations.current);setShowAnimations(true);}
  function scheduleHide(){
    window.clearTimeout(hideAnimations.current);
    hideAnimations.current=window.setTimeout(()=>setShowAnimations(false),160);
  }

  return <div className="pet-popup-surface" onPointerDown={()=>void close()} onContextMenu={event=>event.preventDefault()}
    onKeyDown={event=>{if(event.key==='Escape')void close();}}>
    <div className="pet-menu" role="menu" aria-label={`${request.name}的快捷菜单`} ref={elementRef} onPointerDown={event=>event.stopPropagation()}
      onKeyDown={event=>{
        const focused=document.activeElement as HTMLElement|null;
        const submenu=focused?.closest('[role=menu]')??event.currentTarget;
        if(event.key==='ArrowRight'||event.key==='ArrowLeft'){
          const target=event.key==='ArrowRight'?document.getElementById(focused?.getAttribute('aria-controls')??'')?.querySelector<HTMLButtonElement>('button'):
            document.getElementById(submenu.getAttribute('aria-labelledby')??'');
          if(target){target.focus();event.preventDefault();}
          return;
        }
        if(event.key!=='ArrowDown'&&event.key!=='ArrowUp')return;
        const items=[...submenu.querySelectorAll<HTMLButtonElement>('button')].filter(button=>button.closest('[role=menu]')===submenu);
        const index=items.indexOf(focused as HTMLButtonElement);
        items[(index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();
        event.preventDefault();
      }}>
      <div className="pet-menu-heading"><span><RoleAvatar id={request.roleId} src={avatar} fallback={<Monitor size={17}/>}/></span>
        <div><strong>{request.name}</strong><small>{request.continuous?'长对话中':'桌面伙伴'}</small></div>
      </div>
      {request.localVoice!==false&&<button role="menuitem" autoFocus onPointerEnter={scheduleHide} onClick={()=>action(()=>request.continuous?
        api(`/asr/conversation/${request.roleId}`,'PUT',{enabled:false}):emitTo('main','pet-start-conversation',request.roleId))}>
        {request.continuous?<MicOff size={16}/>:<Mic size={16}/>}<span>{request.continuous?'结束长对话':'开始长对话'}</span>
      </button>}
      <button id={animationTrigger} ref={triggerRef} role="menuitem" type="button" aria-haspopup="menu"
        aria-controls={animationRoles} aria-expanded={showAnimations} onPointerEnter={openAnimations} onFocus={openAnimations} onClick={openAnimations}>
        <Film size={16}/><span>播放动画</span><ChevronRight size={14}/>
      </button>
      <div className="pet-menu-balance" role="status" aria-label="DeepSeek 余额" title={balanceError||undefined} onPointerEnter={scheduleHide}>
        <small>DeepSeek 余额</small>
        {balanceError?<span>暂不可用</span>:!balance?<span>正在查询…</span>:
          balance.balance_infos.length?balance.balance_infos.map(row=><strong key={row.currency}>{balanceAmount(row)}</strong>):
          <span>{balance.is_available?'暂无余额记录':'余额不足'}</span>}
      </div>
      {error&&<span className="pet-context-error" role="alert">{error}</span>}
      <div className="pet-menu-divider" role="separator"/>
      <button role="menuitem" className="pet-quit" onPointerEnter={scheduleHide} onClick={()=>action(()=>invoke('exit_desktop'))}><LogOut size={16}/><span>退出</span></button>
      {showAnimations&&<PetAnimationMenu keepOpen={()=>window.clearTimeout(hideAnimations.current)}
        play={(roleId,clipId)=>action(()=>api('/animations/playback','POST',{role_id:roleId,clip_id:clipId}))}/>}
    </div>
  </div>;
}
