import {useRef,useState,type ReactNode} from 'react';
import {Fish} from 'lucide-react';
import {api} from './api';

export function RoleAvatar({id,src,fallback}:{id:string;src?:string|null;fallback:ReactNode}){
  const [failed,setFailed]=useState<string>();
  if(src&&src!==failed)return <img src={src} alt="" data-custom onError={()=>setFailed(src)}/>;
  return id==='default'?<img src="/app-icon.png" alt=""/>:fallback;
}

export async function avatarImage(file:File):Promise<Blob>{
  if(!/\.(png|jpe?g|webp)$/i.test(file.name)||file.size>8*1024*1024){
    throw new Error('请选择 8 MB 以内的 PNG、JPG 或 WebP 图片。');
  }
  const image=await createImageBitmap(file).catch(()=>{throw new Error('无法读取图片，请重新选择。');});
  try{
    const side=Math.min(image.width,image.height);
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=192;
    const context=canvas.getContext('2d');
    if(!context)throw new Error('无法生成头像，请重新选择。');
    context.drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,192,192);
    return await new Promise((resolve,reject)=>canvas.toBlob(blob=>{
      if(blob)resolve(blob);else reject(new Error('无法生成头像，请重新选择。'));
    },'image/png'));
  }finally{image.close();}
}

export function RoleAvatarEditor({id,src,report,onSaved}:{id:string;src?:string;report:(message:string,error?:boolean)=>void;onSaved?:()=>void}){
  const input=useRef<HTMLInputElement>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');

  async function change(file?:File){
    setBusy(true);setError('');
    const path=`/roles/${encodeURIComponent(id)}/avatar`;
    try{
      if(file){
        const form=new FormData();
        form.append('file',await avatarImage(file),'avatar.png');
        await api(path,'POST',form);
      }else await api(path,'DELETE');
      report(file?'头像已更换。':'已恢复默认头像。',false);
      onSaved?.();
    }catch(problem){setError((problem as Error).message);}
    finally{setBusy(false);}
  }

  return <div className="stack">
    <div className="role-avatar-editor">
      <span className="role-avatar"><RoleAvatar id={id} src={src} fallback={<Fish size={24}/>}/></span>
      <div className="actions" aria-label="角色头像">
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" aria-label="选择角色头像" hidden
          onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void change(file);}}/>
        <button type="button" aria-busy={busy} disabled={busy} onClick={()=>input.current?.click()}>{busy?'正在处理头像…':'更换头像'}</button>
        {src&&<button type="button" disabled={busy} onClick={()=>void change()}>恢复默认头像</button>}
      </div>
    </div>
    {error&&<p className="problem" role="alert">{error}</p>}
  </div>;
}
