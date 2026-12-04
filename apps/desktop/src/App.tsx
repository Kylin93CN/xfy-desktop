import {useCallback,useEffect,useLayoutEffect,useRef,useState} from "react";
import {Bot,Camera,ChevronRight,CircleHelp,Fish,Film,House,Mic,MicOff,Monitor,Orbit,MessagesSquare,PackagePlus,Plus,Radio,Settings2,Square,Volume2,X} from "lucide-react";
import {invoke,isTauri} from "@tauri-apps/api/core";
import {listen} from "@tauri-apps/api/event";
import {getCurrentWindow} from "@tauri-apps/api/window";
import {api} from "./api";
import {useAppearance,type Theme} from "./appearance";
import BackupActions from "./BackupActions";
import {useDesktopConnection} from "./desktopConnection";
import DuetConversation from "./DuetConversation";
import HomeOverview from "./HomeOverview";
import InstallCenter from "./InstallCenter";
import MemoryGraphPanel from "./MemoryGraphPanel";
import Microphone from "./Microphone";
import {MicrophoneDialog,useMicrophoneAccess} from "./microphoneAccess";
import {About,Animations,Preferences,Roles,useClips} from "./Panels";
import {DiagnosticsUpload} from "./SupportControls";
import {RoleAvatar,RoleAvatarEditor} from "./RoleAvatar";
import {phases,type Role,type Snapshot} from "./types";
import VoiceCenter from "./VoiceCenter";

const sections=[
  {id:"home",title:"首页",description:"查看桌面角色，预览动作和语音配置。",Icon:House},
  {id:"roles",title:"角色与桌面",description:"管理桌面伙伴、人设和动画状态。",Icon:Bot},
  {id:"animations",title:"动画资源",description:"导入角色的动画，预览并管理文件。",Icon:Film},
  {id:"chat",title:"对话",description:"和角色聊天，或给两个角色一个话题，让他们互相交流。",Icon:MessagesSquare},
  {id:"memory",title:"记忆图谱",description:"查看小肥鱼在本机积累的记忆和最近召回的内容。",Icon:Orbit},
  {id:"voice",title:"语音与模型",description:"试听角色音色、训练和应用新音色。",Icon:Volume2},
  {id:"install",title:"一键安装",description:"检测本机环境，安装或管理所需组件。",Icon:PackagePlus},
  {id:"settings",title:"设置与日志",description:"配置聊天模型、语音识别和常用词。",Icon:Settings2},
] as const;
type Section=typeof sections[number]["id"];
type ComponentTarget='funasr'|'voice-packs'|'sovits'|'training';
type Notice={text:string;error:boolean};
type AudioEvent={id:string;run_id:string};
type ChatMessage={id:string;role:'user'|'assistant';content:string};
const chatPageSize=24;
function setNativeTheme(theme:Theme){
  if(isTauri())void getCurrentWindow().setTheme(theme).catch(()=>{});
}

