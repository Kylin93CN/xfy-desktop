import {useEffect,useState,type ReactNode} from 'react';
import {
  Activity, ArrowRight, ArrowUpRight, AudioLines, Bot, ChevronRight, CircleDot,
  MessageCircle, Mic, Monitor, ScanLine, Server, Volume2, Waves,
} from 'lucide-react';
import {api} from './api';
import {animationUrl,edgeVoices,phases,voiceEngines,type Clip,type Phase,type Role,type Snapshot,type VoiceStatus} from './types';
import './home-overview.css';

const previewPhases=[{name:'idle',Icon:CircleDot},{name:'listening',Icon:Mic},{name:'thinking',Icon:Activity},{name:'speaking',Icon:AudioLines}] as const;
const serviceNames={breeze:'Breeze TTS 2',sovits:'GPT-SoVITS V2'};
const serviceStates={stopped:'已关闭',starting:'启动中',running:'运行中',stopping:'关闭中'};

function VoiceRow({icon,name,detail,status,active}:{icon:ReactNode;name:string;detail:string;status:string;active:boolean}){
  return <div className="home-voice-row">
    <span className="home-voice-icon">{icon}</span>
    <span><strong>{name}</strong><small>{detail}</small></span>
    <span className="home-row-status" data-active={active}><i/>{status}</span>
  </div>;
}

export default function HomeOverview({state,role,clips,micOn,onSelect,onNavigate}:{
  state:Snapshot;role:Role;clips:Clip[];micOn:boolean;onSelect:(id:string)=>void;onNavigate:(page:'roles'|'animations'|'voice'|'settings')=>void;
}){
  const [services,setServices]=useState<VoiceStatus>();
  const [phase,setPhase]=useState<Phase>('idle');
  useEffect(()=>{
    let current=true;
    const update=()=>void api<VoiceStatus>('/tts/status').then(value=>{if(current)setServices(value);}).catch(()=>{});
    update();
    const timer=window.setInterval(update,3000);
    return ()=>{current=false;window.clearInterval(timer);};
  },[]);

  const clip=clips.find(item=>item.enabled&&item.id===role.animations[phase]);
  const edgeName=edgeVoices[role.voice.edge_name as keyof typeof edgeVoices]?.split(' · ')[0];
  const details=role.voice.provider==='edge'?`Edge TTS · ${edgeName??'晓伊'}`:voiceEngines[role.voice.provider];
  const whisper=state.settings.asr_backend==='whisper';
  const asrConfigured=whisper?Boolean(state.settings.whisper_path):Boolean(state.settings.asr_root);

  return <div className="home-grid">
        <section className="home-panel home-preview-panel" aria-labelledby="desktop-stage-title">
          <header className="home-panel-title">
            <div className="home-heading"><span className="home-heading-icon"><Monitor size={19}/></span><h2 id="desktop-stage-title">角色预览</h2></div>
            <button type="button" onClick={()=>onNavigate('animations')} className="home-text-link">动画资源<ArrowRight size={15}/></button>
          </header>
          <div className="home-stage">
            <div className="home-stage-info">
              <span className="home-stage-kicker"><i/>{phases[phase]}</span>
              <h3>{role.persona.identity.name}</h3>
              <p>{clip?.label??'角色状态预览'}</p>
              {role.wake_words.length ? <dl><dt>唤醒词</dt><dd>{role.wake_words.join(' / ')}</dd></dl>:null}
            </div>
            <div className="home-stage-art" aria-hidden="true">
              <div className="home-stage-orbit"/><div className="home-stage-platform"/>
              {clip?<video key={clip.id} src={animationUrl(clip)} autoPlay loop muted playsInline/>:<Bot size={100} className="home-stage-placeholder"/>}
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
            <VoiceRow icon={<ScanLine size={17}/>} name="语音识别" detail={`${whisper?'faster-whisper':'FunASR'} · 本机`} status={asrConfigured?'已配置':'本地模型'} active={asrConfigured}/>
            <VoiceRow icon={<Volume2 size={17}/>} name="语音合成" detail={details} status={role.voice.enabled?'已启用':'已关闭'} active={role.voice.enabled}/>
            <VoiceRow icon={<MessageCircle size={17}/>} name="对话模型" detail="DeepSeek" status={state.key_configured?'已配置':'待配置'} active={state.key_configured}/>
          </div>
          <button type="button" className="home-voice-link" onClick={()=>onNavigate('settings')}><span>语音与对话设置</span><ArrowUpRight size={15}/></button>
        </section>

        <section className="home-panel home-roles-panel" aria-labelledby="desktop-roles-title">
          <header className="home-panel-title">
            <div className="home-heading"><span className="home-heading-icon home-mint"><Bot size={19}/></span><h2 id="desktop-roles-title">桌面角色</h2><span className="home-count">{state.roles.length}</span></div>
            <button type="button" onClick={()=>onNavigate('roles')} className="home-text-link">管理角色<ArrowRight size={15}/></button>
          </header>
          <div className="home-role-list">
            {state.roles.map(item=><button key={item.id} type="button" className="home-role" aria-pressed={role.id===item.id} onClick={()=>{onSelect(item.id);setPhase('idle');}}>
              <span className="home-role-avatar">{item.id==='default'?<img src="/app-icon.png" alt=""/>:<Bot size={22}/>}</span>
              <span className="home-role-copy"><strong>{item.persona.identity.name}</strong><small>{item.visible?'显示在桌面':'已隐藏'}</small></span>
              <ChevronRight size={17}/>
            </button>)}
          </div>
        </section>

        <section className="home-panel home-services-panel" aria-labelledby="local-services-title">
          <header className="home-panel-title"><div className="home-heading"><span className="home-heading-icon home-amber"><Waves size={19}/></span><h2 id="local-services-title">本地语音服务</h2></div>
            <button type="button" onClick={()=>onNavigate('voice')} className="home-text-link">管理<ArrowRight size={15}/></button>
          </header>
          {Object.entries(serviceNames).map(([id,name])=>{
            const service=services?.engines[id];
            return <div className="home-service-row" key={id}><span><Server size={15}/>{name}</span>
              <span className="home-row-status" data-active={service?.state==='running'}><i/>{service?serviceStates[service.state]:services?'未安装':'等待连接'}</span>
            </div>;
          })}
        </section>
  </div>;
}
