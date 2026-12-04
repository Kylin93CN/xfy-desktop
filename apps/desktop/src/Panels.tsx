import {useEffect,useRef,useState} from "react";
import {invoke,isTauri} from "@tauri-apps/api/core";
import {getVersion} from "@tauri-apps/api/app";
import {version as packageVersion} from "../../../package.json";
import {getCurrentWindow} from "@tauri-apps/api/window";
import {Clock3,Fish,FolderOpen,Moon,Play,Plus,RefreshCw,Save,Sparkles,Sun,Upload} from "lucide-react";
import {api} from "./api";
import type {Appearance} from "./appearance";
import CommaListInput from "./CommaListInput";
import CreatorProfileLink from "./CreatorProfileLink";
import {UpdateCheck} from "./SupportControls";
import {avatarImage,RoleAvatar} from "./RoleAvatar";
import {animationUrl,balanceAmount,edgeVoices,isSystemVoice,phases,voiceEngines,type AnimationLibrary,type Clip,type DeepSeekBalance,type Phase,type Role,type Settings,type Snapshot,type VoiceEngine,type VoiceStatus} from "./types";

type Report=(message:string,error?:boolean)=>void;

export function useClips(roleId:string,revision:number,report:Report){
  const [result,setResult]=useState<{roleId:string;clips:Clip[];categories:Record<string,string>}>({roleId:"",clips:[],categories:{}});
  const notify=useRef(report);notify.current=report;
  useEffect(()=>{
    let live=true;
    if(roleId)void api<AnimationLibrary>(`/animations?role_id=${encodeURIComponent(roleId)}`).then(value=>{
      if(live)setResult({roleId,clips:value.manifest.clips,categories:value.config.categories});
    }).catch(error=>{if(live)notify.current(error.message);});
    return ()=>{live=false;};
  },[roleId,revision]);
  return result.roleId===roleId?result:{clips:[],categories:{}};
}