function Conversation({role,state,revision,report}:{
  role:Role;state:Snapshot;revision:number;report:(message:string,error?:boolean)=>void;
}) {
  const [input,setInput]=useState("");
  const [history,setHistory]=useState<{messages:ChatMessage[];hasOlder:boolean}>({messages:[],hasOlder:false});
  const [loadingOlder,setLoadingOlder]=useState(false);
  const thread=useRef<HTMLDivElement>(null);
  const previousLatest=useRef<string|undefined>(undefined);
  const name=role.persona.identity.name;
  const rolePath=encodeURIComponent(role.id);
  const historyPath=`/history/${rolePath}/page?limit=${chatPageSize+1}`;
  const oldestId=history.messages[0]?.id;
  const latestId=history.messages.at(-1)?.id;
  const busy=Boolean(state.run_id)||state.paused;
  useEffect(()=>{
    let active=true;
    void api<ChatMessage[]>(historyPath).then(rows=>{
      if(active)setHistory({messages:rows.slice(-chatPageSize),hasOlder:rows.length>chatPageSize});
    }).catch(error=>{if(active)report(error.message);});
    return ()=>{active=false;};
  },[historyPath,revision,state.run_id,report]);
  useLayoutEffect(()=>{
    if(thread.current)thread.current.scrollTop=latestId!==previousLatest.current?thread.current.scrollHeight:0;
    previousLatest.current=latestId;
  },[oldestId,latestId]);

  async function loadOlder(){
    const first=history.messages[0];
    if(!first)return;
    setLoadingOlder(true);
    try{
      const rows=await api<ChatMessage[]>(`${historyPath}&before=${encodeURIComponent(first.id)}`);
      setHistory(current=>current.messages[0]?.id===first.id?{
        messages:[...rows.slice(-chatPageSize),...current.messages],hasOlder:rows.length>chatPageSize,
      }:current);
    }catch(error){report((error as Error).message);}
    finally{setLoadingOlder(false);}
  }

  return <>
    {history.hasOlder&&<button className="older-messages" type="button" disabled={loadingOlder} onClick={()=>void loadOlder()}>
      {loadingOlder?'正在加载…':'查看更早的消息'}
    </button>}
      <div className="conversation" ref={thread} aria-live="polite">
        {history.messages.length===0&&<p className="muted">还没有消息。可以输入文字，也可以用唤醒词开始语音对话。</p>}
        {history.messages.map(item=><article key={item.id} data-speaker={item.role}>
          <strong>{item.role==='user'?"你":name}</strong><p>{item.content}</p></article>)}
      </div>
      <form className="message-form" onSubmit={event=>{event.preventDefault();if(!input.trim()||busy)return;
        void api('/chat','POST',{role_id:role.id,text:input.trim()}).then(()=>setInput("")).catch(error=>report(error.message));}}>
        <input aria-label="消息" placeholder="输入一句话" value={input} maxLength={800} onChange={event=>setInput(event.target.value)}/>
        <button className="primary" disabled={!input.trim()||busy}>发送</button>
      </form>
  </>;
}

