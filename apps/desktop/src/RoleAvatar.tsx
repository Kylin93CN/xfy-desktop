import {useState,type ReactNode} from 'react';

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
