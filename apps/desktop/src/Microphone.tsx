import {useEffect,useRef,useState} from "react";
import {api} from "./api";
import type {Settings} from "./types";
import worklet from "./voice-capture.worklet.js?url&no-inline";

export default function Microphone({enabled,busy,settings,awake,report}:{enabled:boolean;busy:boolean;settings:Settings;awake?:string;report:(message:string)=>void}) {
  const now=useRef({busy,settings,report});now.current={busy,settings,report};
  const meter=useRef<HTMLSpanElement>(null);
  const [phase,setPhase]=useState("关闭");
  useEffect(()=>{
    if(!enabled){setPhase("关闭");meter.current?.style.setProperty('--volume','0');return;}
    let closed=false,stream:MediaStream|undefined,context:AudioContext|undefined;
    let buffered:Float32Array[]=[],pre:Float32Array[]=[],quiet=0,speech=0,working=false;
    let ready=false,noise=.002;
    const clearMeter=()=>meter.current?.style.setProperty('--volume','0');
    async function send() {
      const fragments=buffered;buffered=[];speech=0;quiet=0;working=true;
      const samples=new Float32Array(fragments.length*1600);
      fragments.forEach((part,index)=>samples.set(part,index*1600));
      setPhase("识别中");
      try {
        const response=await fetch('/v1/asr',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Pet-Client':'desktop'},body:samples.buffer});
        if(!response.ok)throw new Error((await response.json()).message||'本地识别未完成。');
      } catch(error) {if(!closed)now.current.report((error as Error).message);}
      finally {working=false;if(!closed)setPhase("监听中");}
    }
    async function start() {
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
          if((quiet>=Math.ceil(now.current.settings.silence_seconds*10)||buffered.length>=140)){
            if(speech>=2)void send();else{buffered=[];quiet=0;speech=0;}
          }
        };
        await context.resume();
        if(closed)return;
        setPhase("准备识别模型");
        await api('/asr/prepare','POST');
        if(!closed){ready=true;setPhase("监听中");}
      }catch(error){if(!closed){now.current.report((error as Error).message);setPhase("未就绪");}}
    }
    void start();
    return ()=>{closed=true;clearMeter();stream?.getTracks().forEach(track=>track.stop());if(context?.state!=="closed")void context?.close().catch(()=>{});};
  },[enabled,settings.asr_backend,settings.asr_root,settings.whisper_path]);
  return <span className="status-chip" data-active={enabled&&phase!=="未就绪"} title="麦克风输入声量">
    <span className="mic-wave" aria-hidden="true" ref={meter}>{Array.from({length:7},(_,index)=><i key={index}/>)}</span>
    <span>{enabled&&awake?`已唤醒 · ${awake}`:phase}</span>
  </span>;
}
