import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {invoke,isTauri} from '@tauri-apps/api/core';
import {AudioLines,Boxes,Download,FileArchive,Film,KeyRound,Mic,Monitor,RefreshCw,Server,Sparkles,Volume2,type LucideIcon} from 'lucide-react';
import {api} from './api';
import type {OfflineEngine,Snapshot} from './types';
import {engineNames,useVoiceStatus,VoiceJobProgress} from './voiceStatus';

const filters=[['all','全部'],['environment','运行环境'],['voice','语音服务'],['features','其他功能']] as const;
type Filter=typeof filters[number][0];
type Tone='quiet'|'ready'|'pending'|'busy';
type VoicePreflight={tone:Tone;label:string;detail?:string;disk_notice?:string|null;disk_gb?:number|null};
type Environment={python:string;bits:32|64;bundled_python:boolean;webview2?:string|null;windows_voice:boolean;default_animations:number;available_defaults:number;
  tts_preflight?:Record<'breeze'|'sovits',VoicePreflight>};
type InstallFocus={component:'funasr'|'voice-packs'|'sovits'|'training'};
const upstreamAnimations='https://codeload.github.com/MerZlin/dsh-pet-indesktop/zip/34d810b1eadd98d00e7cb9b3b51428a45b5bf03e';
const quarkAnimations='https://pan.quark.cn/s/6fe39d7dd951';
const serviceStates={stopped:'已安装 · 已关闭',starting:'正在启动',running:'运行中',stopping:'正在关闭'};

function InstallRow({name,description,status,tone='quiet',icon:Icon,id,preflight,children}:{
  name:string;description:ReactNode;status:string;tone?:Tone;icon:LucideIcon;id?:string;preflight?:VoicePreflight;children?:ReactNode;
}){
  return <article className="voice-service" aria-label={name} id={id} tabIndex={id?-1:undefined}>
    <div className="voice-service-info"><Icon size={18} aria-hidden="true"/>
      <div><strong>{name}</strong><p className="muted">{description}</p>
        {preflight&&<>
          <p className="voice-preflight muted" data-tone={preflight.tone}><strong>{preflight.label}</strong>{preflight.detail&&<> · {preflight.detail}</>}</p>
          {preflight.disk_notice&&<p className="voice-preflight muted" data-tone="pending">{preflight.disk_notice}</p>}
        </>}
      </div>
    </div>
    <span className="service-state" data-tone={tone}>{status}</span>
    {children&&<div className="actions voice-service-controls">{children}</div>}
  </article>;
}