export function Roles({role,avatar,localVoice,clips,report,onSelect,onScalePreview}:{
  role:Role;avatar?:string;localVoice:boolean;clips:Clip[];report:Report;onSelect:(id:string)=>void;
  onScalePreview:(roleId:string,scale?:number)=>void;
}) {
  const [draft,setDraft]=useState(role),[dirty,setDirty]=useState(false);
  const [voices,setVoices]=useState<VoiceStatus['voices']>([]),[busy,setBusy]=useState(false);
  const [optimizing,setOptimizing]=useState(false);
  const [optimized,setOptimized]=useState<{name:string;brief:string;persona:string}>();
  const [idleSearch,setIdleSearch]=useState('');
  const [idleChoice,setIdleChoice]=useState('');
  const idleMenu=useRef<HTMLDetailsElement>(null);
  const avatarInput=useRef<HTMLInputElement>(null);
  const [avatarBusy,setAvatarBusy]=useState(false);
  const dirtyRef=useRef(dirty);
  dirtyRef.current=dirty;
  useEffect(()=>{if(!dirtyRef.current)setDraft(role);},[role]);
  useEffect(()=>{void api<VoiceStatus>('/tts/status').then(state=>setVoices(state.voices)).catch(()=>{});},[]);
  useEffect(()=>{
    onScalePreview(role.id,draft.animation_scale===role.animation_scale?undefined:draft.animation_scale);
  },[draft.animation_scale,role.animation_scale,role.id,onScalePreview]);
  useEffect(()=>()=>onScalePreview(role.id),[role.id,onScalePreview]);
  const enabled=clips.filter(clip=>clip.enabled);
  const idleOptions=enabled.filter(clip=>!draft.idle_animations.some(item=>item.animation===clip.id)
    && `${clip.label} ${clip.id}`.toLowerCase().includes(idleSearch.trim().toLowerCase()));
  const idleCandidate=idleOptions.find(clip=>clip.id===idleChoice);
  function edit(value:Partial<Role>){setDraft(previous=>({...previous,...value}));setDirty(true);}
  async function save(){
    setBusy(true);
    try{const saved=await api<Role>('/roles','PUT',{...draft,animation_ids:role.animation_ids});setDraft(saved);setDirty(false);report('已保存角色。',false);}
    catch(error){report((error as Error).message);}finally{setBusy(false);}
  }
  async function changeAvatar(file?:File){
    setAvatarBusy(true);
    try{
      const path=`/roles/${encodeURIComponent(role.id)}/avatar`;
      if(file){
        const form=new FormData();
        form.append('file',await avatarImage(file),'avatar.png');
        await api(path,'POST',form);
      }else await api(path,'DELETE');
      report(file?'头像已更换。':'已恢复默认头像。',false);
    }catch(error){report((error as Error).message);}
    finally{setAvatarBusy(false);}
  }
  const name=draft.persona.identity.name,brief=draft.persona.identity.role??'';
  function updatePersona(text:string){
    edit({persona:{...draft.persona,identity:{...draft.persona.identity,role:text}}});
  }
  async function optimize(){
    setOptimizing(true);setOptimized(undefined);
    try{setOptimized({name,brief,...await api<{persona:string}>('/persona/optimize','POST',{name,brief})});}
    catch(error){report((error as Error).message);}
    finally{setOptimizing(false);}
  }
  const voice=localVoice||isSystemVoice(draft.voice.provider)?draft.voice:{...draft.voice,provider:'edge' as const};
  const scalePercent=`${Math.round(draft.animation_scale*100)}%`;
  return <fieldset className="role-fields roles-layout" disabled={busy}>
    <section className="panel">
      <div className="section-head"><h2>角色档案</h2><button type="button" className="primary" disabled={!dirty||busy} onClick={()=>void save()}>
        <Save size={16} aria-hidden="true"/>{busy?'正在保存…':'保存当前角色'}</button></div>
      <div className="role-avatar-editor">
        <span className="role-avatar"><RoleAvatar id={role.id} src={avatar} fallback={<Fish size={24}/>}/></span>
        <div className="actions" aria-label="角色头像">
          <input ref={avatarInput} type="file" accept="image/png,image/jpeg,image/webp" aria-label="选择角色头像" hidden
            onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void changeAvatar(file);}}/>
          <button type="button" aria-busy={avatarBusy} disabled={avatarBusy} onClick={()=>avatarInput.current?.click()}>
            {avatarBusy?'正在处理头像…':'更换头像'}</button>
          {avatar&&<button type="button" disabled={avatarBusy} onClick={()=>void changeAvatar()}>恢复默认头像</button>}
        </div>
      </div>
      <div className="form-grid"><label>名字<input value={draft.persona.identity.name} onChange={event=>edit({persona:{...draft.persona,
        identity:{...draft.persona.identity,name:event.target.value}}})}/></label>
        {localVoice&&<label>唤醒词<CommaListInput value={draft.wake_words} onChange={wake_words=>edit({wake_words})}/></label>}</div>
      <label>人设<textarea aria-label="人设" rows={3} maxLength={2000} placeholder="用一句话描述性格和说话风格" value={brief} onChange={event=>updatePersona(event.target.value)}/></label>
      <div className="actions"><button onClick={()=>void optimize()} disabled={optimizing||!name.trim()||!brief.trim()||brief.length>1200}>
        <Sparkles size={16}/>{optimizing?'DeepSeek 正在完善':'用 DeepSeek 优化人设'}</button></div>
      {optimized&&optimized.name===name&&optimized.brief===brief&&<section className="persona-result stack" aria-label="优化后的人设">
        <h3>优化后的人设</h3><p>{optimized.persona}</p>
        <div className="actions"><button type="button" onClick={()=>{updatePersona(optimized.persona);setOptimized(undefined);}}>采用这版</button>
          <button type="button" onClick={()=>setOptimized(undefined)}>取消</button></div>
      </section>}
      <div className="form-grid"><label className="check"><input type="checkbox" checked={draft.visible} onChange={event=>edit({visible:event.target.checked})}/>显示在桌面</label>
        <label><span className="role-scale-value"><span>动画比例</span><strong aria-hidden="true">{scalePercent}</strong></span>
          <input type="range" min={.5} max={2} step={.05} value={draft.animation_scale} aria-valuetext={scalePercent}
            onChange={event=>edit({animation_scale:event.target.valueAsNumber})}/></label></div>
      <h3>主动交流</h3>
      <label className="check"><input type="checkbox" checked={draft.proactive_enabled}
        onChange={event=>edit({proactive_enabled:event.target.checked})}/>空闲时主动开口</label>
      {draft.proactive_enabled&&<><label>平均开口间隔（分钟）<input type="number" min={1} max={240} step={1}
        value={Number.isFinite(draft.proactive_minutes)?draft.proactive_minutes:''}
        onChange={event=>edit({proactive_minutes:event.target.valueAsNumber})}/></label>
        <p className="muted">间隔在设定值上下浮动 20%。说话或对话期间会顺延。需要已配置的 DeepSeek。</p></>}
    </section>
    <section className="panel"><h2>角色声音</h2>
      <div className="form-grid"><label>声音引擎<select value={voice.provider} onChange={event=>edit({voice:{...voice,provider:event.target.value as VoiceEngine}})}>
        {Object.entries(voiceEngines).filter(([value])=>localVoice||isSystemVoice(value)).map(([value,text])=><option key={value} value={value}>{text}</option>)}
      </select></label>{voice.provider==='edge'?<label>Edge 音色<select value={voice.edge_name} onChange={event=>edit({voice:{...voice,edge_name:event.target.value}})}>
        {Object.entries(edgeVoices).map(([value,text])=><option key={value} value={value}>{text}</option>)}</select></label>:
        ['gpt_sovits','breeze'].includes(voice.provider)&&<label>角色音色<select value={voice.custom_id} onChange={event=>edit({voice:{...voice,custom_id:event.target.value}})}>
        <option value="">可莉（随包默认）</option>{voices.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}</div>
      {voice.provider==='breeze'&&<label>Breeze 语气描述<input value={voice.breeze.instruction} onChange={event=>edit({voice:{...voice,breeze:{...voice.breeze,instruction:event.target.value}}})}/></label>}
      {voice.provider.includes('gpt_sovits')&&<div className="form-grid">{(['temperature','top_p','top_k'] as const).map(key=><label key={key}>{key}
        <input type="number" step={key==='top_k'?1:.05} value={voice[key]} onChange={event=>edit({voice:{...voice,[key]:event.target.valueAsNumber}})}/></label>)}</div>}
      <div className="form-grid"><label className="check"><input type="checkbox" checked={voice.enabled}
        onChange={event=>edit({voice:{...voice,enabled:event.target.checked}})}/>语音回复</label><label>语速<input type="number" min={.55} max={1.6} step={.05}
        value={voice.speed} onChange={event=>edit({voice:{...voice,speed:event.target.valueAsNumber}})}/></label></div>
      {!isSystemVoice(voice.provider)&&<><label className="check"><input type="checkbox" checked={Boolean(voice.auto_start)}
        onChange={event=>edit({voice:{...voice,auto_start:event.target.checked}})}/>随桌宠自动启动本地语音服务</label>
        <p className="muted">保存后下次启动桌宠时生效。多个角色设置时，优先加载主角色的音色。</p></>}
    </section>
    <section className="panel role-animation-panel"><h2>状态动画</h2><div className="form-grid">{Object.entries(phases).map(([phase,label])=><label key={phase}>{label}
      <select value={draft.animations[phase as Phase]??''} onChange={event=>{
        const animations={...draft.animations};
        if(event.target.value)animations[phase as Phase]=event.target.value;else delete animations[phase as Phase];
        edit({animations});
      }}><option value="">系统动画</option>{enabled.map(clip=><option value={clip.id} key={clip.id}>{clip.label}</option>)}</select></label>)}</div>
      <label className="check"><input type="checkbox" checked={draft.audio} onChange={event=>edit({audio:event.target.checked})}/>播放动画自带声音</label>
      {enabled.length>0&&<div className="weighted"><h3>待机权重</h3>
        {draft.idle_animations.map(item=>{
          const label=enabled.find(clip=>clip.id===item.animation)?.label??item.animation;
          return <div className="row" key={item.animation}><label className="row"><span>{label}</span>
            <input aria-label={`${label}的待机权重`} type="number" min={0} max={100} value={item.weight}
              onChange={event=>{const weight=event.target.valueAsNumber;if(Number.isInteger(weight)&&weight>=0&&weight<=100)
                edit({idle_animations:draft.idle_animations.map(entry=>entry.animation===item.animation?{...entry,weight}:entry)});}}/></label>
            <button type="button" aria-label={`移除${label}的待机权重`} onClick={()=>edit({idle_animations:draft.idle_animations.filter(entry=>entry.animation!==item.animation)})}>移除</button>
          </div>;
        })}
        <details ref={idleMenu} className="idle-picker"><summary>添加待机动画</summary>
          <div className="stack"><label>搜索待机动画<input type="search" value={idleSearch} onChange={event=>{setIdleSearch(event.target.value);setIdleChoice('');}}/></label>
            <label>待机动画<select aria-label="待机动画" value={idleCandidate?.id??''} onChange={event=>setIdleChoice(event.target.value)}>
              <option value="">{idleOptions.length?'选择动画':'没有匹配的动画'}</option>
              {idleOptions.map(clip=><option key={clip.id} value={clip.id}>{clip.label}</option>)}
            </select></label>
            <button type="button" disabled={!idleCandidate||draft.idle_animations.length>=64} onClick={()=>{
              if(!idleCandidate)return;
              edit({idle_animations:[...draft.idle_animations,{animation:idleCandidate.id,weight:1}]});
              setIdleSearch('');setIdleChoice('');if(idleMenu.current)idleMenu.current.open=false;
            }}>加入待机权重</button>
          </div>
        </details>
      </div>}
    </section>
    {role.id!=='default'&&<section className="panel role-animation-panel"><button className="danger" onClick={()=>{if(window.confirm(`删除角色「${role.persona.identity.name}」？`))
      void api(`/roles/${role.id}`,'DELETE').then(()=>onSelect('default')).catch(error=>report(error.message));}}>删除当前角色</button></section>}
  </fieldset>;
}

