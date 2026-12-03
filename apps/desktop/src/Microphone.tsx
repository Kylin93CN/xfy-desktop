import {useEffect,useRef,useState} from "react";
import {ChevronRight} from "lucide-react";
import {api} from "./api";
import type {Settings} from "./types";
import worklet from "./voice-capture.worklet.js?url&no-inline";
import reasons from "../../../services/diagnostic_reasons.json";

const microphoneStatus = {MIC_DENIED:"麦克风权限受限", MIC_MISSING:"找不到麦克风", MIC_BUSY:"麦克风无法打开", MIC_CAPTURE:"音频初始化失败"};

export default function Microphone({enabled,installed,busy,settings,proactive,awake,report,onInstall}:{enabled:boolean;installed:boolean;busy:boolean;settings:Settings;proactive:boolean;awake?:string;report:(message:string)=>void;onInstall:()=>void}) {
  const now=useRef({busy,settings,proactive,report});now.current={busy,settings,proactive,report};
  const meter=useRef<HTMLSpanElement>(null);
  const [phase,setPhase]=useState("关闭"),[failure,setFailure]=useState("");
  useEffect(()=>{
    setFailure("");
    if(!enabled){setPhase("关闭");meter.current?.style.setProperty('--volume','0');return;}
    let closed=false,stream:MediaStream|undefined,context:AudioContext|undefined;
    let buffered:Float32Array[]=[],pre:Float32Array[]=[],quiet=0,speech=0,working=false;
    let ready=false,noise=.002,lastActivity=-Infinity;
    const clearMeter=()=>meter.current?.style.setProperty('--volume','0');
    async function send() {
      const fragments=buffered;buffered=[];speech=0;quiet=0;working=true;
      const samples=new Float32Array(fragments.length*1600);
      fragments.forEach((part,index)=>samples.set(part,index*1600));
      try {
        const response=await fetch('/v1/asr',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Pet-Client':'desktop'},body:samples.buffer});
        if(!response.ok)throw new Error((await response.json()).message||'本地识别未完成。');
      } catch(error) {if(!closed)now.current.report((error as Error).message);}
      finally {working=false;}
    }
    async function start() {
      let preparing=false;
      try {
        setPhase("打开麦克风");
        stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:false}});
        if(closed){stream.getTracks().forEach(track=>track.stop());return;}
        const [track]=stream.getAudioTracks();
        track.addEventListener('mute',clearMeter);
        track.addEventListener('ended',clearMeter);
        const rate=track.getSettings().sampleRate;
        context=new AudioContext(rate?{sampleRate:rate}:{});
        await context.audioWorklet.addModule(worklet);
        if(closed)return;
        const capture=new AudioWorkletNode(context,'xiaofeiyu-voice-frames');
        context.createMediaStreamSource(stream).connect(capture);
        capture.connect(context.destination);
        capture.port.onmessage=event=>{
          if(closed||track.muted||track.readyState==='ended')return;
          const frame=new Float32Array(event.data);
          const level=Math.sqrt(frame.reduce((sum,value)=>sum+value*value,0)/frame.length);
          const sensitivity=now.current.settings.threshold;
          const gate=Math.min(sensitivity*1.45,Math.max(sensitivity*.65,noise*2.7+.002));
          if(!buffered.length&&level<gate)noise=noise*.92+level*.08;
          const floor=Math.max(gate,noise*3,.005);
          const volume=level<=floor?0:Math.min(1,.15+20*Math.log10(level/floor)/24);
          meter.current?.style.setProperty('--volume',volume.toFixed(3));
          if(!ready||now.current.busy||working){buffered=[];pre=[];quiet=0;speech=0;return;}
          const above=level>=gate*(buffered.length?.76:1);
          if(!buffered.length&&!above){
            pre=[...pre.slice(-2),frame];
            return;
          }
          if(!buffered.length)buffered=[...pre];
          buffered.push(frame);
          if(above){speech++;quiet=0;}else quiet++;
          const time=performance.now();
          if(now.current.proactive&&above&&speech>=2&&time-lastActivity>=1500){
            lastActivity=time;
            void api('/asr/activity','POST').catch(()=>{});
          }
          if((quiet>=Math.ceil(now.current.settings.silence_seconds*10)||buffered.length>=140)){
            if(speech>=2)void send();else{buffered=[];quiet=0;speech=0;}
          }
        };
        await context.resume();
        if(closed)return;
        if(!installed){setPhase("等待安装 FunASR");return;}
        setPhase("准备识别模型");
        preparing=true;
        await api('/asr/prepare','POST');
        if(!closed){ready=true;setPhase("监听中");}
      }catch(error){
        if(closed)return;
        const name=(error as Error).name;
        const code=stream?"MIC_CAPTURE":["NotAllowedError","SecurityError"].includes(name)?"MIC_DENIED"
          :["NotFoundError","OverconstrainedError"].includes(name)?"MIC_MISSING":name==="NotReadableError"?"MIC_BUSY":"MIC_CAPTURE";
        const issue=reasons[code];
        const message=preparing?(error as Error).message:issue.summary+issue.hint;
        if(!preparing)void api('/support/microphone','POST',{code}).catch(()=>{});
        setFailure(message);
        setPhase(preparing?"FunASR 启动失败":microphoneStatus[code]);
        now.current.report(message);
        clearMeter();
        stream?.getTracks().forEach(track=>track.stop());
        if(context&&context.state!=="closed")void context.close().catch(()=>{});
      }
    }
    void start();
    return ()=>{closed=true;clearMeter();stream?.getTracks().forEach(track=>track.stop());if(context?.state!=="closed")void context?.close().catch(()=>{});};
  },[enabled,installed]);
  const bars=<span className="mic-wave" aria-hidden="true" ref={meter}>{Array.from({length:7},(_,index)=><i key={index}/>)}</span>;
  if(!installed)return <button className="status-chip asr-install" type="button" onClick={onInstall} title="前往安装 FunASR"
    aria-label="FunASR 未安装，前往安装">{bars}<span>FunASR 未安装</span><ChevronRight size={13} aria-hidden="true"/></button>;
  return <span className="status-chip" data-active={enabled&&!failure} title={failure||"麦克风输入声量"}>
    {bars}
    <span>{enabled&&awake&&!failure?`已唤醒 · ${awake}`:phase}</span>
  </span>;
}
