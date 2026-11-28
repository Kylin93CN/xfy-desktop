import {useEffect,useState,type ReactNode} from 'react';
import {
  Activity, ArrowDownToLine, ArrowRight, ArrowUpRight, AudioLines, Bot, ChevronRight, CircleDot, Film,
  House, MessageCircle, Mic, Monitor, Orbit, Plus, ScanLine, Settings2, Volume2, Waves,
} from 'lucide-react';
import {api} from './api';
import {animationUrl,edgeVoices,phases,type Clip,type Phase,type Snapshot,type VoiceStatus} from './types';
import {useDesktopConnection} from './desktopConnection';
import './home-light.css';

const nav=[
  {label:'首页',Icon:House,page:''},
  {label:'角色与桌面',Icon:Bot,page:'roles'},
  {label:'动画资源',Icon:Film,page:'animations'},
  {label:'对话',Icon:MessageCircle,page:'chat'},
  {label:'记忆图谱',Icon:Orbit,page:'memory'},
  {label:'语音与模型',Icon:AudioLines,page:'voice'},
  {label:'设置与日志',Icon:Settings2,page:'settings'},
];
const previewPhases=[{name:'idle',Icon:CircleDot},{name:'listening',Icon:Mic},{name:'thinking',Icon:Activity},{name:'speaking',Icon:AudioLines}] as const;
const voiceNames:Record<string,string>={edge:'Edge TTS',breeze:'Breeze TTS 2',gpt_sovits:'GPT-SoVITS',windows:'Windows 语音',auto:'自动选择',remote_gpt_sovits:'远端 GPT-SoVITS'};
const serviceNames={breeze:'Breeze TTS 2',sovits:'GPT-SoVITS V2'};
const serviceStates={stopped:'已关闭',starting:'启动中',running:'运行中',stopping:'关闭中'};

function LinkButton({page,children,primary=false,add=false}:{page:string;children:ReactNode;primary?:boolean;add?:boolean}){
  return <a className={`home-button${primary?' home-button-primary':''}`} href={`/?page=${page}${add?'&action=add-role':''}`}>{children}</a>;
}

function VoiceRow({icon,name,detail,status,active}:{icon:ReactNode;name:string;detail:string;status:string;active:boolean}){
  return <div className="home-voice-row">
    <span className="home-voice-icon">{icon}</span>
    <span><strong>{name}</strong><small>{detail}</small></span>
    <span className="home-row-status" data-active={active}><i/>{status}</span>
  </div>;
}

