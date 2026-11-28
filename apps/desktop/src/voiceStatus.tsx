import {useCallback,useEffect,useRef,useState} from 'react';
import {Check} from 'lucide-react';
import {api} from './api';
import type {VoiceJob,VoiceStatus} from './types';

export const engineNames={breeze:'Breeze TTS 2',sovits:'GPT-SoVITS V2',funasr:'FunASR'};
export const emptyVoiceStatus:VoiceStatus={engines:{},voices:[],job:null,running:null,asr_installed:false,packages:[]};
const jobState={done:'已完成',cancelled:'已取消',error:'失败'};

export function useVoiceStatus(connected=true){
  const [status,setStatus]=useState<VoiceStatus>();
  const [statusError,setStatusError]=useState('');
  const request=useRef(0);
  const refresh=useCallback(async()=>{
    const id=++request.current;
    try{
      const value=await api<VoiceStatus>('/tts/status');
      if(id===request.current){setStatus(value);setStatusError('');}
    }catch(error){if(id===request.current)setStatusError((error as Error).message);}
  },[]);
  useEffect(()=>{
    if(!connected)return;
    let active=true,timer:number;
    async function poll(){
      await refresh();
      if(active)timer=window.setTimeout(poll,1000);
    }
    void poll();
    return ()=>{active=false;request.current++;window.clearTimeout(timer);};
  },[connected,refresh]);
  return {status,statusError,refresh};
}

export function VoiceJobProgress({job,report}:{job:VoiceJob;report:(message:string)=>void}){
  return <div className="job" data-state={job.state}>
    <div className="section-head">
      <strong role={job.state==='error'?'alert':'status'}>{job.state==='done'&&<Check size={16} aria-hidden="true"/>}
        {job.kind==='train'?'音色训练':job.engine?`${engineNames[job.engine]} 导入`:'语音包导入'} · {job.state==='running'?job.phase:jobState[job.state]}</strong>
      {job.state==='running'&&<div className="actions"><small>{job.progress}%</small>
        <button className="secondary" onClick={()=>void api('/tts/cancel','POST').catch(error=>report(error.message))}>取消任务</button></div>}
    </div>
    {job.state==='running'&&<progress max={100} value={job.progress} aria-label="语音任务进度"/>}
    {job.message&&<p className="problem">{job.message}</p>}
    {job.warning&&<p className="voice-warning">{job.warning}</p>}
  </div>;
}
