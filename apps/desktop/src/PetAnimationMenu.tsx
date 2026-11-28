import {useEffect,useRef,useState} from "react";
import {ArrowLeft,ChevronRight,Folder,Play,UserRound} from "lucide-react";
import {api} from "./api";
import type {Clip} from "./types";

type PlaybackRole={id:string;name:string;clips:Pick<Clip,'id'|'label'|'category'>[]};
type PlaybackLibrary={roles:PlaybackRole[];categories:Record<string,string>};

export default function PetAnimationMenu({close,play}:{close:()=>void;play:(roleId:string,clipId:string)=>void}) {
  const [library,setLibrary]=useState<PlaybackLibrary>();
  const [error,setError]=useState('');
  const [role,setRole]=useState<PlaybackRole>();
  const [category,setCategory]=useState('');
  const back=useRef<HTMLButtonElement>(null);
  const list=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    let active=true;
    void api<PlaybackLibrary>('/animations/playback').then(result=>{if(active)setLibrary(result);},
      err=>{if(active)setError(err.message);});
    return ()=>{active=false;};
  },[]);
  useEffect(()=>{back.current?.focus();if(list.current)list.current.scrollTop=0;},[role,category]);
  function goBack(){
    if(category)setCategory('');
    else if(role)setRole(undefined);
    else close();
  }
  const roleCategories=new Set(role?.clips.map(clip=>clip.category));
  const folders=Object.entries(library?.categories??{}).filter(([id])=>roleCategories.has(id));
  const title=category?library?.categories[category]:role?.name??'播放动画';
  return <>
    <button className="pet-animation-back" type="button" role="menuitem" aria-label="返回上一级" ref={back} onClick={goBack}>
      <ArrowLeft size={16}/><span>{title}{category&&<small>{role?.name}</small>}</span>
    </button>
    <div className="pet-animation-options" role="presentation" ref={list}>
      {!library?<p role="status">{error||'正在读取动画…'}</p>:!role?
        library.roles.map(item=><button key={item.id} type="button" role="menuitem" onClick={()=>setRole(item)}>
          <UserRound size={15}/><span>{item.name}</span><ChevronRight size={14}/>
        </button>):!category?
        folders.map(([id,name])=><button key={id} type="button" role="menuitem" onClick={()=>setCategory(id)}>
          <Folder size={15}/><span>{name}</span><ChevronRight size={14}/>
        </button>):
        role.clips.filter(clip=>clip.category===category).map(clip=><button key={clip.id} type="button" role="menuitem" onClick={()=>play(role.id,clip.id)}>
          <Play size={15}/><span>{clip.label}</span>
        </button>)}
      {library&&(role?!role.clips.length:!library.roles.length)&&<p role="status">{role?'这个角色还没有启用的动画。':'桌面上没有可播放动画的角色。'}</p>}
    </div>
  </>;
}
