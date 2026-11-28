import {useCallback,useEffect,useRef,useState} from "react";
import {Bot,ChevronRight,CircleHelp,Fish,Film,House,Mic,MicOff,Monitor,Orbit,MessagesSquare,Plus,Radio,Settings2,Square,Volume2,X} from "lucide-react";
import {invoke,isTauri} from "@tauri-apps/api/core";
import {listen} from "@tauri-apps/api/event";
import {getCurrentWindow} from "@tauri-apps/api/window";
import {api} from "./api";
import {useAppearance,type Theme} from "./appearance";
import CreatorProfileLink from "./CreatorProfileLink";
import {useDesktopConnection} from "./desktopConnection";
import HomeOverview from "./HomeOverview";
import MemoryGraphPanel from "./MemoryGraphPanel";
import Microphone from "./Microphone";
import {MicrophoneDialog,useMicrophoneAccess} from "./microphoneAccess";
import {Animations,Preferences,Roles,useClips} from "./Panels";
import {phases,type Role,type Snapshot} from "./types";
import VoiceCenter from "./VoiceCenter";

const sections=[
  {id:"home",title:"首页",description:"查看桌面角色，预览动作和语音配置。",Icon:House},
  {id:"roles",title:"角色与桌面",description:"管理桌面伙伴、人设和动画状态。",Icon:Bot},
  {id:"animations",title:"动画资源",description:"导入角色的动画，预览并管理文件。",Icon:Film},
  {id:"chat",title:"对话",description:"与一个角色交谈，或给两个角色安排同一个话题。",Icon:MessagesSquare},
  {id:"memory",title:"记忆图谱",description:"查看小肥鱼在本机积累的记忆和最近召回的内容。",Icon:Orbit},
  {id:"voice",title:"语音与模型",description:"导入离线语音包、试听音色和训练新音色。",Icon:Volume2},
  {id:"settings",title:"设置与日志",description:"配置聊天模型、语音识别和常用词。",Icon:Settings2},
] as const;
type Section=typeof sections[number]["id"];
type Notice={text:string;error:boolean};
type AudioEvent={id:string;run_id:string};
type Turn={role:string;content:string};
function setNativeTheme(theme:Theme){
  if(isTauri())void getCurrentWindow().setTheme(theme).catch(()=>{});
}

function Conversation({role,state,revision,duet,report}:{role:Role;state:Snapshot;revision:number;duet:Turn[];report:(message:string,error?:boolean)=>void}) {
  const [input,setInput]=useState("");
  const [history,setHistory]=useState<{role:string;content:string}[]>([]);
  const [other,setOther]=useState("");
  const [topic,setTopic]=useState("");
  const [rounds,setRounds]=useState(2);
  const [gap,setGap]=useState(1);
  const thread=useRef<HTMLDivElement>(null);
  const peers=state.roles.filter(item=>item.id!==role.id);
  const peer=peers.find(item=>item.id===other)??peers[0];
  const busy=Boolean(state.run_id)||state.paused;
  useEffect(()=>{
    let active=true;
    void api<typeof history>(`/history/${encodeURIComponent(role.id)}`).then(rows=>{if(active)setHistory(rows);}).catch(error=>report(error.message));
    return ()=>{active=false;};
  },[role.id,revision,state.run_id,report]);
  useEffect(()=>{if(thread.current)thread.current.scrollTop=thread.current.scrollHeight;},[history]);
  return <div className="two-column">
    <section className="card"><h2>和 {role.persona.identity.name} 聊天</h2>
      <div className="conversation" ref={thread} aria-live="polite">
        {history.length===0&&<p className="muted">还没有消息。可以输入文字，也可以用唤醒词开始语音对话。</p>}
        {history.map((item,index)=><article key={index} data-speaker={item.role}>
          <strong>{item.role==='user'?"你":role.persona.identity.name}</strong><p>{item.content}</p></article>)}
      </div>
      <form className="message-form" onSubmit={event=>{event.preventDefault();if(!input.trim()||busy)return;
        void api('/chat','POST',{role_id:role.id,text:input.trim()}).then(()=>setInput("")).catch(error=>report(error.message));}}>
        <input aria-label="消息" placeholder="输入一句话" value={input} maxLength={800} onChange={event=>setInput(event.target.value)}/>
        <button className="primary" disabled={!input.trim()||busy}>发送</button>
      </form>
    </section>
    <section className="card stack"><h2>双角色对话</h2>
      {peer?<form className="stack" onSubmit={event=>{event.preventDefault();if(!topic.trim()||busy)return;
        void api('/duet','POST',{role_ids:[role.id,peer.id],topic:topic.trim(),rounds,gap}).catch(error=>report(error.message));}}>
        <label>第二位角色<select value={peer.id} onChange={event=>setOther(event.target.value)}>
          {peers.map(item=><option key={item.id} value={item.id}>{item.persona.identity.name}</option>)}
        </select></label>
        <label>对话主题<textarea value={topic} onChange={event=>setTopic(event.target.value)} maxLength={800} rows={3}/></label>
        <div className="form-grid"><label>轮数<input type="number" min={1} max={6} required value={rounds} onChange={event=>setRounds(Number(event.target.value))}/></label>
          <label>轮流说话的间隔（秒）<input type="number" min={0} max={10} step={.1} required value={gap} onChange={event=>setGap(Number(event.target.value))}/></label></div>
        <button className="primary" disabled={!topic.trim()||busy}>开始双角色对话</button>
      </form>:<p className="muted">创建第二个角色后即可开始。</p>}
      {duet.length>0&&<div className="conversation duet-log" aria-label="双角色对白" aria-live="polite">
        {duet.map((turn,index)=><article key={index}><strong>{turn.role}</strong><p>{turn.content}</p></article>)}
      </div>}
    </section>
  </div>;
}

