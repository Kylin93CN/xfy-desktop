import {useEffect,useRef,useState} from "react";
import {invoke,isTauri} from "@tauri-apps/api/core";
import {Download,FileArchive,Mic,Play,Square} from "lucide-react";
import {api} from "./api";
import {edgeVoices,voiceEngines,type Role,type VoiceEngine,type VoiceStatus} from "./types";

const engineNames={breeze:"Breeze TTS 2",sovits:"GPT-SoVITS V2"};
const initial:VoiceStatus={engines:{},voices:[],job:null,running:null,asr_installed:false,import_test_active:false,packages:[]};
const engineState={stopped:'已关闭',starting:'正在启动',running:'运行中',stopping:'正在关闭'};

export default function VoiceCenter({role,onRecording,onApply,report,requestMicrophone}:{role:Role;onRecording:(recording:boolean)=>void;requestMicrophone:()=>Promise<boolean>;
  onApply:(voice:string)=>Promise<void>;report:(message:string)=>void}) {
  const [status,setStatus]=useState(initial),[working,setWorking]=useState(false),[previewing,setPreviewing]=useState(false);
  const [preview,setPreview]=useState(""),[engine,setEngine]=useState<VoiceEngine>(role.voice.provider),[line,setLine]=useState("你好，我是陪在你身边的小肥鱼。");
  const [edgeName,setEdgeName]=useState(role.voice.edge_name);
  const [pendingService,setPendingService]=useState<{id:string;enabled:boolean}|null>(null);
  const [activating,setActivating]=useState('');
  const [file,setFile]=useState<File|null>(null),[name,setName]=useState(""),[transcript,setTranscript]=useState(""),[recording,setRecording]=useState(false);
  const recorder=useRef<MediaRecorder|null>(null),track=useRef<MediaStream|null>(null),recordTimer=useRef<number|undefined>(undefined);
  const recordingRequest=useRef(0);
  const player=useRef<HTMLAudioElement>(null),objectUrl=useRef("");
  const available=status.job?.state!=="running";
  const packages=status.packages??[];
  const hasDownloads=packages.some(item=>item.quark_url);
  const trainReady=Boolean(status.engines.breeze&&status.engines.sovits?.training);
  const latest=status.job?.kind==="train"&&status.job.state==="done"?status.job.result?.id:undefined;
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

  async function importPackage(){
    setWorking(true);
    try{
      if(!isTauri())throw new Error('请在桌面窗口选择已下载的 ZIP。');
      const path=await invoke<string|null>('pick_local_path',{kind:'zip'});
      if(!path)return;
      const job=await api<NonNullable<VoiceStatus['job']>>('/tts/import','POST',{path});
      setStatus(value=>({...value,job}));
    }catch(error){report((error as Error).message);}finally{setWorking(false);}
  }

  async function toggleImportTest(){
    setWorking(true);
    try{
      setStatus(await api<VoiceStatus>('/tts/import-test','PUT',{enabled:!status.import_test_active}));
    }catch(error){report((error as Error).message);}
    finally{setWorking(false);}
  }

  async function listen(){
    setPreviewing(true);
    try{
      const result=await fetch('/v1/tts/preview',{method:'POST',headers:{'Content-Type':'application/json','X-Pet-Client':'desktop'},
        body:JSON.stringify({role_id:role.id,engine,text:line,...(engine==='edge'?{edge_name:edgeName}:{})})});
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

  function openDownload(url:string){
    if(isTauri())void invoke('open_voice_download',{url}).catch(error=>report(String(error)));
    else window.open(url,'_blank','noopener,noreferrer');
  }

  function packageActions(engine:string){
    return packages.filter(item=>item.engine===engine&&(item.quark_url||(item.cached&&!item.active))).map(item=>{
      const variant=engine==='sovits'?(item.training?'训练版':'推理版'):'';
      return <div className="actions" key={item.sha256}>
        {item.cached&&!item.active&&<button type="button" disabled={!available||working||previewing||!!pendingService||!!activating}
          onClick={()=>void activate(engine,item.sha256)}>{activating===item.sha256?'正在启用…':`启用已导入${variant||'包'}`}</button>}
        {item.quark_url&&<button type="button" onClick={()=>openDownload(item.quark_url)}><Download size={15}/>夸克下载{variant&&` · ${variant}`}</button>}
      </div>;
    });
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
    <section className="panel">
      <div className="section-head"><h2>本地语音服务</h2><div className="actions">
        <button type="button" disabled={!available||working||previewing||recording||!!pendingService||!!activating} onClick={()=>void toggleImportTest()}>
          {status.import_test_active?'退出导入测试':'测试首次导入'}
        </button>
        <button disabled={!available||working||!!pendingService||!!activating} onClick={()=>void importPackage()}><FileArchive size={17}/>导入 ZIP</button>
      </div></div>
      <p className="muted">{hasDownloads?'从夸克网盘下载原始 ZIP 后导入，软件会校验并解压。':'夸克网盘下载地址待发布。已有 FunASR 或 TTS ZIP 可直接导入。'}</p>
      {status.import_test_active&&<p className="service-state" role="status">首次导入测试中。语音包会解压到临时目录。退出测试后恢复原语音包，并清理本轮测试文件。</p>}
      <div className="engines">{Object.entries(engineNames).map(([id,label])=>{
        const installed=status.engines[id];
        const phase=pendingService?.id===id?(pendingService.enabled?'starting':'stopping'):installed?.state;
        return <article className="engine" key={id} aria-label={label}>
          <div className="section-head"><strong>{label}</strong><span className="service-state" data-running={phase==='running'}>{phase?engineState[phase]:packages.some(item=>item.engine===id&&item.cached)?'已导入 · 待启用':'未安装'}</span></div>
          {installed&&<><span className="muted">{installed.voice}{id==='sovits'&&installed.training?' · 含训练组件':''}</span>
            <div className="actions"><button onClick={()=>void control(id,installed.state!=='running')}
              disabled={!available||working||previewing||!!pendingService||!!activating||phase==='starting'||phase==='stopping'}>
              {phase==='running'?'关闭':'启动'} {label}
            </button></div></>}
          {packageActions(id)}
        </article>;
      })}
        <article className="engine" aria-label="FunASR">
          <div className="section-head"><strong>FunASR</strong><span className="service-state">{status.asr_installed?'可用':packages.some(item=>item.engine==='funasr'&&item.cached)?'已导入 · 待启用':'未安装'}</span></div>
          <span className="muted">中文语音识别 · CPU 离线</span>
          {packageActions('funasr')}
        </article>
      </div>
      {status.job&&<div className="job" role="status"><strong>{status.job.kind==='train'?'音色训练':'语音包导入'} · {status.job.phase}</strong>
        <progress max={100} value={status.job.progress} aria-label="语音任务进度"/>
        {status.job.message&&<p className="problem">{status.job.message}</p>}
        {status.job.state==='running'&&<button className="secondary" onClick={()=>void api('/tts/cancel','POST').catch(error=>report(error.message))}>取消任务</button>}
      </div>}
    </section>
    <section className="panel">
      <div className="section-head"><h2>试听</h2><span className="muted">{role.persona.identity.name}</span></div>
      <div className="form-grid"><label>合成引擎<select value={engine} onChange={event=>setEngine(event.target.value as VoiceEngine)}>
        {Object.entries(voiceEngines).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>{engine==='edge'&&<label>试听音色<select value={edgeName} onChange={event=>setEdgeName(event.target.value)}>
        {Object.entries(edgeVoices).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>}</div>
      <label>试听台词<input maxLength={800} value={line} onChange={event=>setLine(event.target.value)}/></label>
      <div className="actions"><button disabled={!available||previewing||!!pendingService||!!activating||!line.trim()} onClick={()=>void listen()}><Play size={15}/>{previewing?'正在生成':'试听音色'}</button></div>
      {preview&&<audio ref={player} controls src={preview} aria-label="试听播放"/>}
    </section>
    <section className="panel">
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
        <button className="secondary" onClick={()=>void onApply(latest).catch(error=>report(error.message))}>应用到当前角色</button></div>}
      {status.voices.length>0&&<ul className="trained-list">{status.voices.map(voice=><li key={voice.id}><span>{voice.name}</span>
        <button className="secondary" onClick={()=>listenTrained(voice.id)}>试听</button>
        <button className="secondary" onClick={()=>void onApply(voice.id).catch(error=>report(error.message))}>应用</button></li>)}</ul>}
    </section>
  </div>;
}
