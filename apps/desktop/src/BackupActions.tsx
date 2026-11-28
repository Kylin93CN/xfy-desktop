import {useRef,useState} from "react";
import {Download,Upload} from "lucide-react";
import {api} from "./api";

export default function BackupActions({path,label,target,report}:{
  path:string;label:string;target?:string;report:(message:string,error?:boolean)=>void;
}){
  const picker=useRef<HTMLInputElement>(null);
  const [importing,setImporting]=useState(false);
  const importLabel=target?`将${label}导入到${target}`:`导入${label}`;

  async function restore(file:File){
    if(file.size>64*1024*1024){report('备份文件超过 64 MB。');return;}
    setImporting(true);
    try{
      const {added,skipped}=await api<{added:number;skipped:number}>(path,'POST',file);
      const destination=target?`到「${target}」`:'至记忆图谱';
      report(`已导入 ${added} 条记录${destination}${skipped?`，跳过 ${skipped} 条`:''}。`,false);
    }catch(error){report((error as Error).message);}
    finally{setImporting(false);}
  }

  return <div className="backup-actions" role="group" aria-label={`${label}备份`}>
    <input ref={picker} type="file" accept=".json,application/json" hidden onChange={event=>{
      const file=event.currentTarget.files?.[0];
      event.currentTarget.value='';
      if(file)void restore(file);
    }}/>
    <button type="button" aria-label={importLabel} title={importLabel} disabled={importing} onClick={()=>picker.current?.click()}>
      <Upload size={15} aria-hidden="true"/>{importing?'正在导入…':'导入'}
    </button>
    <a className="backup-export" href={`/v1${path}`} download aria-label={`导出${label}`} title={`导出${label}`}>
      <Download size={15} aria-hidden="true"/>导出
    </a>
  </div>;
}
