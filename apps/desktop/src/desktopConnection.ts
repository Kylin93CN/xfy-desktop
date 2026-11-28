import {useEffect,useRef} from "react";
import {api} from "./api";

export function useDesktopConnection(onEvent:(event:{type:string;payload:any})=>void,onConnection:(ready:boolean)=>void,role?:string) {
  const handlers=useRef({onEvent,onConnection});
  handlers.current={onEvent,onConnection};
  useEffect(()=>{
    let closed=false,socket:WebSocket|undefined,retry:number|undefined;
    const failed=()=>{
      if(closed)return;
      handlers.current.onConnection(false);
      retry=window.setTimeout(connect,1000);
    };
    async function connect() {
      try {
        await api('/session');
        if(closed)return;
        const url=new URL('/v1/events',location.href);url.protocol=location.protocol==='https:'?'wss:':'ws:';
        if(role)url.searchParams.set('role_id',role);
        socket=new WebSocket(url);
        socket.onopen=()=>handlers.current.onConnection(true);
        socket.onmessage=event=>{
          const value=JSON.parse(event.data);
          handlers.current.onEvent(value);
        };
        socket.onclose=failed;
      }catch {failed();}
    }
    void connect();
    return ()=>{closed=true;window.clearTimeout(retry);if(socket){socket.onclose=null;socket.close();}};
  },[role]);
}