export function Animations({role,clips,categories,report,refresh}:{role:Role;clips:Clip[];categories:Record<string,string>;report:Report;refresh:()=>void}){
  const [search,setSearch]=useState(''),[selected,setSelected]=useState(''),[label,setLabel]=useState(''),[enabled,setEnabled]=useState(true);
  const [filter,setFilter]=useState(''),[category,setCategory]=useState('ungrouped');
  const [categoryName,setCategoryName]=useState(''),[addingCategory,setAddingCategory]=useState(false);
  const [savingCategory,setSavingCategory]=useState(false);
  const [loading,setLoading]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  const chosen=clips.find(clip=>clip.id===selected);
  function select(clip:Clip){setSelected(clip.id);setLabel(clip.label);setEnabled(clip.enabled);setCategory(clip.category);}
  async function createCategory(){
    if(!categoryName.trim()||savingCategory)return;
    setSavingCategory(true);
    try{
      const {id}=await api<{id:string}>('/animations/categories','POST',{label:categoryName.trim()});
      if(chosen)setCategory(id);else setFilter(id);
      refresh();setAddingCategory(false);setCategoryName('');
    }catch(error){report((error as Error).message);}finally{setSavingCategory(false);}
  }
  async function importFiles(files:FileList|File[]){
    if(!files.length)return;
    setLoading(true);
    try{
      for(const file of Array.from(files)){
        const body=new FormData();body.set('role_id',role.id);body.set('file',file);body.set('category',filter||'ungrouped');
        await api('/animations/import','POST',body);
      }
      refresh();
    }catch(error){report((error as Error).message);}finally{setLoading(false);}
  }
  useEffect(()=>{
    if(!isTauri())return;
    let done=false,detach:(()=>void)|undefined;
    void getCurrentWindow().onDragDropEvent(async event=>{
      if(event.payload.type!=='drop'||done)return;
      try{
        for(const path of event.payload.paths)await api('/animations/import-local','POST',{path,role_id:role.id,category:filter||'ungrouped'});
        refresh();
      }catch(error){report((error as Error).message);}
    }).then(off=>{if(done)off();else detach=off;});
    return ()=>{done=true;detach?.();};
  },[role.id,refresh,report,filter]);
  async function reveal(clipId?:string){
    try{await invoke('open_animation_directory',{roleId:role.id,clipId,selectFile:!!clipId});}catch(error){report(String(error));}
  }
  const filtered=clips.filter(clip=>(!filter||clip.category===filter)&&clip.label.toLowerCase().includes(search.trim().toLowerCase()));
  const categoryOptions=Object.entries(categories).map(([id,name])=><option key={id} value={id}>{name}</option>);
  return <section className="panel">
    <div className="section-head"><h2>{role.persona.identity.name}的动画</h2><button className="secondary" onClick={()=>void reveal()} disabled={!isTauri()}><FolderOpen size={16}/>打开导入目录</button></div>
    <p className="muted">导入目录用于保存已导入的文件。添加新动画时，请拖入下方区域或选择文件。</p>
    <button className="drop-area" disabled={loading} onClick={()=>input.current?.click()} onDragOver={event=>event.preventDefault()}
      onDrop={event=>{event.preventDefault();void importFiles(event.dataTransfer.files);}}><Upload size={20}/>{loading?'正在导入':'拖入 WebM 或 MP4，或选择文件'}</button>
    <input type="file" hidden ref={input} accept=".webm,.mp4" multiple onChange={event=>{if(event.target.files)void importFiles(event.target.files);event.target.value='';}}/>
    <div className="asset-layout"><div><label>搜索动画<input value={search} onChange={event=>setSearch(event.target.value)}/></label>
      <div className="asset-category-bar"><label>按分类筛选<select value={filter} onChange={event=>setFilter(event.target.value)}>
        <option value="">全部分类</option>{categoryOptions}</select></label>
        <button type="button" className="secondary" onClick={()=>setAddingCategory(value=>!value)}><Plus size={15}/>新建分类</button></div>
      {addingCategory&&<form className="asset-category-bar" onSubmit={event=>{event.preventDefault();void createCategory();}}>
        <label>分类名称<input autoFocus required maxLength={50} value={categoryName} onChange={event=>setCategoryName(event.target.value)}/></label>
        <button type="submit" disabled={savingCategory||!categoryName.trim()}>添加</button></form>}
      <div className="asset-list">{filtered.map(clip=><button className="secondary" aria-pressed={clip.id===selected} onClick={()=>select(clip)} key={clip.id}>
        <span>{clip.label}</span>{!filter&&<small>{categories[clip.category]}</small>}</button>)}</div>
      {!filtered.length&&<p className="muted">没有匹配的动画。</p>}</div>
      {chosen&&<div className="asset-preview"><video key={chosen.id} controls playsInline loop autoPlay muted src={animationUrl(chosen)}/>
        <div className="form-grid"><label>动画名称<input value={label} onChange={event=>setLabel(event.target.value)}/></label>
          <label>动画分类<select value={category} onChange={event=>setCategory(event.target.value)}>{categoryOptions}</select></label></div>
        <label className="check"><input type="checkbox" checked={enabled} onChange={event=>setEnabled(event.target.checked)}/>启用</label>
        <div className="actions"><button onClick={()=>void api('/animations','PUT',{role_id:role.id,clip_id:chosen.id,label,category,enabled}).then(refresh).catch(error=>report(error.message))}>保存</button>
          <button className="secondary" disabled={!role.visible||!chosen.enabled} onClick={()=>void api('/animations/playback','POST',{role_id:role.id,clip_id:chosen.id}).catch(error=>report(error.message))}><Play size={15}/>在桌面播放</button>
          <button className="secondary" disabled={!isTauri()} onClick={()=>void reveal(chosen.id)}>定位文件</button>
          <button className="danger" onClick={()=>{if(window.confirm('删除当前角色的动画绑定？'))void api(`/animations/${chosen.id}?role_id=${role.id}`,'DELETE').then(()=>{setSelected('');refresh();}).catch(error=>report(error.message));}}>删除</button></div>
      </div>}
    </div>
  </section>;
}

