import {useEffect,useRef,useState} from "react";
import {Play,Square} from "lucide-react";
import {api} from "./api";
import type {Snapshot} from "./types";

export default function DuetConversation({state,defaultRole,report}:{state:Snapshot;defaultRole:string;report:(text:string,error?:boolean)=>void}){
  const session=state.duet;
  const [first,setFirst]=useState(session?.roles[0]??defaultRole);
  const [second,setSecond]=useState(session?.roles[1]??state.roles.find(role=>role.id!==defaultRole)?.id??'');
  const [topic,setTopic]=useState(session?.topic??'');
  const [rounds,setRounds]=useState(session?.rounds??3);
  const [requesting,setRequesting]=useState(false);
  const thread=useRef<HTMLDivElement>(null);
  const running=session?.status==='running';
  const locked=running||requesting;
  const name=(id:string|null|undefined)=>state.roles.find(role=>role.id===id)?.persona.identity.name;
  const count=session?.turns.length??0;
  useEffect(()=>{if(thread.current)thread.current.scrollTop=thread.current.scrollHeight;},[session?.id,count]);

  async function start(){
    setRequesting(true);
    try{await api('/chat/duet','POST',{roles:[first,second],topic:topic.trim(),rounds});}
    catch(error){report((error as Error).message);}
    finally{setRequesting(false);}
  }

  const status=running?`${name(session.speaker)??'正在准备'} · ${count}/${session.rounds*2} 句`
    :session?.status==='done'?`对话已完成 · ${count} 句`
    :session?.status==='stopped'?`对话已停止 · ${count} 句`
    :session?.status==='error'?`对话未完成 · 已生成 ${count} 句`:'';
  return <>
    <form className="stack" onSubmit={event=>{event.preventDefault();void start();}}>
      <div className="form-grid">
        <label>先发言的角色<select aria-label="先发言的角色" value={first} disabled={locked} onChange={event=>{
          const id=event.target.value;setFirst(id);if(id===second)setSecond(first);
        }}><option value="" disabled>选择角色</option>{state.roles.map(role=><option value={role.id} key={role.id}>{role.persona.identity.name}</option>)}</select></label>
        <label>第二位角色<select aria-label="第二位角色" value={second} disabled={locked} onChange={event=>setSecond(event.target.value)}>
          <option value="" disabled>选择角色</option>{state.roles.filter(role=>role.id!==first).map(role=><option value={role.id} key={role.id}>{role.persona.identity.name}</option>)}</select></label>
      </div>
      <label>话题<textarea value={topic} disabled={locked} placeholder="例如：周末适合宅家，还是出去玩？" rows={2} maxLength={800} required onChange={event=>setTopic(event.target.value)}/></label>
      <div className="duet-actions">
        <label>轮数<select aria-label="轮数" value={rounds} disabled={locked} onChange={event=>setRounds(Number(event.target.value))}>
          {[1,2,3,4,5,6,7,8].map(value=><option key={value} value={value}>{value} 轮</option>)}
        </select></label>
        {running?<button type="button" onClick={()=>void api('/stop','POST').catch(error=>report(error.message))}><Square size={15}/>停止对话</button>
          :<button className="primary" disabled={requesting||Boolean(state.run_id)||state.paused||!name(first)||!name(second)||first===second||!topic.trim()||!state.key_configured}><Play size={15}/>开始对话</button>}
      </div>
      {state.roles.length<2&&<p className="muted">请先在「角色与桌面」添加第二个角色。</p>}
      {!state.key_configured&&<p className="muted">请先在「设置与日志」保存 DeepSeek API Key。</p>}
    </form>
    {session&&<section className="duet-result" aria-label="双角色对话记录">
      <div className="section-head"><strong>{session.topic}</strong><span role="status" className="muted">{status}</span></div>
      <div className="conversation" ref={thread} role="log">
        {session.turns.map((turn,index)=><article key={`${session.id}:${index}`} data-speaker={turn.role_id===session.roles[1]?'partner':'assistant'}>
          <strong>{turn.name}</strong><p>{turn.text}</p>
        </article>)}
      </div>
    </section>}
  </>;
}