export default function InstallCenter({state,connected,focus,roleId,onPackImported,onVoice,onSettings,onAnimations,report}:{
  state?:Snapshot;connected:boolean;focus?:InstallFocus;onVoice:(target?:'sovits'|'training')=>void;
  roleId?:string;onPackImported:(identifier:string)=>void;
  onSettings:()=>void;onAnimations:()=>void;report:(message:string,error?:boolean)=>void;
}){
  const [filter,setFilter]=useState<Filter>(focus?.component==='funasr'||focus?.component==='voice-packs'?'voice':'all');
  const [environment,setEnvironment]=useState<Environment>();
  const [webview,setWebview]=useState<string|null>();
  const [checking,setChecking]=useState(true),[environmentError,setEnvironmentError]=useState('');
  const [installingWebview,setInstallingWebview]=useState(false);
  const [working,setWorking]=useState(''),[resetError,setResetError]=useState('');
  const [downloadAddress,setDownloadAddress]=useState('');
  const [packRole,setPackRole]=useState('default'),[packFile,setPackFile]=useState<File>();
  const [packBusy,setPackBusy]=useState(false),[packError,setPackError]=useState('');
  const packDialog=useRef<HTMLDialogElement>(null),packInput=useRef<HTMLInputElement>(null);
  const resetDialog=useRef<HTMLDialogElement>(null);
  const checkId=useRef(0);
  const {status,statusError,refresh}=useVoiceStatus(connected);
  const native=isTauri();
  const supported=state?.local_voice_supported;
  const voiceReady=connected&&!!status&&!statusError;
  const busy=Boolean(working||status?.job?.state==='running');
  const show=(category:Filter)=>filter==='all'||filter===category;

  const checkEnvironment=useCallback(async()=>{
    const id=++checkId.current;
    setChecking(true);
    setEnvironmentError('');
    const [runtime,result]=await Promise.allSettled([
      native?invoke<string|null>('webview2_version'):Promise.resolve(undefined),
      connected?api<Environment>('/install/environment'):Promise.resolve(undefined),
    ]);
    if(id!==checkId.current)return;
    const registryVersion=result.status==='fulfilled'?result.value?.webview2:undefined;
    setWebview(runtime.status==='fulfilled'?runtime.value??registryVersion??runtime.value:registryVersion??undefined);
    setEnvironment(result.status==='fulfilled'?result.value:undefined);
    if(result.status==='rejected')setEnvironmentError('部分环境检测失败，请重新检测。');
    setChecking(false);
  },[connected,native]);
  useEffect(()=>{
    void checkEnvironment();
    return ()=>{checkId.current++;};
  },[checkEnvironment]);
  useEffect(()=>{
    if(focus?.component==='funasr'||focus?.component==='voice-packs')setFilter('voice');
  },[focus]);
  useEffect(()=>{
    if(focus?.component!=='funasr'||filter!=='voice')return;
    const row=document.getElementById('funasr-package');
    row?.focus({preventScroll:true});
    row?.scrollIntoView({block:'nearest'});
  },[filter,focus]);

  async function changeVoice(label:string,action:()=>Promise<unknown>,onError=(message:string)=>report(message)){
    setWorking(label);
    try{await action();await refresh();}
    catch(error){onError(error instanceof Error?error.message:String(error));}
    finally{setWorking('');}
  }

  function importPackage(engine:OfflineEngine){
    void changeVoice(`import:${engine}`,async()=>{
      const path=await invoke<string|null>('pick_local_path',{kind:'zip'});
      if(path)await api('/tts/import','POST',{path,engine});
    });
  }

  async function installWebview(){
    setInstallingWebview(true);
    try{setWebview(await invoke<string>('install_webview2'));report('WebView2 已就绪。',false);}
    catch(error){report(String(error));}
    finally{setInstallingWebview(false);}
  }

  function openDownload(url:string){
    if(native)void invoke('open_voice_download',{url}).catch(error=>report(String(error)));
    else window.open(url,'_blank','noopener,noreferrer');
  }

  function openAnimationsDownload(url:string){
    setDownloadAddress(url);
    if(url===quarkAnimations)openDownload(url);
    else if(native)void api('/animations/open-download','POST').catch(()=>report('浏览器未能打开。可复制下方下载地址。'));
    else window.open(url,'_blank','noopener,noreferrer');
  }

  async function importAnimationPack(){
    if(!packFile||!connected||packBusy)return;
    setPackBusy(true);setPackError('');
    try{
      const form=new FormData();form.set('file',packFile);form.set('role_id',packRole);
      const result=await api<{added:number}>('/animations/import-pack','POST',form);
      onPackImported(packRole);
      packDialog.current?.close();
      const name=state?.roles.find(role=>role.id===packRole)?.persona.identity.name??'选中的角色';
      report(result.added?`已为「${name}」导入 ${result.added} 段动画。`:`「${name}」已有完整动画，本次无需重复导入。`,false);
    }catch(error){setPackError((error as Error).message);}
    finally{setPackBusy(false);}
  }

  function voiceActions(engine:OfflineEngine){
    const packages=(status?.packages??[]).filter(item=>item.engine===engine);
    const downloads=packages.filter(item=>item.quark_url);
    return <>
      {downloads.map(item=><button key={item.sha256} type="button" onClick={()=>openDownload(item.quark_url)}>
        <Download size={15}/>夸克下载{downloads.length>1&&(item.training?' · 训练版':' · 推理版')}
      </button>)}
      <button className="voice-select" type="button" disabled={busy||!voiceReady||!native} title={native?undefined:'请在桌面应用中导入 ZIP'}
        onClick={()=>importPackage(engine)} aria-label={`导入 ${engineNames[engine]} ZIP`}><FileArchive size={16}/>{working===`import:${engine}`?'正在准备…':'导入 ZIP'}</button>
      {packages.filter(item=>item.cached&&(!item.active||item.sha256_mismatch)).map(item=><div className="actions voice-package-cache" key={item.sha256}>
        {item.sha256_mismatch&&<span className="voice-warning">SHA-256 不匹配</span>}
        {!item.active&&<button type="button" disabled={busy||!voiceReady} onClick={()=>void changeVoice(item.sha256,()=>api(`/tts/packages/${engine}`,'PUT',{sha256:item.sha256}))}>
          {working===item.sha256?'正在启用…':`启用已导入${engine==='sovits'?(item.training?'训练版':'推理版'):'包'}`}
        </button>}
      </div>)}
    </>;
  }

  const trainReady=voiceReady&&Boolean(status?.engines.breeze&&status.engines.sovits?.training);
  const unknown=checking?'检测中':connected?'未知':'连接中';
  return <div className="stack">
    <div className="install-toolbar">
      <div role="group" aria-label="安装分类" className="install-filters">
        {filters.map(([id,label])=><button key={id} type="button" aria-pressed={filter===id} onClick={()=>setFilter(id)}>{label}</button>)}
      </div>
      <button className="secondary" type="button" disabled={checking||installingWebview} onClick={()=>{void checkEnvironment();if(connected)void refresh();}}>
        <RefreshCw size={16} aria-hidden="true"/>{checking?'正在检测…':'重新检测'}
      </button>
    </div>
    {environmentError&&<p className="problem" role="alert">{environmentError}</p>}
    {status?.job?.kind==='import'&&<VoiceJobProgress job={status.job} report={report}/>}

    {show('environment')&&<section className="panel voice-services-panel" aria-labelledby="install-environment">
      <h2 id="install-environment">运行环境</h2>
      <div className="voice-service-list">
        <InstallRow icon={Monitor} name="Microsoft Edge WebView2 Runtime"
          description={webview?`版本 ${webview}`:'用于显示桌宠和控制台'}
          status={!native?'桌面端检测':installingWebview?'安装中':checking?'检测中':webview?'已安装':webview===null?'需安装':'桌面端可用'}
          tone={webview&&!checking?'ready':webview===null?'pending':'quiet'}>
          {native&&webview===null&&<button type="button" className="voice-select" disabled={installingWebview||checking} onClick={()=>void installWebview()}>
            <Download size={15}/>{installingWebview?'正在安装…':'下载并安装'}
          </button>}
        </InstallRow>
        <InstallRow icon={Server} name="本机运行环境"
          description={environment?`Python ${environment.python} · ${environment.bits} 位${environment.bundled_python?' · 随包提供':''}`:'桌宠后端和 Python 运行环境'}
          status={connected&&environment?'运行中':unknown} tone={connected&&environment?'ready':'quiet'}/>
      </div>
    </section>}

    {show('voice')&&<section className="panel voice-services-panel" aria-labelledby="install-voice">
      <div className="section-head"><h2 id="install-voice">语音服务</h2>
        {supported!==false&&<button className="voice-reset" type="button" disabled={!voiceReady||busy}
          onClick={()=>{setResetError('');resetDialog.current?.showModal();}}>恢复未安装状态</button>}
      </div>
      {supported===false?<p className="muted">本地语音包和音色训练需要 Windows x64 版。</p>:
        <p className="voice-install-guide">下载后点<strong>「导入 ZIP」</strong>，软件会自动解压，原 ZIP 保留在原处。ZIP 和软件在同一块盘时，请同时预留两份空间。只需要语音回复，可以直接用 Edge TTS。</p>}
      {connected&&statusError&&<p className="problem" role="alert">语音状态读取失败。{statusError}</p>}
      {status?.job?.kind==='train'&&status.job.state==='running'&&<div className="actions">
        <p className="muted">完成当前音色训练后可管理语音服务。</p><button type="button" onClick={()=>onVoice('training')}>查看训练</button>
      </div>}
      <div className="voice-service-list">
        {(['funasr','breeze','sovits'] as const).map(id=>{
          const asr=id==='funasr';
          const installed=status?.engines[id];
          const cached=status?.packages.some(item=>item.engine===id&&item.cached);
          const phase=working===`start:${id}`?'starting':working===`stop:${id}`?'stopping':installed?.state;
          const installedAsr=Boolean(asr&&status?.asr_installed);
          const stateLabel=supported===false?'需 x64 版':!voiceReady?'待检测':phase?serviceStates[phase]:installedAsr?'已安装':cached?'待启用':'未安装';
          const tone:Tone=voiceReady&&(installedAsr||phase==='running')?'ready':phase==='starting'||phase==='stopping'?'busy':cached?'pending':'quiet';
          const enable=phase!=='running';
          const preflight:VoicePreflight|undefined=asr||phase==='running'||supported===false?undefined:checking
            ?{tone:'quiet',label:'正在检查运行条件…'}:environment?.tts_preflight?.[id]
              ??{tone:'quiet',label:'运行条件待确认',detail:'可点击「重新检测」查看本机配置。'};
          return <InstallRow key={id} id={asr?'funasr-package':undefined} icon={asr?Mic:AudioLines} name={engineNames[id]} tone={tone} status={stateLabel} preflight={preflight}
            description={<>{asr?'中文语音识别':'本地语音合成'} · <code>{asr?'data/asr':'data/tts'}</code>{installed&&<> · {installed.voice}{installed.training?' · 含训练组件':''}</>}
              {preflight?.disk_gb&&!preflight.disk_notice&&<> · 解压约 {preflight.disk_gb} GB</>}</>}>
            {supported!==false&&<>
              {id==='sovits'&&installed&&<button type="button" onClick={()=>onVoice('sovits')}>选择角色音色</button>}
              {phase&&<button type="button" disabled={!voiceReady||busy||phase==='starting'||phase==='stopping'}
                aria-label={`${enable?'启动':'关闭'} ${engineNames[id]}`}
                onClick={()=>void changeVoice(`${enable?'start':'stop'}:${id}`,()=>api(`/tts/services/${id}`,'PUT',{enabled:enable}))}>
                {phase==='starting'||phase==='stopping'?serviceStates[phase]:enable?'启动':'关闭'}
              </button>}
              {voiceActions(id)}
            </>}
          </InstallRow>;
        })}
        <InstallRow icon={Volume2} name="Edge TTS" description="在线语音合成，需要联网" status="内置" tone="ready">
          <button type="button" onClick={()=>onVoice()}>前往试听</button>
        </InstallRow>
        <InstallRow icon={Volume2} name="Windows 系统音色" description="使用 Windows 已启用的语音"
          status={environment?(environment.windows_voice?'可用':'无可用音色'):unknown} tone={environment?.windows_voice?'ready':'quiet'}>
          {native&&environment?.windows_voice===false&&<button type="button" onClick={()=>void invoke('open_setup_resource',{resource:'windows-voice'}).catch(error=>report(String(error)))}>打开语音设置</button>}
        </InstallRow>
      </div>
    </section>}

    {show('features')&&<section className="panel voice-services-panel" aria-labelledby="install-features">
      <h2 id="install-features">其他功能</h2>
      <div className="voice-service-list">
        <InstallRow icon={Film} name="内置角色动画" description={environment?`${environment.available_defaults} / ${environment.default_animations} 段内置动画可用`:'桌宠状态动画，可按角色导入更多动作'}
          status={environment?(environment.default_animations>0&&environment.available_defaults===environment.default_animations?'可用':'可导入'):unknown}
          tone={environment&&environment.available_defaults>0?'ready':'quiet'}>
          <button type="button" onClick={()=>openAnimationsDownload(upstreamAnimations)}><Download size={15}/>GitHub 下载</button>
          <button type="button" onClick={()=>openAnimationsDownload(quarkAnimations)}><Download size={15}/>夸克下载</button>
          <button type="button" className="voice-select" disabled={!connected||!state?.roles.length} onClick={()=>{
            setPackRole(roleId??state?.roles[0]?.id??'default');setPackError('');setPackFile(undefined);
            if(packInput.current)packInput.current.value='';
            packDialog.current?.showModal();
          }}><FileArchive size={15}/>导入完整动画 ZIP</button>
          <button type="button" onClick={onAnimations}>动画资源</button>
        </InstallRow>
        <InstallRow icon={KeyRound} name="DeepSeek 对话" description="对话、人设优化和角色主动交流"
          status={!state||!connected?unknown:state.key_configured?'已配置':'待配置'} tone={connected&&state?.key_configured?'ready':'pending'}>
          <button type="button" onClick={onSettings}>配置 API Key</button>
        </InstallRow>
        <InstallRow icon={Sparkles} name="音色训练" description="需要 Breeze TTS 2 和含训练组件的 GPT-SoVITS"
          status={supported===false?'需 x64 版':!voiceReady?'待检测':trainReady?'组件齐全':'待安装组件'} tone={trainReady?'ready':'quiet'}>
          {supported!==false&&<button type="button" onClick={()=>trainReady?onVoice('training'):setFilter('voice')}>
            {trainReady?'前往训练':'安装所需组件'}
          </button>}
        </InstallRow>
        <InstallRow icon={Boxes} name="聊天记录与记忆图谱" description="本机保存，支持备份导入和导出" status="内置" tone="ready"/>
      </div>
      {downloadAddress&&<label>动画 ZIP 下载地址<input readOnly value={downloadAddress} onFocus={event=>event.currentTarget.select()}/></label>}
    </section>}

    <dialog className="permission-dialog" ref={resetDialog} aria-labelledby="voice-reset-title" onCancel={event=>{if(working)event.preventDefault();}}>
      <div className="stack"><h2 id="voice-reset-title">恢复语音包的未安装状态？</h2>
        <p className="muted">现有 ASR、TTS 离线包会移到本机备份目录。下次可从 ZIP 重新导入。</p>
        {resetError&&<p className="problem" role="alert">{resetError}</p>}
        <div className="actions"><button autoFocus type="button" disabled={!!working} onClick={()=>resetDialog.current?.close()}>取消</button>
          <button className="danger" type="button" disabled={busy} onClick={()=>{
            setResetError('');
            void changeVoice('reset',async()=>{
              const result=await api<{backup:string|null}>('/tts/packages/reset','POST');
              resetDialog.current?.close();
              report(result.backup?`已恢复未安装状态。旧包备份在 data/${result.backup}。`:'已恢复未安装状态。',false);
            },setResetError);
          }}>{working?'正在备份…':'确认恢复'}</button></div>
      </div>
    </dialog>
    <dialog className="permission-dialog" ref={packDialog} aria-labelledby="animation-pack-title" onCancel={event=>{if(packBusy)event.preventDefault();}}>
      <form className="stack" onSubmit={event=>{event.preventDefault();void importAnimationPack();}}>
        <h2 id="animation-pack-title">导入完整动画 ZIP</h2>
        <p className="muted">选择下载的原 ZIP，软件会校验并导入缺少的动画，保留已有动画和绑定。</p>
        <label>导入到角色<select value={packRole} disabled={packBusy} onChange={event=>setPackRole(event.target.value)}>
          {state?.roles.map(role=><option key={role.id} value={role.id}>{role.persona.identity.name}</option>)}
        </select></label>
        <label>完整 dsh-pet ZIP<input ref={packInput} type="file" accept=".zip" disabled={packBusy} onChange={event=>{
          setPackFile(event.target.files?.[0]);setPackError('');
        }}/></label>
        {packError&&<p className="problem" role="alert">{packError}</p>}
        {packBusy&&<p role="status">正在读取、校验和导入动画…</p>}
        <div className="actions"><button type="button" disabled={packBusy} onClick={()=>packDialog.current?.close()}>取消</button>
          <button className="primary" type="submit" disabled={!connected||!packFile||packBusy}>导入动画</button></div>
      </form>
    </dialog>
  </div>;
}
