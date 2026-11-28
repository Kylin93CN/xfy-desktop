import {useCallback,useEffect,useRef,useState,useMemo} from "react";
import {invoke,isTauri} from "@tauri-apps/api/core";
import {Mic} from "lucide-react";

const consentKey='xfy-microphone-consent';

async function setNativeConsent(allowed:boolean){
  if(isTauri())await invoke('set_mic_permission',{allowed});
}

async function savedConsent():Promise<boolean|null>{
  const native=isTauri()?await invoke<boolean|null>('get_mic_permission'):null;
  if(native!==null)return native;
  const stored=localStorage.getItem(consentKey);
  const saved=stored==='granted'?true:stored==='declined'?false:null;
  if(saved!==null)await setNativeConsent(saved);
  return saved;
}

export function useMicrophoneAccess(report:(message:string)=>void) {
  const [choice,setChoice]=useState<boolean|null>(null);
  const allowed=choice===true;
  const [ready,setReady]=useState(false);
  const [asking,setAsking]=useState(false);
  const response=useRef<((answer:boolean)=>void)|null>(null);
  const pending=useRef<Promise<boolean>|null>(null);
  useEffect(()=>{
    void savedConsent().then(setChoice).catch(()=>report('小肥鱼无法读取麦克风选择。')).finally(()=>setReady(true));
  },[report]);

  const request=useCallback(()=>{
    if(allowed)return Promise.resolve(true);
    if(!pending.current){
      pending.current=new Promise(resolve=>{response.current=resolve;});
      setAsking(true);
    }
    return pending.current;
  },[allowed]);

  const answer=useCallback(async (granted:boolean)=>{
    let accepted=granted;
    try{
      await setNativeConsent(granted);
      if(!isTauri())localStorage.setItem(consentKey,granted?'granted':'declined');
      setChoice(granted);
    }catch{
      accepted=false;
      report('小肥鱼无法设置麦克风权限。');
    }finally{
      response.current?.(accepted);
      response.current=null;
      pending.current=null;
      setAsking(false);
    }
  },[report]);

  const decided=choice!==null;
  return useMemo(()=>({ready,allowed,decided,asking,request,answer}),[ready,allowed,decided,asking,request,answer]);
}

export function MicrophoneDialog({open,answer}:{open:boolean;answer:(allowed:boolean)=>Promise<void>}) {
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    if(open&&!dialog.current?.open)dialog.current?.showModal();
    if(!open&&dialog.current?.open)dialog.current?.close();
  },[open]);
  return <dialog ref={dialog} className="permission-dialog" aria-labelledby="microphone-title" aria-describedby="microphone-description"
    onCancel={event=>{event.preventDefault();void answer(false);}}>
    <span className="permission-icon"><Mic size={22}/></span>
    <h2 id="microphone-title">允许小肥鱼使用麦克风？</h2>
    <p id="microphone-description">麦克风用于语音唤醒、语音对话和录制音色。你可以随时在控制台关闭监听。</p>
    <div className="actions"><button autoFocus onClick={()=>void answer(false)}>暂不开启</button>
      <button className="primary" onClick={()=>void answer(true)}>允许</button></div>
  </dialog>;
}