export default function App() {
  const [section,setSection]=useState<Section>(()=>{
    const page=new URLSearchParams(location.search).get('page');
    return sections.find(item=>item.id===page)?.id??'home';
  });
  const [state,setState]=useState<Snapshot>();
  const [chatMode,setChatMode]=useState<'single'|'duet'>('single');
  const [avatarEditing,setAvatarEditing]=useState('');
  const avatarDialog=useRef<HTMLDialogElement>(null);
  const [destination,setDestination]=useState<{component:ComponentTarget}>();
  const theme=useAppearance(state?.settings.appearance,setNativeTheme);
  const [connected,setConnected]=useState(false);
  const [selected,setSelected]=useState("default");
  const [scalePreview,setScalePreview]=useState<{roleId:string;scale:number}>();
  const windowSync=useRef<Promise<void>>(Promise.resolve());
  const previewScale=useCallback((roleId:string,scale?:number)=>{
    if(scale!==undefined){setScalePreview({roleId,scale});return;}
    setScalePreview(current=>current?.roleId===roleId?undefined:current);
  },[]);
  const [clipRevision,refreshClips]=useState(0);
  const [memoryRevision,refreshMemory]=useState(0);
  const [chatRevision,refreshChat]=useState(0);
  const [mic,setMicState]=useState(()=>localStorage.getItem('xfy-microphone')!=='off');
  const setMic=useCallback((enabled:boolean)=>{
    setMicState(enabled);
    localStorage.setItem('xfy-microphone',enabled?'on':'off');
  },[]);
  const [recording,setRecording]=useState(false);
  const [notice,setNotice]=useState<Notice|null>(null);
  const addDialog=useRef<HTMLDialogElement>(null);
  const openAddFromHome=useRef(new URLSearchParams(location.search).get('action')==='add-role');
  const [newName,setNewName]=useState("");
  const [newRoleError,setNewRoleError]=useState("");
  const [adding,setAdding]=useState(false);
  const audio=useRef<HTMLAudioElement|null>(null);
  const report=useCallback((text:string,error=true)=>setNotice({text,error}),[]);
  const microphone=useMicrophoneAccess(report);
  const localVoice=state?.local_voice_supported!==false;
  const firstMic=useRef(false);
  useEffect(()=>{
    if(!state||!localVoice||!microphone.ready||!connected||firstMic.current)return;
    firstMic.current=true;
    if(mic&&!microphone.decided)void microphone.request().then(setMic);
  },[microphone,connected,mic,setMic,state,localVoice]);
  const {allowed,request}=microphone;
  useEffect(()=>{
    if(!isTauri())return;
    let disposed=false,off:(()=>void)|undefined;
    void listen<string>('pet-start-conversation',async ({payload})=>{
      try{
        if(!localVoice)throw new Error('长对话需要 Windows x64 版。');
        if(recording)throw new Error('请先结束音色录音。');
        if(!allowed){
          const console=getCurrentWindow();
          await console.unminimize();
          await console.setFocus();
        }
        if(!await request())return;
        setMic(true);
        await api('/asr/prepare','POST');
        await api(`/asr/conversation/${encodeURIComponent(payload)}`,'PUT',{enabled:true});
      }catch(error){report(String(error));}
    }).then(unlisten=>{if(disposed)unlisten();else off=unlisten;});
    return ()=>{disposed=true;off?.();};
  },[allowed,request,recording,report,setMic,localVoice]);
  const stopSound=useCallback(()=>{if(audio.current){audio.current.pause();audio.current=null;}},[]);
  const play=useCallback((event:AudioEvent)=>{
    stopSound();
    const player=new Audio(`/v1/audio/${encodeURIComponent(event.id)}`);
    audio.current=player;
    const finish=(failed:boolean)=>{
      if(audio.current!==player)return;
      audio.current=null;
      void api('/audio/ack','POST',{id:event.id,run_id:event.run_id,failed}).catch(error=>report(error.message));
    };
    player.onended=()=>finish(false);
    player.onerror=()=>finish(true);
    void player.play().catch(()=>finish(true));
  },[stopSound,report]);
  useDesktopConnection(({type,payload})=>{
    if(type==='state'){setState(payload);return;}
    if(type==='frame')setState(value=>value&&({...value,frames:{...value.frames,[payload.role_id]:payload}}));
    if(type==='run'){stopSound();setState(value=>value&&({...value,run_id:payload.id,frames:payload.id?value.frames:{}}));}
    if(type==='duet')setState(value=>value&&({...value,duet:payload}));
    if(type==='audio')play(payload);
    if(type==='asr')setState(value=>value&&({...value,asr_history:payload}));
    if(type==='asr.conversation')setState(value=>value&&({...value,active_role:payload.role_id}));
    if(type==='notice'){
      setState(value=>value&&({...value,notices:[payload,...value.notices].slice(0,20)}));
      report(payload.text);
    }
    if(type==='animations')refreshClips(value=>value+1);
    if(type==='memory.updated')refreshMemory(value=>value+1);
    if(type==='message'||type==='history.updated')refreshChat(value=>value+1);
  },value=>{setConnected(value);if(!value)stopSound();});
  useEffect(()=>stopSound,[stopSound]);
  useEffect(()=>{localStorage.setItem('xfy-microphone',mic?'on':'off');},[mic]);
  const role=state?.roles.find(item=>item.id===selected)??state?.roles[0];
  const avatarRole=state?.roles.find(item=>item.id===avatarEditing);
  const activeScalePreview=section==='roles'&&scalePreview?.roleId===role?.id?scalePreview:undefined;
  useEffect(()=>{
    if(!state||!isTauri())return;
    const roles=state.roles.filter(item=>item.visible).map(item=>({
      id:item.id,name:item.persona.identity.name,
      animation_scale:activeScalePreview?.roleId===item.id?activeScalePreview.scale:item.animation_scale,
    }));
    let current=true;
    windowSync.current=windowSync.current.then(async ()=>{
      if(!current)return;
      try{await invoke('sync_role_windows',{roles,hidden:state.paused});}
      catch(error){if(current)report(String(error));}
    });
    return ()=>{current=false;};
  },[state?.roles,state?.paused,activeScalePreview,report]);
  const awake=state?.roles.find(item=>item.id===state.active_role)?.persona.identity.name;
  const micOn=Boolean(localVoice&&connected&&mic&&microphone.allowed&&!state?.paused&&!recording);
  const {clips,categories}=useClips(role?.id??"",clipRevision,report);
  const page=sections.find(item=>item.id===section)!;
  useEffect(()=>{
    if(!state||section!=='roles'||!openAddFromHome.current)return;
    openAddFromHome.current=false;
    if(state.roles.length<8)addDialog.current?.showModal();
    else report('桌面最多同时配置 8 个角色。');
  },[state,section,report]);
  async function addRole(){
    if(adding||!newName.trim())return;
    setAdding(true);setNewRoleError('');
    try{
      const added=await api<Role>('/roles','POST',{name:newName.trim()});
      setSelected(added.id);addDialog.current?.close();
    }catch(error){setNewRoleError((error as Error).message);}
    finally{setAdding(false);}
  }
  function navigate(next:Section,target?:ComponentTarget){
    setSection(next);setNotice(null);setDestination(target?{component:target}:undefined);
    history.replaceState(null,'',next==='home'?'/':`/?page=${next}`);
    window.scrollTo(0,0);
  }
  function openFunAsr(){navigate('install','funasr');}
  return <div className="mvp-shell">
    <aside className="sidebar">
      <button className="brand" type="button" onClick={()=>navigate('home')} aria-label="返回首页"><span><img src="/app-icon.png" width={34} height={34} alt=""/></span><span><strong>小肥鱼</strong><small>桌面伙伴</small></span></button>
      <nav aria-label="功能">{sections.map(({id,title,Icon})=><button key={id} aria-current={section===id?'page':undefined} onClick={()=>navigate(id)}>
        <Icon size={18} strokeWidth={1.8}/><span>{title}</span>{section===id&&<ChevronRight className="nav-arrow" size={15}/>}</button>)}</nav>
      {section!=='home'&&section!=='install'&&<div className="role-picker"><h2>桌面角色</h2>
        {state?.roles.map(item=><div className="role-picker-row" key={item.id} data-selected={item.id===role?.id}>
          <button className="role-picker-avatar" type="button" aria-label={`修改${item.persona.identity.name}的头像`} title={`修改${item.persona.identity.name}的头像`} onClick={()=>{
            setAvatarEditing(item.id);avatarDialog.current?.showModal();
          }}><span className="role-avatar"><RoleAvatar id={item.id} src={state.avatars?.[item.id]} fallback={<Fish size={16}/>}/></span><Camera size={13} aria-hidden="true"/></button>
          <button className="role-picker-select" type="button" aria-label={`选择${item.persona.identity.name}`} aria-pressed={item.id===role?.id} onClick={()=>setSelected(item.id)}>
            <span><strong>{item.persona.identity.name}</strong><small>{item.visible?(phases[state.frames[item.id]?.phase]??"显示中"):"已隐藏"}</small></span>
            <ChevronRight size={14} aria-hidden="true"/>
          </button>
        </div>)}
      </div>}
      <footer className="sidebar-foot">
        <Monitor size={16}/><span>Windows 桌面端</span>
      </footer>
    </aside>
    <div className="workspace">
      <header className="top-bar"><div className="top-location"><span>桌面伙伴</span><ChevronRight size={14}/><strong>{page.title}</strong></div><div className="toolbar">
        <span className="connection" data-ready={connected}><i/>{connected?"本机已连接":"正在连接"}</span>
        {state&&localVoice&&<Microphone enabled={micOn} installed={state.asr_installed} busy={Boolean(state.run_id)} settings={state.settings}
          proactive={state.roles.some(item=>item.visible&&item.proactive_enabled)} awake={awake} report={report} onInstall={openFunAsr}/>}
        {localVoice&&<button aria-pressed={mic&&microphone.allowed} disabled={!state||!microphone.ready} onClick={()=>{
          if(mic&&microphone.allowed){void api('/asr/stop','POST').catch(()=>{});setMic(false);}
          else void microphone.request().then(setMic);
        }}>
          {mic&&microphone.allowed?<Mic size={16}/>:<MicOff size={16}/>}麦克风{mic&&microphone.allowed?"开启":"关闭"}
        </button>}
        {state?.run_id&&<button onClick={()=>void api('/stop','POST').catch(error=>report(error.message))}><Square size={15}/>停止对话</button>}
      </div></header>
      <main className="mvp-main">
        <div className="page-heading"><div>
          <div className="page-title"><h1>{section==='home'?'桌面总览':page.title}</h1>
            {section==='memory'&&<button className="memory-guide-button" type="button" popoverTarget="memory-guide"
              aria-label="记忆图谱使用说明" title="记忆图谱使用说明"><CircleHelp size={18} aria-hidden="true"/></button>}
          </div>
          <p>{page.description}</p>
          {section==='memory'&&<section className="memory-guide" id="memory-guide" popover="auto" aria-labelledby="memory-guide-title">
            <h2 id="memory-guide-title">哪些对话会被记住？</h2>
            <ul>
              <li>先开启「自动提取长期记忆」，再和主角色小肥鱼对话。打字和语音都可以。</li>
              <li>可说「记住，我用浅色主题」，也可直接表达偏好，例如「我喜欢简短的回答」。</li>
              <li>小肥鱼成功回复后，符合规则的内容会出现在图谱中。点选节点可以查看原话、编辑或删除。</li>
            </ul>
          </section>}
        </div>
          {(section==='roles'||section==='home')&&state&&<button className="primary" disabled={state.roles.length>=8} onClick={()=>{
            setNewName('');setNewRoleError('');addDialog.current?.showModal();
          }}><Plus size={16}/>新增角色</button>}</div>
        {notice&&<aside className="notice" role={notice.error?'alert':'status'} data-error={notice.error}><span>{notice.text}</span>
          <button aria-label="关闭提示" onClick={()=>setNotice(null)}><X size={16}/></button></aside>}
        {section==='install'?<InstallCenter state={state} connected={connected} focus={destination} roleId={role?.id} onPackImported={setSelected} report={report}
          onVoice={target=>navigate('voice',target)} onSettings={()=>navigate('settings')} onAnimations={()=>navigate('animations')}/>
        :!state||!role?<section className="card empty"><Radio size={20}/>正在连接本机服务…</section>:<>
          {section==='home'&&<HomeOverview key={role.id} role={role} clips={clips} state={state} micOn={micOn} onSelect={setSelected} onNavigate={navigate}/>}
          {section==='roles'&&<Roles key={role.id} role={role} avatar={state.avatars?.[role.id]} localVoice={localVoice} clips={clips} report={report}
            onSelect={setSelected} onScalePreview={previewScale}/>}
          {section==='animations'&&<Animations key={role.id} role={role} clips={clips} categories={categories} report={report} refresh={()=>refreshClips(value=>value+1)}/>}
          {section==='chat'&&<section className="card stack">
            <div className="chat-modes" role="group" aria-label="对话模式">
              <button type="button" aria-pressed={chatMode==='single'} onClick={()=>setChatMode('single')}>单角色聊天</button>
              <button type="button" aria-pressed={chatMode==='duet'} onClick={()=>setChatMode('duet')}>双角色对话</button>
            </div>
            {chatMode==='duet'?<DuetConversation state={state} defaultRole={role.id} report={report}/>:<>
            <div className="section-head">
              <label className="chat-role">聊天角色<select value={role.id} onChange={event=>setSelected(event.target.value)}>
                {state.roles.map(item=><option key={item.id} value={item.id}>{item.persona.identity.name}</option>)}
              </select></label>
              <BackupActions key={role.id} path={`/backups/chat/${encodeURIComponent(role.id)}`} label="聊天记录"
                target={role.persona.identity.name} report={report}/>
            </div>
            <Conversation key={role.id} role={role} state={state} revision={chatRevision} report={report}/>
            </>}
          </section>}
          {section==='memory'&&<><div className="section-head memory-controls">
            <label className="switch"><input type="checkbox" checked={state.auto_memory} onChange={event=>
              void api('/memory/automatic','PUT',{enabled:event.target.checked}).catch(error=>report(error.message))}/>自动提取长期记忆</label>
            <BackupActions path="/backups/memory" label="记忆图谱" report={report}/>
          </div><MemoryGraphPanel revision={memoryRevision} theme={theme}/></>}
          {section==='voice'&&<VoiceCenter key={role.id} role={role} localVoice={localVoice}
            target={destination?.component==='sovits'||destination?.component==='training'?destination.component:undefined}
            onInstall={()=>navigate('install','voice-packs')} requestMicrophone={microphone.request} onRecording={setRecording} report={report} onApply={async id=>{
            await api('/roles','PUT',{...role,voice:{...role.voice,provider:'gpt_sovits',custom_id:id}});
            report('已将 GPT-SoVITS 音色应用到当前角色。',false);
          }}/>}
          {section==='settings'&&<div className="stack">
            <Preferences state={state} report={report}/>
            <div className="two-column logs">
              {[{title:"最近识别（最多 10 条）",notes:state.asr_history},{title:"运行日志",notes:state.notices}].map(group=><section key={group.title} className="card"><div className="section-head"><h2>{group.title}</h2>{group.title==='运行日志'&&<DiagnosticsUpload/>}</div>
                {group.notes.length?<ol>{group.notes.map((entry,index)=><li key={`${entry.time}-${index}`}><time>{new Date(entry.time).toLocaleTimeString()}</time>{entry.text}</li>)}</ol>:<p className="muted">暂无记录</p>}
              </section>)}
            </div>
            <About report={report}/>
          </div>}
        </>}
      </main>
    </div>
    <dialog ref={addDialog} className="permission-dialog" aria-labelledby="new-role-title">
      <form className="stack" onSubmit={event=>{event.preventDefault();void addRole();}}>
        <h2 id="new-role-title">新增角色</h2>
        <label>角色名字<input autoFocus required maxLength={80} value={newName} onChange={event=>setNewName(event.target.value)}/></label>
        {newRoleError&&<div className="problem" role="alert">{newRoleError}</div>}
        <div className="actions"><button type="button" onClick={()=>addDialog.current?.close()}>取消</button>
          <button className="primary" disabled={adding||!newName.trim()}>{adding?'正在新增':'添加角色'}</button></div>
      </form>
    </dialog>
    <dialog ref={avatarDialog} className="permission-dialog" aria-labelledby="sidebar-avatar-title" onClose={()=>setAvatarEditing('')}>
      {avatarRole&&<div className="stack">
        <h2 id="sidebar-avatar-title">修改{avatarRole.persona.identity.name}的头像</h2>
        <RoleAvatarEditor key={avatarRole.id} id={avatarRole.id} src={state?.avatars?.[avatarRole.id]} report={report} onSaved={()=>avatarDialog.current?.close()}/>
        <div className="actions"><button type="button" onClick={()=>avatarDialog.current?.close()}>关闭</button></div>
      </div>}
    </dialog>
    <MicrophoneDialog open={microphone.asking} answer={microphone.answer}/>
  </div>;
}