export default function HomePreview(){
  const [state,setState]=useState<Snapshot>();
  const [services,setServices]=useState<VoiceStatus>();
  const [connected,setConnected]=useState(false);
  const [selected,setSelected]=useState('default');
  const [phase,setPhase]=useState<Phase>('idle');
  const [clips,setClips]=useState<{role:string;items:Clip[]}>();
  const [revision,setRevision]=useState(0);

  useDesktopConnection(({type,payload})=>{
    if(type==='state')setState(payload);
    if(type==='animations')setRevision(value=>value+1);
  },setConnected);

  const role=state?.roles.find(item=>item.id===selected)??state?.roles[0];
  const roleId=role?.id;
  useEffect(()=>{
    if(!connected||!roleId)return;
    let current=true;
    void api<{manifest:{clips:Clip[]}}>(`/animations?role_id=${encodeURIComponent(roleId)}`).then(({manifest})=>{
      if(current)setClips({role:roleId,items:manifest.clips});
    }).catch(()=>{});
    return ()=>{current=false;};
  },[connected,roleId,revision]);
  useEffect(()=>{
    if(!connected)return;
    let current=true;
    const update=()=>void api<VoiceStatus>('/tts/status').then(value=>{if(current)setServices(value);}).catch(()=>{});
    update();
    const timer=window.setInterval(update,3000);
    return ()=>{current=false;window.clearInterval(timer);};
  },[connected]);

  const options=(clips?.role===roleId?clips?.items:undefined)??[];
  const clip=options.find(item=>item.enabled&&item.id===role?.animations[phase]);
  const micOn=localStorage.getItem('xfy-microphone')!=='off'&&localStorage.getItem('xfy-microphone-consent')==='granted'&&!state?.paused;
  const edgeName=edgeVoices[role?.voice.edge_name as keyof typeof edgeVoices]?.split(' · ')[0];
  const details=role?.voice.provider==='edge'?`Edge TTS · ${edgeName??'晓伊'}`:voiceNames[role?.voice.provider??'edge'];
  const asrName=state?.settings.asr_backend==='whisper'?'faster-whisper':'FunASR';

  return <div className="home-light">
    <aside className="home-sidebar">
      <a href="/?preview=home" className="home-brand">
        <span className="home-brand-icon"><img src="/app-icon.png" alt=""/></span>
        <span><strong>小肥鱼</strong><small>桌面伙伴</small></span>
      </a>
      <nav aria-label="主要功能" className="home-nav">
        {nav.map(({page,Icon,label})=><a key={label} href={page?`/?page=${page}`:'/?preview=home'} aria-current={page?undefined:'page'}>
          <Icon size={18} strokeWidth={1.8}/><span>{label}</span>{!page&&<ChevronRight size={15} className="home-nav-arrow"/>}
        </a>)}
      </nav>
      <div className="home-sidebar-foot"><Monitor size={16}/><span>Windows 桌面端</span></div>
    </aside>

    <main className="home-content">
      <header className="home-titlebar">
        <div><h1>桌面总览</h1><p>查看桌面角色，预览动作和语音配置。</p></div>
        <div className="home-title-actions">
          <span className="home-link-state" data-active={connected}><i/>{connected?'本机已连接':'等待本机连接'}</span>
          <LinkButton page="roles" primary add><Plus size={17}/>新增角色</LinkButton>
        </div>
      </header>

      <div className="home-grid">
        <section className="home-panel home-preview-panel" aria-labelledby="desktop-stage-title">
          <header className="home-panel-title">
            <div className="home-heading"><span className="home-heading-icon"><Monitor size={19}/></span><h2 id="desktop-stage-title">角色预览</h2></div>
            <a href="/?page=animations" className="home-text-link">动画资源<ArrowRight size={15}/></a>
          </header>
          <div className="home-stage">
            <div className="home-stage-info">
              <span className="home-stage-kicker"><i/>{phases[phase]}</span>
              <h3>{role?.persona.identity.name??'小肥鱼'}</h3>
              <p>{clip?.label??'角色状态预览'}</p>
              {role?.wake_words.length ? <dl><dt>唤醒词</dt><dd>{role.wake_words.join(' / ')}</dd></dl>:null}
            </div>
            <div className="home-stage-art" aria-hidden="true">
              <div className="home-stage-orbit"/><div className="home-stage-platform"/>
              {clip?<video key={clip.id} src={animationUrl(clip)} autoPlay loop muted playsInline/>:<img src="/app-icon.png" alt=""/>}
            </div>
          </div>
          <div className="home-state-nav" role="group" aria-label="预览角色状态">
            {previewPhases.map(({name,Icon})=><button key={name} type="button" aria-pressed={phase===name} onClick={()=>setPhase(name)}>
              <Icon size={16}/>{phases[name]}
            </button>)}
          </div>
        </section>

        <section className="home-panel home-voice-panel" aria-labelledby="voice-state-title">
          <header className="home-panel-title"><div className="home-heading"><span className="home-heading-icon home-lavender"><AudioLines size={19}/></span><h2 id="voice-state-title">语音与对话</h2></div></header>
          <div className="home-voice-list">
            <VoiceRow icon={<Mic size={17}/>} name="麦克风" detail={micOn?'已允许采集音频':'关闭时可使用文字对话'} status={micOn?'已开启':'已关闭'} active={micOn}/>
            <VoiceRow icon={<ScanLine size={17}/>} name="语音识别" detail={`${asrName} · 本机`} status={state?.settings.asr_root||state?.settings.whisper_path?'已配置':'待配置'} active={Boolean(state?.settings.asr_root||state?.settings.whisper_path)}/>
            <VoiceRow icon={<Volume2 size={17}/>} name="语音合成" detail={details??'Edge TTS · 晓伊'} status={role?.voice.enabled?'已启用':'已关闭'} active={Boolean(role?.voice.enabled)}/>
            <VoiceRow icon={<MessageCircle size={17}/>} name="对话模型" detail="DeepSeek" status={state?.key_configured?'已配置':'待配置'} active={Boolean(state?.key_configured)}/>
          </div>
          <a className="home-voice-link" href="/?page=settings"><span>语音与对话设置</span><ArrowUpRight size={15}/></a>
        </section>

        <section className="home-panel home-roles-panel" aria-labelledby="desktop-roles-title">
          <header className="home-panel-title">
            <div className="home-heading"><span className="home-heading-icon home-mint"><Bot size={19}/></span><h2 id="desktop-roles-title">桌面角色</h2><span className="home-count">{state?.roles.length??0}</span></div>
            <a href="/?page=roles" className="home-text-link">管理角色<ArrowRight size={15}/></a>
          </header>
          <div className="home-role-list">
            {state?.roles.map(item=><button key={item.id} type="button" className="home-role" aria-pressed={roleId===item.id} onClick={()=>{setSelected(item.id);setPhase('idle');}}>
              <span className="home-role-avatar">{item.id==='default'?<img src="/app-icon.png" alt=""/>:<Bot size={22}/>}</span>
              <span className="home-role-copy"><strong>{item.persona.identity.name}</strong><small>{item.visible?'显示在桌面':'已隐藏'}</small></span>
              <ChevronRight size={17}/>
            </button>)}
          </div>
        </section>

        <section className="home-panel home-services-panel" aria-labelledby="local-services-title">
          <header className="home-panel-title"><div className="home-heading"><span className="home-heading-icon home-amber"><Waves size={19}/></span><h2 id="local-services-title">本地语音服务</h2></div>
            <a href="/?page=voice" className="home-text-link">管理<ArrowRight size={15}/></a>
          </header>
          {Object.entries(serviceNames).map(([id,name])=>{
            const service=services?.engines[id];
            return <div className="home-service-row" key={id}><span><ArrowDownToLine size={15}/>{name}</span>
              <span className="home-row-status" data-active={service?.state==='running'}><i/>{service?serviceStates[service.state]:services?'未安装':'等待连接'}</span>
            </div>;
          })}
        </section>
      </div>
    </main>
  </div>;
}
