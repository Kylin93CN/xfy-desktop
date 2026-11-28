import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {ChevronRight,Folder,Play,UserRound} from "lucide-react";
import {api} from "./api";
import {submenuTop} from "./petMenuLayout";
import type {Clip} from "./types";

type PlaybackRole={id:string;name:string;clips:Pick<Clip,'id'|'label'|'category'>[]};
type PlaybackLibrary={roles:PlaybackRole[];categories:Record<string,string>};

export const animationTrigger='pet-animation-trigger';
export const animationRoles='pet-animation-roles';
const animationCategories='pet-animation-categories';
const animationClips='pet-animation-clips';

export default function PetAnimationMenu({keepOpen,play}:{keepOpen:()=>void;play:(roleId:string,clipId:string)=>void}) {
  const [library,setLibrary]=useState<PlaybackLibrary>();
  const [error,setError]=useState('');
  const [role,setRole]=useState<PlaybackRole>();
  const [category,setCategory]=useState('');
  const flyoutRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    let active=true;
    void api<PlaybackLibrary>('/animations/playback').then(result=>{if(active)setLibrary(result);},
      err=>{if(active)setError(err.message);});
    return ()=>{active=false;};
  },[]);
  useLayoutEffect(()=>{
    const flyout=flyoutRef.current,menu=flyout?.parentElement;
    if(!flyout||!menu)return;
    const columns=[...flyout.querySelectorAll<HTMLElement>('.pet-animation-column')];
    const align=()=>{
      const baseline=flyout.getBoundingClientRect().top;
      for(const column of columns){
        const trigger=document.getElementById(column.getAttribute('aria-labelledby')??'');
        const top=menu.dataset.flyoutSide==='right'&&trigger?
          submenuTop(trigger.getBoundingClientRect().top,column.offsetHeight,innerHeight)-baseline:0;
        column.style.setProperty('--submenu-offset',`${top}px`);
      }
    };
    align();
    const observer=new ResizeObserver(align);observer.observe(flyout);
    for(const column of columns){observer.observe(column);column.addEventListener('scroll',align);}
    menu.addEventListener('pet-menu-position',align);
    return ()=>{observer.disconnect();menu.removeEventListener('pet-menu-position',align);for(const column of columns)column.removeEventListener('scroll',align);};
  },[library,role,category]);
  function chooseRole(item:PlaybackRole){
    if(role?.id!==item.id){setRole(item);setCategory('');}
  }
  const roleCategories=new Set(role?.clips.map(clip=>clip.category));
  const folders=Object.entries(library?.categories??{}).filter(([id])=>roleCategories.has(id));
  return <div className="pet-animation-flyout" ref={flyoutRef} onPointerEnter={keepOpen}>
    <div id={animationRoles} className="pet-animation-column" role="menu" aria-labelledby={animationTrigger}>
      {!library?<p role="status">{error||'正在读取动画…'}</p>:library.roles.map(item=>
        <button id={`animation-role-${item.id}`} key={item.id} type="button" role="menuitem" aria-haspopup="menu" title={item.name}
          aria-controls={animationCategories} aria-expanded={item.id===role?.id} onPointerEnter={()=>chooseRole(item)}
          onFocus={()=>chooseRole(item)} onClick={()=>chooseRole(item)}>
          <UserRound size={14}/><span>{item.name}</span><ChevronRight size={13}/>
        </button>)}
      {library?.roles.length===0&&<p role="status">没有可播放动画的角色。</p>}
    </div>
    {role&&<div id={animationCategories} className="pet-animation-column" role="menu" aria-labelledby={`animation-role-${role.id}`}>
      {folders.map(([id,name])=><button id={`animation-category-${id}`} key={id} type="button" role="menuitem" aria-haspopup="menu" title={name}
        aria-controls={animationClips} aria-expanded={id===category} onPointerEnter={()=>setCategory(id)}
        onFocus={()=>setCategory(id)} onClick={()=>setCategory(id)}>
        <Folder size={14}/><span>{name}</span><ChevronRight size={13}/>
      </button>)}
      {!folders.length&&<p role="status">没有启用的动画。</p>}
    </div>}
    {role&&category&&<div id={animationClips} className="pet-animation-column" role="menu" aria-labelledby={`animation-category-${category}`}>
      {role.clips.filter(clip=>clip.category===category).map(clip=><button key={clip.id} type="button" role="menuitem" title={clip.label} onClick={()=>play(role.id,clip.id)}>
        <Play size={14}/><span>{clip.label}</span>
      </button>)}
    </div>}
  </div>;
}
