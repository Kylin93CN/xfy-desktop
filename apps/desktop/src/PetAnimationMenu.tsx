import {useEffect,useState} from "react";
import {ChevronRight,Folder,Play,UserRound} from "lucide-react";
import {api} from "./api";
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
  useEffect(()=>{
    let active=true;
    void api<PlaybackLibrary>('/animations/playback').then(result=>{if(active)setLibrary(result);},
      err=>{if(active)setError(err.message);});
    return ()=>{active=false;};
  },[]);
  function chooseRole(item:PlaybackRole){
    if(role?.id!==item.id){setRole(item);setCategory('');}
  }
  const roleCategories=new Set(role?.clips.map(clip=>clip.category));
  const folders=Object.entries(library?.categories??{}).filter(([id])=>roleCategories.has(id));
  return <div className="pet-animation-flyout" onPointerEnter={keepOpen}>
    <div id={animationRoles} className="pet-animation-column" role="menu" aria-labelledby={animationTrigger}>
      {!library?<p role="status">{error||'正在读取动画…'}</p>:library.roles.map(item=>
        <button id={`animation-role-${item.id}`} key={item.id} type="button" role="menuitem" aria-haspopup="menu"
          aria-controls={animationCategories} aria-expanded={item.id===role?.id} onPointerEnter={()=>chooseRole(item)}
          onFocus={()=>chooseRole(item)} onClick={()=>chooseRole(item)}>
          <UserRound size={14}/><span>{item.name}</span><ChevronRight className="pet-menu-chevron" size={13}/>
        </button>)}
      {library?.roles.length===0&&<p role="status">没有可播放动画的角色。</p>}
    </div>
    {role&&<div id={animationCategories} className="pet-animation-column" role="menu" aria-labelledby={`animation-role-${role.id}`}>
      {folders.map(([id,name])=><button id={`animation-category-${id}`} key={id} type="button" role="menuitem" aria-haspopup="menu"
        aria-controls={animationClips} aria-expanded={id===category} onPointerEnter={()=>setCategory(id)}
        onFocus={()=>setCategory(id)} onClick={()=>setCategory(id)}>
        <Folder size={14}/><span>{name}</span><ChevronRight className="pet-menu-chevron" size={13}/>
      </button>)}
      {!folders.length&&<p role="status">没有启用的动画。</p>}
    </div>}
    {role&&category&&<div id={animationClips} className="pet-animation-column" role="menu" aria-labelledby={`animation-category-${category}`}>
      {role.clips.filter(clip=>clip.category===category).map(clip=><button key={clip.id} type="button" role="menuitem" onClick={()=>play(role.id,clip.id)}>
        <Play size={14}/><span>{clip.label}</span>
      </button>)}
    </div>}
  </div>;
}
