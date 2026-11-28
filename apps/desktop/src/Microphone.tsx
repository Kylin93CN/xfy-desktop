import {useEffect,useRef,useState} from "react";
import {api} from "./api";
import type {Settings} from "./types";
import worklet from "./voice-capture.worklet.js?url&no-inline";

export default function Microphone({enabled,busy,settings,report}:{enabled:boolean;busy:boolean;settings:Settings;report:(message:string)=>void}) {
  const now=useRef({busy,settings,report});now.current={busy,settings,report};
  const [phase,setPhase]=useState("关闭");
  useEffect(()=>{
    if(!enabled){setPhase("关闭");return;}
    let closed=false,stream:MediaStream|undefined,context:AudioContext|undefined;
    let buffered:Float32Array[]=[],pre:Float32Array[]=[],quiet=0,speech=0,working=false;
    let calibration=0,noise=0;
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
        setPhase("准备识别模型");
        await api('/asr/prepare','POST');
        if(closed)return;
        stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:false}});
        if(closed){stream.getTracks().forEach(track=>track.stop());return;}
        context=new AudioContext({sampleRate:16000});
        await context.audioWorklet.addModule(worklet);
        if(closed)return;
        const capture=new AudioWorkletNode(context,'xiaofeiyu-voice-frames');
        context.createMediaStreamSource(stream).connect(capture);
        capture.connect(context.destination);
        setPhase("校准底噪");
        capture.port.onmessage=event=>{
          if(closed)return;
          if(now.current.busy||working){buffered=[];pre=[];quiet=0;speech=0;return;}
          const frame=new Float32Array(event.data);
          const level=Math.sqrt(frame.reduce((sum,value)=>sum+value*value,0)/frame.length);
          if(calibration<10){noise+=Math.min(level,.04);calibration++;if(calibration===10)setPhase("监听中");return;}
          const above=level>=Math.max(now.current.settings.threshold,noise*1.8/10);
          if(!buffered.length&&!above){pre=[...pre.slice(-2),frame];return;}
          if(!buffered.length)buffered=[...pre];
          buffered.push(frame);
          if(above){speech++;quiet=0;}else quiet++;
          if((quiet>=Math.ceil(now.current.settings.silence_seconds*10)||buffered.length>=140)){
            if(speech>=3)void send();else{buffered=[];quiet=0;speech=0;}
          }
        };
        await context.resume();
      }catch(error){if(!closed){now.current.report((error as Error).message);setPhase("未就绪");}}
    }
    void start();
    return ()=>{closed=true;stream?.getTracks().forEach(track=>track.stop());if(context?.state!=="closed")void context?.close().catch(()=>{});};
  },[enabled,settings.asr_backend,settings.asr_root,settings.whisper_path]);
  return <span className="status-chip" data-active={enabled&&phase!=="未就绪"}>麦克风 · {phase}</span>;
}
