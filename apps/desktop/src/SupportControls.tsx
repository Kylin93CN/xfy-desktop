import {useRef,useState} from "react";
import {invoke,isTauri} from "@tauri-apps/api/core";
import {ExternalLink,RefreshCw,Upload} from "lucide-react";
import {api} from "./api";

type Update={current:string;latest:string;available:boolean;notes:string;url:string|null};
type DiagnosticReason={code:string;component:string;stage:string;summary:string;hint:string};
type Preview={report:Record<string,unknown>;reasons?:DiagnosticReason[];upload_available:boolean};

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
  const [error,setError]=useState(''),[receipt,setReceipt]=useState('');

  async function inspect(){
    setError('');setReceipt('');setPreview(undefined);setLoading(true);
    dialog.current?.showModal();
    try{setPreview(await api<Preview>('/support/diagnostics'));}
    catch(problem){setError((problem as Error).message);}
    finally{setLoading(false);}
  }
  async function upload(){
    if(!preview)return;
    setError('');setUploading(true);
    try{setReceipt((await api<{id:string}>('/support/diagnostics','POST',preview.report)).id);}
    catch(problem){setError((problem as Error).message);}
    finally{setUploading(false);}
  }

  return <>
    <button type="button" onClick={()=>void inspect()}><Upload size={15}/>上传诊断日志</button>
    <dialog ref={dialog} className="permission-dialog diagnostics-dialog" aria-labelledby="diagnostics-title"
      onCancel={event=>{if(uploading)event.preventDefault();}}>
      <div className="stack"><h2 id="diagnostics-title">上传诊断日志</h2>
        <p className="muted">确认后上传版本、组件状态和脱敏的错误分类。原始日志、对话及录音保存在本机。</p>
        {loading&&<p role="status">正在读取诊断信息…</p>}
        {Boolean(preview?.reasons?.length)&&<ul aria-label="最近错误原因">{preview?.reasons?.map(item=>
          <li key={`${item.component}:${item.code}`}><strong>{item.component} · {item.stage}</strong><div>{item.summary}{item.hint}</div></li>)}</ul>}
        {preview&&<details><summary>查看将要上传的数据</summary><textarea readOnly aria-label="将要上传的诊断内容" rows={8} value={JSON.stringify(preview.report,null,2)}/></details>}
        {preview&&!preview.upload_available&&<p className="muted">云端日志接收地址尚未启用。</p>}
        {error&&<p className="problem" role="alert">{error}</p>}
        {receipt&&<p role="status">已上传。回执编号 {receipt}</p>}
        <div className="actions"><button autoFocus type="button" disabled={uploading} onClick={()=>dialog.current?.close()}>{receipt?'关闭':'取消'}</button>
          {!receipt&&<button type="button" className="primary" disabled={loading||uploading||!preview?.upload_available}
            onClick={()=>void upload()}>{uploading?'正在上传…':'确认上传'}</button>}</div>
      </div>
    </dialog>
  </>;
}
