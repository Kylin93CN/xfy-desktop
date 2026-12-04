import {useRef,useState} from "react";
import {invoke,isTauri} from "@tauri-apps/api/core";
import {ExternalLink,Paperclip,RefreshCw,Upload,X} from "lucide-react";
import {api} from "./api";

type Update={current:string;latest:string;available:boolean;notes:string;url:string|null};
type DiagnosticReason={code:string;component:string;stage:string;summary:string;hint:string};
type LogFile={name:string;bytes:number;content:string;label:string;excerpt?:boolean};
type SelectedLog=LogFile&{key:number;selected:boolean;manual?:boolean};
type Preview={report:Record<string,unknown>;reasons?:DiagnosticReason[];attachments?:LogFile[];upload_available:boolean};
const maxLogs=4;
const maxLogBytes=1024*1024;
const logExtension=/\.(log|txt|out|err|jsonl?)$/i;

function logText(content:string){
  const bytes=Uint8Array.from(atob(content),character=>character.charCodeAt(0));
  const encoding=bytes[0]===0xff&&bytes[1]===0xfe?'utf-16le':bytes[0]===0xfe&&bytes[1]===0xff?'utf-16be':'utf-8';
  return new TextDecoder(encoding).decode(bytes);
}

export function UpdateCheck({currentVersion}:{currentVersion:string|null}){
  const [checking,setChecking]=useState(false),[result,setResult]=useState<Update>();
  const [error,setError]=useState('');
  async function check(){
    if(!currentVersion)return;
    setChecking(true);setError('');setResult(undefined);
    try{setResult(await api<Update>(`/support/update?current=${encodeURIComponent(currentVersion)}`));}
    catch(problem){setError((problem as Error).message);}
    finally{setChecking(false);}
  }
  function open(url:string){
    if(isTauri())void invoke('open_project_release',{url}).catch(problem=>setError(String(problem)));
    else window.open(url,'_blank','noopener,noreferrer');
  }
  return <div className="support-update">
    <button type="button" disabled={checking||!currentVersion} onClick={()=>void check()}><RefreshCw size={15}/>{checking?'正在检查…':'在线检查更新'}</button>
    {error&&<span className="voice-warning" role="alert">{error}</span>}
    {result&&<div className="support-update-result" role="status">
      <span>{result.available?`发现新版本 ${result.latest}`:result.latest===result.current?'已是线上最新版本':`本机版本高于线上版本 ${result.latest}`}</span>
      {result.available&&result.notes&&<p>{result.notes}</p>}
      {result.available&&result.url&&<button type="button" onClick={()=>open(result.url!)}><ExternalLink size={15}/>打开发布页</button>}
    </div>}
  </div>;
}