export default function App() {
  const [section,setSection]=useState<Section>(()=>{
    const page=new URLSearchParams(location.search).get('page');
    return sections.find(item=>item.id===page)?.id??'home';
  });
  const [state,setState]=useState<Snapshot>();
  const theme=useAppearance(state?.settings.appearance,setNativeTheme);
  const [connected,setConnected]=useState(false);
  const [selected,setSelected]=useState("default");
  const [clipRevision,refreshClips]=useState(0);
  const [memoryRevision,refreshMemory]=useState(0);
  const [chatRevision,refreshChat]=useState(0);
  const [duet,setDuet]=useState<Turn[]>([]);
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
  const firstMic=useRef(false);
  useEffect(()=>{
    if(!microphone.ready||!connected||firstMic.current)return;
    firstMic.current=true;
    if(mic&&!microphone.decided)void microphone.request().then(setMic);
  },[microphone,connected,mic,setMic]);
  const {allowed,request}=microphone;
  useEffect(()=>{
    if(!isTauri())return;
    let disposed=false,off:(()=>void)|undefined;
    void listen<string>('pet-start-conversation',async ({payload})=>{
      try{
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
  },[allowed,request,recording,report,setMic]);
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
    if(type==='audio')play(payload);
    if(type==='asr')setState(value=>value&&({...value,asr_history:payload}));
    if(type==='asr.conversation')setState(value=>value&&({...value,active_role:payload.role_id}));
    if(type==='notice'){
      setState(value=>value&&({...value,notices:[payload,...value.notices].slice(0,20)}));
      report(payload.text);
    }
    if(type==='animations')refreshClips(value=>value+1);
    if(type==='memory.updated')refreshMemory(value=>value+1);
    if(type==='message')refreshChat(value=>value+1);
    if(type==='duet')setDuet(payload.turns);
  },value=>{setConnected(value);if(!value)stopSound();});
  useEffect(()=>stopSound,[stopSound]);
  useEffect(()=>{localStorage.setItem('xfy-microphone',mic?'on':'off');},[mic]);
  useEffect(()=>{
    if(!state||!isTauri())return;
    const roles=state.roles.filter(item=>item.visible).map(item=>({id:item.id,name:item.persona.identity.name,animation_scale:item.animation_scale}));
    void invoke('sync_role_windows',{roles,hidden:state.paused}).catch(error=>report(String(error)));
  },[state?.roles,state?.paused,report]);
  const role=state?.roles.find(item=>item.id===selected)??state?.roles[0];
  const awake=state?.roles.find(item=>item.id===state.active_role)?.persona.identity.name;
  const micOn=Boolean(connected&&mic&&microphone.allowed&&!state?.paused&&!recording);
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
  function navigate(next:Section){
    setSection(next);setNotice(null);
    history.replaceState(null,'',next==='home'?'/':`/?page=${next}`);
    window.scrollTo(0,0);
  }
  return <div className="mvp-shell">
    <aside className="sidebar">
      <button className="brand" type="button" onClick={()=>navigate('home')} aria-label="返回首页"><span><img src="/app-icon.png" width={34} height={34} alt=""/></span><span><strong>小肥鱼</strong><small>桌面伙伴</small></span></button>
      <nav aria-label="功能">{sections.map(({id,title,Icon})=><button key={id} aria-current={section===id?'page':undefined} onClick={()=>navigate(id)}>
        <Icon size={18} strokeWidth={1.8}/><span>{title}</span>{section===id&&<ChevronRight className="nav-arrow" size={15}/>}</button>)}</nav>
      {section!=='home'&&<div className="role-picker"><h2>桌面角色</h2>
        {state?.roles.map(item=><button key={item.id} aria-pressed={item.id===role?.id} onClick={()=>setSelected(item.id)}>
          <span className="role-avatar">{item.id==='default'?<img src="/app-icon.png" alt=""/>:<Fish size={16}/>}</span><span><strong>{item.persona.identity.name}</strong>
            <small>{item.visible?(phases[state.frames[item.id]?.phase]??"显示中"):"已隐藏"}</small></span>
        </button>)}
      </div>}
      <footer className="sidebar-foot">
        <div><Monitor size={16}/><span>Windows 桌面端</span></div>
        <CreatorProfileLink report={report}/>
      </footer>
    </aside>
    <div className="workspace">
      <header className="top-bar"><div className="top-location"><span>桌面伙伴</span><ChevronRight size={14}/><strong>{page.title}</strong></div><div className="toolbar">
        <span className="connection" data-ready={connected}><i/>{connected?"本机已连接":"正在连接"}</span>
        {state&&<Microphone enabled={micOn} installed={state.asr_installed} busy={Boolean(state.run_id)} settings={state.settings} awake={awake} report={report}/>}
        <button aria-pressed={mic&&microphone.allowed} disabled={!microphone.ready} onClick={()=>{
          if(mic&&microphone.allowed){void api('/asr/stop','POST').catch(()=>{});setMic(false);}
          else void microphone.request().then(setMic);
        }}>
          {mic&&microphone.allowed?<Mic size={16}/>:<MicOff size={16}/>}麦克风{mic&&microphone.allowed?"开启":"关闭"}
        </button>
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
        {!state||!role?<section className="card empty"><Radio size={20}/>正在连接本机服务…</section>:<>
          {section==='home'&&<HomeOverview key={role.id} role={role} clips={clips} state={state} micOn={micOn} onSelect={setSelected} onNavigate={navigate}/>}
          {section==='roles'&&<Roles key={role.id} role={role} clips={clips} report={report} onSelect={setSelected}/>}
          {section==='animations'&&<Animations key={role.id} role={role} clips={clips} categories={categories} report={report} refresh={()=>refreshClips(value=>value+1)}/>}
          {section==='chat'&&<Conversation key={role.id} role={role} state={state} revision={chatRevision} duet={duet} report={report}/>}
          {section==='memory'&&<><label className="switch memory-toggle"><input type="checkbox" checked={state.auto_memory} onChange={event=>
            void api('/memory/automatic','PUT',{enabled:event.target.checked}).catch(error=>report(error.message))}/>自动提取长期记忆</label><MemoryGraphPanel revision={memoryRevision} theme={theme}/></>}
          {section==='voice'&&<VoiceCenter key={role.id} role={role} requestMicrophone={microphone.request} onRecording={setRecording} report={report} onApply={async id=>{
            await api('/roles','PUT',{...role,voice:{...role.voice,provider:'gpt_sovits',custom_id:id}});
            report('已将训练音色应用到当前角色。',false);
          }}/>}
          {section==='settings'&&<><Preferences state={state} report={report} openVoice={()=>navigate('voice')}/><div className="two-column logs">
            {[{title:"最近识别（最多 10 条）",notes:state.asr_history},{title:"运行日志",notes:state.notices}].map(group=><section key={group.title} className="card"><h2>{group.title}</h2>
              {group.notes.length?<ol>{group.notes.map((entry,index)=><li key={`${entry.time}-${index}`}><time>{new Date(entry.time).toLocaleTimeString()}</time>{entry.text}</li>)}</ol>:<p className="muted">暂无记录</p>}
            </section>)}
          </div></>}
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
    <MicrophoneDialog open={microphone.asking} answer={microphone.answer}/>
  </div>;
}
