export async function api<T=any>(path:string, method='GET', body?:unknown):Promise<T> {
  const form=body instanceof FormData;
  const r=await fetch('/v1'+path,{method,credentials:'same-origin',headers:form?{'X-Pet-Client':'desktop'}:{'Content-Type':'application/json','X-Pet-Client':'desktop'},body:form||body instanceof Blob?body:body===undefined?undefined:JSON.stringify(body)});
  const data=await r.json();
  if(!r.ok) throw new Error(data.message|| (typeof data.detail==='string'?data.detail:Array.isArray(data.detail)&&data.detail[0]?.msg?String(data.detail[0].msg).replace(/^Value error, /,''):'操作未成功，请检查输入。'));
  return data;
}