export function Preferences({state,report}:{state:Snapshot;report:Report}){
  const [value,setValue]=useState(state.settings),[key,setKey]=useState('');
  const resetDialog=useRef<HTMLDialogElement>(null);
  const [resetting,setResetting]=useState(false),[resetError,setResetError]=useState('');
  const [configured,setConfigured]=useState(state.key_configured);
  const [balance,setBalance]=useState<DeepSeekBalance>();
  const [balanceError,setBalanceError]=useState('');
  const [balanceLoading,setBalanceLoading]=useState(false);
  const [balanceRevision,refreshBalance]=useState(0);
  useEffect(()=>{
    if(!configured)return;
    let active=true;
    setBalanceLoading(true);setBalanceError('');
    void api<DeepSeekBalance>('/deepseek/balance').then(result=>{if(active)setBalance(result);},
      error=>{if(active){setBalance(undefined);setBalanceError(error.message);}}).finally(()=>{if(active)setBalanceLoading(false);});
    return ()=>{active=false;};
  },[configured,balanceRevision]);
  const update=(next:Partial<Settings>)=>setValue(current=>({...current,...next}));
  const appearance=value.appearance;
  const updateAppearance=(patch:Partial<Appearance>)=>update({appearance:{...appearance,...patch}});
  const invalidSchedule=appearance.mode==='schedule'&&(!appearance.dark_from||!appearance.dark_until||appearance.dark_from===appearance.dark_until);
  const modes=[{mode:'light',label:'浅色',Icon:Sun},{mode:'dark',label:'深色',Icon:Moon},{mode:'schedule',label:'按时间切换',Icon:Clock3}] as const;
  async function restoreDefaults(){
    setResetError('');setResetting(true);
    try{
      const result=await api<Snapshot>('/settings/reset','POST');
      setValue(result.settings);setKey('');setConfigured(result.key_configured);
      resetDialog.current?.close();
      report('已恢复默认配置。',false);
    }catch(error){setResetError((error as Error).message);}
    finally{setResetting(false);}
  }
  return <div className="stack">
    <section className="panel"><div className="section-head"><div><h2>外观</h2><p className="muted">设置控制台、桌宠气泡和右键菜单的配色。</p></div>
      <button className="primary" disabled={invalidSchedule} onClick={()=>void api('/settings','PUT',{...state.settings,appearance})
        .then(()=>report('外观已应用。',false)).catch(error=>report(error.message))}>应用外观</button></div>
      <div className="theme-options" role="group" aria-label="外观模式">{modes.map(({mode,label,Icon})=><button key={mode} type="button" aria-pressed={appearance.mode===mode} onClick={()=>updateAppearance({mode})}>
        <span className={`theme-swatch ${mode}`} aria-hidden="true"><i/><b/><b/></span><span><Icon size={15}/>{label}</span>
      </button>)}</div>
      {appearance.mode==='schedule'&&<><div className="form-grid theme-times">
        <label>深色开始<input type="time" value={appearance.dark_from} onChange={event=>updateAppearance({dark_from:event.target.value})}/></label>
        <label>恢复浅色<input type="time" value={appearance.dark_until} onChange={event=>updateAppearance({dark_until:event.target.value})}/></label>
      </div><p className="muted">按本机时间切换，支持跨午夜。{invalidSchedule?'请填写两个不同的时间。':''}</p></>}
    </section>
    <section className="panel"><h2>对话模型</h2><div className="form-grid"><label>DeepSeek 模型<input value={value.model} onChange={event=>update({model:event.target.value})}/></label>
      <label>DeepSeek API Key<input type="password" autoComplete="off" value={key} placeholder={configured?'已配置':'输入密钥'} onChange={event=>setKey(event.target.value)}/></label></div>
      <div className="actions"><button className="secondary" disabled={!key.trim()} onClick={()=>void api<{configured:boolean}>('/api-key','PUT',{key}).then(result=>{
        setConfigured(result.configured);setKey('');setBalance(undefined);refreshBalance(value=>value+1);report('API Key 已保存到系统凭据。',false);
      }).catch(error=>report(error.message))}>保存 API Key</button></div>
      <div className="balance-summary"><div><h3>DeepSeek API 余额</h3>
        <div role="status" className="balance-values">
          {!configured?<span className="muted">保存 API Key 后可查询</span>:balanceLoading?<span className="muted">正在查询…</span>:
            balanceError?<span className="muted">{balanceError}</span>:balance&&<>
              {balance.balance_infos.map(row=><strong key={row.currency}>{balanceAmount(row)}</strong>)}
              {!balance.is_available&&<span className="muted">余额不足</span>}
              {balance.is_available&&!balance.balance_infos.length&&<span className="muted">暂无余额记录</span>}
            </>}
        </div>
      </div><button type="button" className="secondary" disabled={!configured||balanceLoading} onClick={()=>refreshBalance(value=>value+1)}><RefreshCw size={15}/>刷新余额</button></div>
    </section>
    <section className="panel">{state.local_voice_supported!==false?<><h2>语音识别设置</h2>
      <label>识别热词<CommaListInput value={value.asr_hotwords} onChange={asr_hotwords=>update({asr_hotwords})}/></label>
      <div className="form-grid"><label>静默结束一句（秒）<input type="number" step={.1} min={.3} max={3} value={value.silence_seconds}
        onChange={event=>update({silence_seconds:event.target.valueAsNumber})}/></label>
        <label>连续对话（秒）<input type="number" min={10} max={300} value={value.continuous_seconds} onChange={event=>update({continuous_seconds:event.target.valueAsNumber})}/></label>
        <label>麦克风收音阈值<input type="number" min={.003} max={.2} step={.002} value={value.threshold} onChange={event=>update({threshold:event.target.valueAsNumber})}/></label></div></>:<><h2>对话与气泡</h2><p className="muted">32 位版可使用文字对话，麦克风识别需要 Windows x64 版。</p></>}
      <label>无语音气泡时长（秒）<input type="number" min={0} value={value.bubble_seconds} onChange={event=>update({bubble_seconds:event.target.valueAsNumber})}/></label>
      <div className="actions">
        <button onClick={()=>void api('/settings','PUT',{...value,appearance:state.settings.appearance}).then(()=>report('设置已保存。',false)).catch(error=>report(error.message))}>保存设置</button>
        <button className="danger" type="button" onClick={()=>{setResetError('');resetDialog.current?.showModal();}}>恢复默认配置</button>
      </div>
    </section>
    <dialog ref={resetDialog} className="permission-dialog" aria-labelledby="reset-title" aria-describedby="reset-description"
      onCancel={event=>{if(resetting)event.preventDefault();}}>
      <div className="stack">
        <h2 id="reset-title">恢复默认配置？</h2>
        <p id="reset-description" className="muted">外观、对话模型和语音参数会恢复默认。ASR、TTS 离线包会移到备份目录，所有角色的音色会切回 Edge TTS 晓伊。</p>
        <p className="muted">保留角色、动画、聊天记录、记忆、API Key 和自训练音色。离线包可在「语音与模型」重新导入。</p>
        {resetError&&<p className="problem" role="alert">{resetError}</p>}
        <div className="actions">
          <button autoFocus type="button" disabled={resetting} onClick={()=>resetDialog.current?.close()}>取消</button>
          <button className="danger" type="button" disabled={resetting} onClick={()=>void restoreDefaults()}>{resetting?'正在恢复…':'确认恢复默认'}</button>
        </div>
      </div>
    </dialog>
  </div>;
}

export function About({report}:{report:Report}){
  const [appVersion,setAppVersion]=useState<string|null>(()=>isTauri()?null:packageVersion);
  useEffect(()=>{if(isTauri())void getVersion().then(setAppVersion).catch(()=>setAppVersion(packageVersion));},[]);
  return <section className="panel about-panel" aria-labelledby="about-title">
    <h2 id="about-title">关于小肥鱼</h2>
    <dl>
      <div><dt>当前版本</dt><dd>{appVersion??'正在读取…'}</dd></div>
      <div><dt>在线更新</dt><dd><UpdateCheck currentVersion={appVersion}/></dd></div>
      <div><dt>抖音主页</dt><dd><CreatorProfileLink report={report}/></dd></div>
    </dl>
  </section>;
}
