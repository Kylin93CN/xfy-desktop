import {useEffect,useRef,useState} from "react";
import {invoke,isTauri} from "@tauri-apps/api/core";
import {AudioLines,Check,Download,FileArchive,Mic,Play,Square} from "lucide-react";
import {api} from "./api";
import {edgeVoices,isSystemVoice,voiceEngines,type OfflineEngine,type Role,type VoiceEngine,type VoiceStatus} from "./types";

const engineNames={breeze:"Breeze TTS 2",sovits:"GPT-SoVITS V2",funasr:"FunASR"};
const initial:VoiceStatus={engines:{},voices:[],job:null,running:null,asr_installed:false,packages:[]};
const engineState={stopped:'已关闭',starting:'正在启动',running:'运行中',stopping:'正在关闭'};
const jobState={done:'已完成',cancelled:'已取消',error:'失败'};

export default function VoiceCenter({role,localVoice,onRecording,onApply,report,requestMicrophone}:{role:Role;localVoice:boolean;onRecording:(recording:boolean)=>void;requestMicrophone:()=>Promise<boolean>;
  onApply:(voice:string)=>Promise<void>;report:(message:string,error?:boolean)=>void}) {
  const [status,setStatus]=useState(initial),[working,setWorking]=useState(false),[previewing,setPreviewing]=useState(false);
  const [preview,setPreview]=useState(""),[engine,setEngine]=useState<VoiceEngine>(localVoice||isSystemVoice(role.voice.provider)?role.voice.provider:'edge'),[line,setLine]=useState("你好，我是陪在你身边的小肥鱼。");
  const [edgeName,setEdgeName]=useState(role.voice.edge_name);
  const [sovitsVoice,setSovitsVoice]=useState(role.voice.custom_id),[applying,setApplying]=useState(false);
  const [pendingService,setPendingService]=useState<{id:string;enabled:boolean}|null>(null);
  const [activating,setActivating]=useState('');
  const [file,setFile]=useState<File|null>(null),[name,setName]=useState(""),[transcript,setTranscript]=useState(""),[recording,setRecording]=useState(false);
  const recorder=useRef<MediaRecorder|null>(null),track=useRef<MediaStream|null>(null),recordTimer=useRef<number|undefined>(undefined);
  const recordingRequest=useRef(0);
  const player=useRef<HTMLAudioElement>(null),objectUrl=useRef("");
  const resetDialog=useRef<HTMLDialogElement>(null);
  const previewEngine=useRef<HTMLSelectElement>(null);
  const [resetError,setResetError]=useState('');
  const {job}=status;
  const available=job?.state!=="running";
  const packages=status.packages??[];
  const trainReady=Boolean(status.engines.breeze&&status.engines.sovits?.training);
  const latest=job?.kind==="train"&&job.state==="done"?job.result?.id:undefined;
  const selectedSovitsVoice=status.voices.some(item=>item.id===sovitsVoice)?sovitsVoice:'';
  const currentSovitsVoice=role.voice.provider==='gpt_sovits'&&role.voice.custom_id===selectedSovitsVoice;
  const engineMissing=(engine==='gpt_sovits'&&!status.engines.sovits);
  const refresh=()=>api<VoiceStatus>('/tts/status').then(setStatus);

  useEffect(()=>{
    let active=true;
    async function poll(){try{const value=await api<VoiceStatus>('/tts/status'); if(active)setStatus(value);}catch{}}
    void poll();const timer=window.setInterval(poll,1000);
    return ()=>{active=false;window.clearInterval(timer);};
  },[]);
  useEffect(()=>()=>{
    recordingRequest.current++;
    window.clearTimeout(recordTimer.current);track.current?.getTracks().forEach(item=>item.stop());
    if(objectUrl.current)URL.revokeObjectURL(objectUrl.current);
    onRecording(false);
  },[onRecording]);
  useEffect(()=>{if(preview)void player.current?.play().catch(()=>{});},[preview]);

  async function importPackage(engine:OfflineEngine){
    setWorking(true);
    try{
      if(!isTauri())throw new Error('请在桌面窗口选择已下载的 ZIP。');
      const path=await invoke<string|null>('pick_local_path',{kind:'zip'});
      if(!path)return;
      const job=await api<NonNullable<VoiceStatus['job']>>('/tts/import','POST',{path,engine});
      setStatus(value=>({...value,job}));
    }catch(error){report((error as Error).message);}finally{setWorking(false);}
  }

  async function resetPackages(){
    setResetError('');
    setWorking(true);
    try{
      const result=await api<VoiceStatus&{backup:string|null}>('/tts/packages/reset','POST');
      setStatus(result);
      resetDialog.current?.close();
      report(result.backup?`已恢复未安装状态。旧包备份在 data/${result.backup}。`:'已恢复未安装状态。',false);
    }catch(error){setResetError((error as Error).message);}
    finally{setWorking(false);}
  }

  async function listen(){
    setPreviewing(true);
    try{
      const result=await fetch('/v1/tts/preview',{method:'POST',headers:{'Content-Type':'application/json','X-Pet-Client':'desktop'},
        body:JSON.stringify({role_id:role.id,engine,text:line,...(engine==='edge'?{edge_name:edgeName}:{}),
          ...(engine==='gpt_sovits'?{custom_id:selectedSovitsVoice}:{})})});
      if(!result.ok){const issue=await result.json();throw new Error(issue.message||'试听未完成。');}
      if(objectUrl.current)URL.revokeObjectURL(objectUrl.current);
      objectUrl.current=URL.createObjectURL(await result.blob());setPreview(objectUrl.current);
      await refresh();
    }catch(error){report((error as Error).message);}finally{setPreviewing(false);}
  }

  async function control(id:string,enabled:boolean){
    setPendingService({id,enabled});
    try{setStatus(await api<VoiceStatus>(`/tts/services/${id}`,'PUT',{enabled}));}
    catch(error){report((error as Error).message);}
    finally{setPendingService(null);}
  }

  async function activate(engine:string,sha256:string){
    setActivating(sha256);
    try{setStatus(await api<VoiceStatus>(`/tts/packages/${engine}`,'PUT',{sha256}));}
    catch(error){report((error as Error).message);}
    finally{setActivating('');}
  }

  async function applySovitsVoice(id:string){
    setApplying(true);
    try{await onApply(id);setSovitsVoice(id);}
    catch(error){report((error as Error).message);}
    finally{setApplying(false);}
  }

  function openDownload(url:string){
    if(isTauri())void invoke('open_voice_download',{url}).catch(error=>report(String(error)));
    else window.open(url,'_blank','noopener,noreferrer');
  }

  function packageActions(engine:OfflineEngine){
    const options=packages.filter(item=>item.engine===engine);
    const downloads=options.filter(item=>item.quark_url);
    return <>
      {downloads.map(item=><button key={item.sha256} type="button" onClick={()=>openDownload(item.quark_url)}>
        <Download size={15}/>夸克下载{downloads.length>1&&(item.training?' · 训练版':' · 推理版')}
      </button>)}
      <button type="button" disabled={!available||working||!!pendingService||!!activating} onClick={()=>void importPackage(engine)}
        aria-label={`导入 ${engineNames[engine]} ZIP`}><FileArchive size={16}/>导入 ZIP</button>
    {options.filter(item=>item.cached&&(!item.active||item.sha256_mismatch)).map(item=>{
      const variant=engine==='sovits'?(item.training?'训练版':'推理版'):'';
      return <div className="actions voice-package-cache" key={item.sha256}>
        {item.cached&&item.sha256_mismatch&&<span className="voice-warning">SHA-256 不匹配</span>}
        {item.cached&&!item.active&&<button type="button" disabled={!available||working||previewing||!!pendingService||!!activating}
          onClick={()=>void activate(engine,item.sha256)}>{activating===item.sha256?'正在启用…':`启用已导入${variant||'包'}`}</button>}
      </div>;
    })}</>;
  }

  function listenTrained(id:string){
    const source=`/v1/tts/voices/${id}/preview`;
    if(preview===source&&player.current){
      player.current.currentTime=0;
      void player.current.play().catch(error=>report(error.message));
    }else setPreview(source);
  }

  async function record(){
    if(recorder.current?.state==="recording"){recorder.current.stop();return;}
    if(recording)return;
    const request=++recordingRequest.current;
    setRecording(true);
    if(!await requestMicrophone()||request!==recordingRequest.current){
      if(request===recordingRequest.current)setRecording(false);
      return;
    }
    onRecording(true);
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:false}});
      if(request!==recordingRequest.current){stream.getTracks().forEach(item=>item.stop());return;}
      track.current=stream;
      const mimeType=MediaRecorder.isTypeSupported('audio/webm;codecs=opus')?'audio/webm;codecs=opus':undefined;
      const capture=new MediaRecorder(stream,mimeType?{mimeType}:undefined);
      recorder.current=capture;
      const parts:Blob[]=[];
      capture.ondataavailable=event=>{if(event.data.size)parts.push(event.data);};
      capture.onstop=()=>{
        window.clearTimeout(recordTimer.current);stream.getTracks().forEach(item=>item.stop());
        if(request!==recordingRequest.current)return;
        track.current=null;recorder.current=null;setRecording(false);onRecording(false);
        if(parts.length)setFile(new File(parts,capture.mimeType.includes('mp4')?'录音.m4a':'录音.webm',{type:capture.mimeType}));
      };
      capture.start();setRecording(true);
      recordTimer.current=window.setTimeout(()=>{if(capture.state==='recording')capture.stop();},9700);
    }catch(error){
      if(request!==recordingRequest.current)return;
      track.current?.getTracks().forEach(item=>item.stop());track.current=null;recorder.current=null;
      setRecording(false);onRecording(false);report((error as Error).message);
    }
  }

  async function train(){
    if(!file)return;
    setWorking(true);
    try{
      const body=new FormData();body.set('file',file);body.set('transcript',transcript);body.set('name',name.trim()||'我的音色');
      const job=await api<NonNullable<VoiceStatus['job']>>('/tts/train','POST',body);
      setStatus(value=>({...value,job}));
    }catch(error){report((error as Error).message);}finally{setWorking(false);}
  }

  return <div className="stack">
    {localVoice?<section className="panel voice-services-panel">
      <div className="section-head"><h2>本地语音服务</h2>
        <button className="voice-reset" type="button" disabled={!available||working||previewing||recording||!!pendingService||!!activating}
          onClick={()=>{setResetError('');resetDialog.current?.showModal();}}>恢复未安装状态</button>
      </div>
      <p className="voice-install-guide">下载的 ZIP 可留在「下载」或任意本机文件夹。点击对应服务的<strong>「导入 ZIP」</strong>，软件会自动校验并解压，原 ZIP 保留在原处。</p>
      <div className="voice-service-list">{(['breeze','sovits','funasr'] as const).map(id=>{
        const label=engineNames[id];
        const asr=id==='funasr';
        const installed=asr?undefined:status.engines[id];
        const phase=pendingService?.id===id?(pendingService.enabled?'starting':'stopping'):installed?.state;
        const cached=packages.some(item=>item.engine===id&&item.cached);
        const ready=phase==='running'||(asr&&status.asr_installed);
        const stateLabel=phase?engineState[phase]:ready?'可用':cached?'待启用':'未安装';
        const statusTone=ready?'ready':cached&&!phase?'pending':phase==='starting'||phase==='stopping'?'busy':'quiet';
        const serviceAction=phase==='running'?'关闭':'启动';
        const Icon=asr?Mic:AudioLines;
        return <article className="voice-service" key={id} aria-label={label} id={asr?'funasr-package':undefined} tabIndex={asr?-1:undefined}>
          <div className="voice-service-info">
            <Icon size={18} aria-hidden="true"/>
            <div><strong>{label}</strong><p className="muted">
              {asr?'中文语音识别':'语音合成'} · <code>{asr?'data/asr':'data/tts'}</code>
              {installed&&<> · {installed.voice}{id==='sovits'&&installed.training?' · 含训练组件':''}</>}
            </p></div>
          </div>
          <span className="service-state" data-tone={statusTone}>{stateLabel}</span>
          <div className="actions voice-service-controls">
            {id==='sovits'&&installed&&<button className="voice-select" type="button" onClick={()=>{
              setEngine('gpt_sovits');previewEngine.current?.focus();
            }}>选择角色音色</button>}
            {installed&&<button type="button" aria-label={`${serviceAction} ${label}`} onClick={()=>void control(id,installed.state!=='running')}
              disabled={!available||working||previewing||!!pendingService||!!activating||phase==='starting'||phase==='stopping'}>
              {phase==='starting'||phase==='stopping'?engineState[phase]:serviceAction}
            </button>}
            {packageActions(id)}
          </div>
        </article>;
      })}</div>
      {job&&<div className="job" data-state={job.state} role="status"><div className="section-head">
        <strong>{job.state==='done'&&<Check size={16} aria-hidden="true"/>}
          {job.kind==='train'?'音色训练':job.engine?`${engineNames[job.engine]} 导入`:'语音包导入'} · {job.state==='running'?job.phase:jobState[job.state]}</strong>
        {job.state==='running'&&<div className="actions"><small>{job.progress}%</small>
          <button className="secondary" onClick={()=>void api('/tts/cancel','POST').catch(error=>report(error.message))}>取消任务</button></div>}</div>
        {job.state==='running'&&<progress max={100} value={job.progress} aria-label="语音任务进度"/>}
        {job.message&&<p className="problem">{job.message}</p>}
        {job.warning&&<p className="voice-warning">{job.warning}</p>}
      </div>}
      <dialog className="permission-dialog" ref={resetDialog} aria-labelledby="voice-reset-title" onCancel={event=>{if(working)event.preventDefault();}}>
        <div className="stack"><h2 id="voice-reset-title">恢复语音包的未安装状态？</h2>
          <p className="muted">现有 ASR、TTS 离线包会移到本机备份目录。下次导入 ZIP 会重新校验并解压到正式安装目录。</p>
          {resetError&&<p className="problem" role="alert">{resetError}</p>}
          <div className="actions"><button autoFocus type="button" disabled={working} onClick={()=>resetDialog.current?.close()}>取消</button>
            <button className="danger" type="button" disabled={working} onClick={()=>void resetPackages()}>{working?'正在备份…':'确认恢复'}</button></div>
        </div>
      </dialog>
    </section>:<section className="panel"><h2>32 位语音支持</h2>
      <p className="muted">可使用在线 Edge TTS 和 Windows 系统音色。FunASR、Breeze TTS 2、GPT-SoVITS 和音色训练需要 Windows x64 版。</p></section>}
    <section className="panel">
      <div className="section-head"><h2>试听</h2><span className="muted">{role.persona.identity.name}</span></div>
      <div className="form-grid"><label>合成引擎<select ref={previewEngine} value={engine} onChange={event=>setEngine(event.target.value as VoiceEngine)}>
        {Object.entries(voiceEngines).filter(([value])=>localVoice||isSystemVoice(value)).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>{engine==='edge'&&<label>试听音色<select value={edgeName} onChange={event=>setEdgeName(event.target.value)}>
        {Object.entries(edgeVoices).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>}{engine==='gpt_sovits'&&<label>GPT-SoVITS 音色<select value={selectedSovitsVoice}
        disabled={engineMissing||previewing||applying} onChange={event=>setSovitsVoice(event.target.value)}>
        <option value="">{status.engines.sovits?.voice||'可莉'}（随包默认）</option>
        {status.voices.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}</div>
      {engine==='gpt_sovits'&&<p className="muted">{engineMissing?'请先导入并启用 GPT-SoVITS ZIP。':status.voices.length===0
        ?'已安装的语音包内含可莉。使用下方「一键训练 GPT-SoVITS」后，新音色也会出现在这里。'
        :'试听后，可把所选音色应用到当前角色。'}</p>}
      <label>试听台词<input maxLength={800} value={line} onChange={event=>setLine(event.target.value)}/></label>
      <div className="actions"><button disabled={!available||previewing||!!pendingService||!!activating||!line.trim()||engineMissing}
        onClick={()=>void listen()}><Play size={15}/>{previewing?'正在生成':'试听音色'}</button>
        {engine==='gpt_sovits'&&<button type="button" disabled={engineMissing||applying||currentSovitsVoice}
          onClick={()=>void applySovitsVoice(selectedSovitsVoice)}>{currentSovitsVoice?'当前角色正在使用':applying?'正在应用…':'应用到当前角色'}</button>}
      </div>
      {preview&&<audio ref={player} controls src={preview} aria-label="试听播放"/>}
    </section>
    {localVoice&&<section className="panel">
      <div className="section-head"><h2>一键训练 GPT-SoVITS</h2></div>
      <p className="muted">准备 3–10 秒的单人录音和对应逐字稿。Breeze 在本机生成素材，再训练 GPT-SoVITS。生成的音色遵循 Breeze 非商业许可。</p>
      {!trainReady&&<p className="muted">训练需要导入 Breeze TTS 2 和含训练组件的 GPT-SoVITS ZIP。</p>}
      <div className="form-grid"><label>音色名称<input value={name} maxLength={60} placeholder="我的音色" onChange={event=>setName(event.target.value)}/></label>
        <label>已有录音<input type="file" aria-label="已有录音" accept="audio/*,.wav,.webm,.m4a,.mp3,.flac" disabled={recording||!available}
          onChange={event=>setFile(event.target.files?.[0]??null)}/></label></div>
      <div className="actions"><button className="secondary" disabled={!available} onClick={()=>void record()}>{recording?<Square size={16}/>:<Mic size={16}/>} {recording?'停止录音':'录制参考音频'}</button>
        <span className="muted">{recording?'录音中，约 10 秒自动停止':file?.name}</span></div>
      <label>对应逐字稿<textarea maxLength={500} rows={3} value={transcript} onChange={event=>setTranscript(event.target.value)}/></label>
      <div className="actions"><button disabled={!trainReady||!available||working||!!pendingService||!!activating||recording||!file||!transcript.trim()}
        onClick={()=>void train()}>开始训练</button></div>
      {latest&&<div className="trained"><audio controls src={`/v1/tts/voices/${latest}/preview`} aria-label="训练结果试听"/>
        <button className="secondary" disabled={applying} onClick={()=>void applySovitsVoice(latest)}>应用训练音色</button></div>}
      {status.voices.length>0&&<ul className="trained-list">{status.voices.map(voice=><li key={voice.id}><span>{voice.name}</span>
        <button className="secondary" onClick={()=>listenTrained(voice.id)}>试听</button>
        <button className="secondary" disabled={applying} onClick={()=>void applySovitsVoice(voice.id)}>应用</button></li>)}</ul>}
    </section>}
  </div>;
}