export function DiagnosticsUpload(){
  const dialog=useRef<HTMLDialogElement>(null);
  const [preview,setPreview]=useState<Preview>();
  const [loading,setLoading]=useState(false),[uploading,setUploading]=useState(false);
  const [reading,setReading]=useState(false),[logs,setLogs]=useState<SelectedLog[]>([]);
  const [error,setError]=useState(''),[receipt,setReceipt]=useState('');
  const nextKey=useRef(0);
  const selected=logs.filter(file=>file.selected);

  async function inspect(){
    setError('');setReceipt('');setPreview(undefined);setLogs([]);setLoading(true);
    dialog.current?.showModal();
    try{
      const data=await api<Preview>('/support/diagnostics');
      setPreview(data);
      setLogs((data.attachments??[]).map(file=>({...file,key:nextKey.current++,selected:true})));
    }
    catch(problem){setError((problem as Error).message);}
    finally{setLoading(false);}
  }
  async function upload(){
    if(!preview)return;
    setError('');setUploading(true);
    const attachments=selected.map(({name,content})=>({name,content}));
    const payload=attachments.length?{...preview.report,attachments}:preview.report;
    try{setReceipt((await api<{id:string}>('/support/diagnostics','POST',payload)).id);}
    catch(problem){setError((problem as Error).message);}
    finally{setUploading(false);}
  }

  async function selectFiles(files:File[]){
    if(!files.length)return;
    setError('');
    if(selected.length+files.length>maxLogs){setError('最多上传 4 个文件。请先取消勾选其他附件。');return;}
    if(files.some(file=>!logExtension.test(file.name)||file.name.length>116||!file.size||file.size>maxLogBytes)){
      setError('请选择日志或文本文件，每个文件须小于或等于 1 MB，且不能为空。');return;
    }
    setReading(true);
    try{
      const added=await Promise.all(files.map(async file=>{
        const bytes=new Uint8Array(await file.arrayBuffer());
        let binary='';
        for(let offset=0;offset<bytes.length;offset+=8192)binary+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
        return {name:file.name,bytes:file.size,content:btoa(binary),label:'手动选择',key:nextKey.current++,selected:true,manual:true};
      }));
      setLogs(current=>[...current.filter(file=>file.selected),...added]);
    }catch{setError('无法读取所选文件，请重新选择。');}
    finally{setReading(false);}
  }

  return <>
    <button type="button" onClick={()=>void inspect()}><Upload size={15}/>上传诊断日志</button>
    <dialog ref={dialog} className="permission-dialog diagnostics-dialog" aria-labelledby="diagnostics-title"
      onCancel={event=>{if(uploading||loading||reading)event.preventDefault();}}>
      <div className="stack"><h2 id="diagnostics-title">上传诊断日志</h2>
        <p className="muted">查看本次选中的日志。附件按预览内容原样上传，可以取消勾选或手动添加。</p>
        {loading&&<p role="status">正在读取诊断信息…</p>}
        {Boolean(preview?.reasons?.length)&&<ul aria-label="最近错误原因">{preview?.reasons?.map(item=>
          <li key={`${item.component}:${item.code}`}><strong>{item.component} · {item.stage}</strong><div>{item.summary}{item.hint}</div></li>)}</ul>}
        {preview&&<details><summary>查看将要上传的数据</summary><textarea readOnly aria-label="将要上传的诊断内容" rows={8} value={JSON.stringify(preview.report,null,2)}/></details>}
        {preview&&!receipt&&<fieldset className="diagnostic-files" disabled={uploading||reading}>
          <legend>日志附件</legend>
          {!logs.length&&<p className="muted">没有找到相关日志。可以手动选择。</p>}
          {logs.map((file,index)=><div className="diagnostic-file" key={file.key}>
            <label className="switch"><input type="checkbox" checked={file.selected} onChange={event=>{
              if(event.target.checked&&selected.length>=maxLogs){setError('最多上传 4 个文件。');return;}
              setError('');setLogs(items=>items.map(item=>item.key===file.key?{...item,selected:!item.selected}:item));
            }}/><span>{file.name}<small>{file.label} · {Math.ceil(file.bytes/1024)} KB{file.excerpt?' · 最近片段':''}</small></span></label>
            {file.manual&&<button type="button" className="diagnostic-remove" aria-label={`移除 ${file.name}`} onClick={()=>setLogs(items=>items.filter(item=>item.key!==file.key))}><X size={16}/></button>}
            <details className="diagnostic-preview" open={index===0}><summary>预览日志</summary><LogText file={file}/></details>
          </div>)}
          <label className="diagnostic-picker"><Paperclip size={15}/><span>手动选择文件</span>
            <input type="file" multiple accept=".log,.txt,.out,.err,.json,.jsonl" onChange={event=>{
              const files=Array.from(event.currentTarget.files??[]);event.currentTarget.value='';void selectFiles(files);
            }}/></label>
          <small className="muted">最多 4 个文件，每个不超过 1 MB</small>
        </fieldset>}
        {preview&&!preview.upload_available&&<p className="muted">云端日志接收地址尚未启用。</p>}
        {error&&<p className="problem" role="alert">{error}</p>}
        {receipt&&<p role="status">已上传。回执编号 {receipt}</p>}
        <div className="actions"><button autoFocus type="button" disabled={uploading||loading||reading} onClick={()=>dialog.current?.close()}>{receipt?'关闭':'取消'}</button>
          {!receipt&&<button type="button" className="primary" disabled={loading||uploading||reading||!preview?.upload_available}
            onClick={()=>void upload()}>{uploading?'正在上传…':selected.length?`确认上传（${selected.length} 个附件）`:'确认上传摘要'}</button>}</div>
      </div>
    </dialog>
  </>;
}

function LogText({file}:{file:LogFile}){
  const [text]=useState(()=>logText(file.content));
  return <textarea readOnly rows={9} aria-label={`${file.name} 日志内容`} value={text}/>;
}
