import {useEffect,useRef,useState} from "react";
import {Mic,Play,Square} from "lucide-react";
import {api} from "./api";
import {edgeVoices,isSystemVoice,voiceEngines,type Role,type VoiceEngine} from "./types";

import {emptyVoiceStatus,useVoiceStatus,VoiceJobProgress} from "./voiceStatus";

export default function VoiceCenter({role,localVoice,target,onInstall,onRecording,onApply,report,requestMicrophone}:{role:Role;localVoice:boolean;target?:'sovits'|'training';onInstall:()=>void;onRecording:(recording:boolean)=>void;requestMicrophone:()=>Promise<boolean>;
  onApply:(voice:string)=>Promise<void>;report:(message:string,error?:boolean)=>void}) {
  const {status:loaded,refresh}=useVoiceStatus();
  const status=loaded??emptyVoiceStatus;
  const [working,setWorking]=useState(false),[previewing,setPreviewing]=useState(false);
  const [preview,setPreview]=useState(""),[engine,setEngine]=useState<VoiceEngine>(target==='sovits'&&localVoice?'gpt_sovits':localVoice||isSystemVoice(role.voice.provider)?role.voice.provider:'edge'),[line,setLine]=useState("你好，我是陪在你身边的小肥鱼。");
  const [edgeName,setEdgeName]=useState(role.voice.edge_name);
  const [sovitsVoice,setSovitsVoice]=useState(role.voice.custom_id),[applying,setApplying]=useState(false);
  const [file,setFile]=useState<File|null>(null),[name,setName]=useState(""),[transcript,setTranscript]=useState(""),[recording,setRecording]=useState(false);
  const recorder=useRef<MediaRecorder|null>(null),track=useRef<MediaStream|null>(null),recordTimer=useRef<number|undefined>(undefined);
  const recordingRequest=useRef(0);
  const player=useRef<HTMLAudioElement>(null),objectUrl=useRef("");
  const previewEngine=useRef<HTMLSelectElement>(null);
  const trainingPanel=useRef<HTMLElement>(null);
  const {job}=status;
  const available=job?.state!=="running";
  const trainReady=Boolean(status.engines.breeze&&status.engines.sovits?.training);
  const latest=job?.kind==="train"&&job.state==="done"?job.result?.id:undefined;
  const selectedSovitsVoice=status.voices.some(item=>item.id===sovitsVoice)?sovitsVoice:'';
  const currentSovitsVoice=role.voice.provider==='gpt_sovits'&&role.voice.custom_id===selectedSovitsVoice;
  const engineMissing=(engine==='gpt_sovits'&&!status.engines.sovits);
  useEffect(()=>{
    if(target==='sovits')previewEngine.current?.focus();
    if(target==='training'){
      trainingPanel.current?.focus({preventScroll:true});
      trainingPanel.current?.scrollIntoView({block:'start'});
    }
  },[target]);
  useEffect(()=>()=>{
    recordingRequest.current++;
    window.clearTimeout(recordTimer.current);track.current?.getTracks().forEach(item=>item.stop());
    if(objectUrl.current)URL.revokeObjectURL(objectUrl.current);
    onRecording(false);
  },[onRecording]);
  useEffect(()=>{if(preview)void player.current?.play().catch(()=>{});},[preview]);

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

  async function applySovitsVoice(id:string){
    setApplying(true);
    try{await onApply(id);setSovitsVoice(id);}
    catch(error){report((error as Error).message);}
    finally{setApplying(false);}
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
      await api('/tts/train','POST',body);
      await refresh();
    }catch(error){report((error as Error).message);}finally{setWorking(false);}
  }

  return <div className="stack">
    {job?.kind==='train'&&<VoiceJobProgress job={job} report={report}/>}
    <section className="panel">
      <div className="section-head"><h2>试听 · {role.persona.identity.name}</h2><button type="button" className="secondary" onClick={onInstall}>管理语音安装</button></div>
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
      <div className="actions"><button disabled={!available||previewing||!line.trim()||engineMissing}
        onClick={()=>void listen()}><Play size={15}/>{previewing?'正在生成':'试听音色'}</button>
        {engine==='gpt_sovits'&&<button type="button" disabled={engineMissing||applying||currentSovitsVoice}
          onClick={()=>void applySovitsVoice(selectedSovitsVoice)}>{currentSovitsVoice?'当前角色正在使用':applying?'正在应用…':'应用到当前角色'}</button>}
      </div>
      {preview&&<audio ref={player} controls src={preview} aria-label="试听播放"/>}
    </section>
    {localVoice&&<section className="panel voice-training-panel" ref={trainingPanel} tabIndex={-1}>
      <div className="section-head"><h2>一键训练 GPT-SoVITS</h2></div>
      <p className="muted">准备 3–10 秒的单人录音和对应逐字稿。Breeze 在本机生成素材，再训练 GPT-SoVITS。生成的音色遵循 Breeze 非商业许可。</p>
      {!trainReady&&<p className="muted">训练需要导入 Breeze TTS 2 和含训练组件的 GPT-SoVITS ZIP。</p>}
      <div className="form-grid"><label>音色名称<input value={name} maxLength={60} placeholder="我的音色" onChange={event=>setName(event.target.value)}/></label>
        <label>已有录音<input type="file" aria-label="已有录音" accept="audio/*,.wav,.webm,.m4a,.mp3,.flac" disabled={recording||!available}
          onChange={event=>setFile(event.target.files?.[0]??null)}/></label></div>
      <div className="actions"><button className="secondary" disabled={!available} onClick={()=>void record()}>{recording?<Square size={16}/>:<Mic size={16}/>} {recording?'停止录音':'录制参考音频'}</button>
        <span className="muted">{recording?'录音中，约 10 秒自动停止':file?.name}</span></div>
      <label>对应逐字稿<textarea maxLength={500} rows={3} value={transcript} onChange={event=>setTranscript(event.target.value)}/></label>
      <div className="actions"><button disabled={!trainReady||!available||working||recording||!file||!transcript.trim()}
        onClick={()=>void train()}>开始训练</button></div>
      {latest&&<div className="trained"><audio controls src={`/v1/tts/voices/${latest}/preview`} aria-label="训练结果试听"/>
        <button className="secondary" disabled={applying} onClick={()=>void applySovitsVoice(latest)}>应用训练音色</button></div>}
      {status.voices.length>0&&<ul className="trained-list">{status.voices.map(voice=><li key={voice.id}><span>{voice.name}</span>
        <button className="secondary" onClick={()=>listenTrained(voice.id)}>试听</button>
        <button className="secondary" disabled={applying} onClick={()=>void applySovitsVoice(voice.id)}>应用</button></li>)}</ul>}
    </section>}
  </div>;
}
