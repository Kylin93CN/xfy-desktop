import {useEffect, useMemo, useRef, useState} from "react";
import {AudioLines, Check, ChevronDown, CircleDot, Clock3, ListFilter, Orbit, Quote, Search} from "lucide-react";
import {api} from "./api";
import type {Theme} from "./appearance";
import MemoryNebula, {type NebulaHub,type NebulaNode} from "./MemoryNebula";
import {cluster,memoryPosition} from "./memory-nebula-field";
import "./memory-graph.css";

type Memory = {id:string; type:string; content:string; source:string; original:string; created_at:string; updated_at:string};
type Recall = {ids:string[]; time:string; run_id:string};
type MemoryGraph = {records:Memory[]; recall:Recall|null};

const types:Record<string, {name:string;color:string}> = {
  profile:{name:"个人资料",color:"#88deff"},
  preference:{name:"个人偏好",color:"#84f3d5"},
  fact:{name:"记住的事",color:"#a6b5ff"},
  project:{name:"项目",color:"#cf9aff"},
  episode:{name:"共同经历",color:"#ffc18d"},
  social:{name:"人物关系",color:"#f4a3c8"},
  task_state:{name:"任务",color:"#f8d58b"},
  skill_state:{name:"技能",color:"#bde787"},
};
const fallback={name:"其他",color:"#b0c5d3"};
const sources:Record<string,string>={desktop:"桌面对话",voice:"语音对话",manual:"手动记录",qq:"QQ 私聊",plugin:"插件"};
const graphLimit=48;

function layout(records:Memory[]) {
  const categories=Object.keys(types).filter(type=>records.some(memory=>memory.type===type));
  if(records.some(memory=>!types[memory.type])) categories.push("other");
  const hubs:NebulaHub[]=[], nodes:NebulaNode[]=[];
  categories.forEach((type,index)=>{
    const group=records.filter(memory=>(types[memory.type]?memory.type:"other")===type);
    const {point,angle}=cluster(index,categories.length);
    const hub={point,type,...(types[type] ?? fallback)};
    hubs.push(hub);
    group.forEach((record,index)=>{
      nodes.push({id:record.id,label:short(record.content,75),hub,point:memoryPosition(point,angle,index,group.length,categories.length===1)});
    });
  });
  return {hubs,nodes};
}

function short(text:string,limit:number) {
  return text.length<=limit?text:text.slice(0,limit).trimEnd()+"…";
}

function timestamp(date:string) {
  const time=new Date(date);
  return Number.isNaN(time.getTime())?"—":new Intl.DateTimeFormat("zh-CN",{
    year:"numeric",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",
  }).format(time);
}

export default function MemoryGraphPanel({revision,theme}:{revision:number;theme:Theme}) {
  const [data,setData]=useState<MemoryGraph>();
  const [error,setError]=useState("");
  const [refresh,setRefresh]=useState(0);
  const [query,setQuery]=useState("");
  const [category,setCategory]=useState("");
  const [selected,setSelected]=useState("");
  const [draft,setDraft]=useState<{id:string;text:string;type:string}|null>(null);
  const filterMenu=useRef<HTMLDetailsElement>(null);
  const filterButton=useRef<HTMLElement>(null);
  useEffect(()=>{
    const dismiss=(event:PointerEvent)=>{
      const menu=filterMenu.current;
      if(menu?.open&&!menu.contains(event.target as Node))menu.open=false;
    };
    document.addEventListener('pointerdown',dismiss);
    return ()=>document.removeEventListener('pointerdown',dismiss);
  },[]);
  useEffect(()=>{
    let disposed=false;
    setError("");
    void api<MemoryGraph>("/memory-graph").then(value=>{if(!disposed)setData(value);},
      (err:Error)=>{if(!disposed)setError(err.message);});
    return ()=>{disposed=true;};
  },[revision,refresh]);
  const recall=data?.recall ?? null;
  const active=useMemo(()=>new Set(recall?.ids || []),[recall]);
  const records=useMemo(()=>{
    const text=query.trim().toLocaleLowerCase();
    return (data?.records ?? []).filter(row=>(!category || row.type===category)
      && (!text || `${row.content} ${row.original}`.toLocaleLowerCase().includes(text)));
  },[data,query,category]);
  const detail=records.find(row=>row.id===selected);
  const graph=useMemo(()=>{
    const priority=records.filter(row=>row.id===selected || active.has(row.id));
    const ids=new Set([...priority,...records.filter(row=>!priority.includes(row))].slice(0,graphLimit).map(row=>row.id));
    return layout(records.filter(row=>ids.has(row.id)));
  },[records,active,selected]);
  const counts=[{type:'',name:'全部类型',color:'',count:data?.records.length??0},...Object.entries(types).map(([type,info])=>
    ({type,...info,count:data?.records.filter(row=>row.type===type).length??0}))];
  function closeFilter(){
    if(filterMenu.current)filterMenu.current.open=false;
    filterButton.current?.focus();
  }
  return <section className="mg-page" aria-label="小肥鱼的长期记忆">
    <div className="mg-tools">
      <div className="mg-search"><Search size={17} aria-hidden="true"/>
        <input aria-label="搜索记忆" placeholder="搜索记忆或原话" value={query} onChange={event=>setQuery(event.target.value)} /></div>
      <details className="mg-filter" ref={filterMenu} onKeyDown={event=>{
        if(event.key==='Escape'&&filterMenu.current?.open){event.preventDefault();closeFilter();}
      }}>
        <summary ref={filterButton} aria-label="按记忆类型筛选"><ListFilter size={16}/><span>{types[category]?.name??'全部类型'}</span><ChevronDown size={15}/></summary>
        <div className="mg-filter-options" role="group" aria-label="记忆类型">
          {counts.map(row=><button key={row.type} type="button" aria-pressed={row.type===category}
            onClick={()=>{setCategory(row.type);closeFilter();}}>
            {row.color?<i style={{background:row.color}}/>:<ListFilter size={14}/>}<span>{row.name}</span><small>{row.count}</small>
            {row.type===category&&<Check size={15} aria-hidden="true"/>}
          </button>)}
        </div>
      </details>
    </div>
    {error && <div className="mg-error" role="alert">{error} <button type="button" onClick={()=>setRefresh(value=>value+1)}>重试</button></div>}
    <div className="mg-workspace">
      <div className="mg-map">
        <div className="mg-map-heading"><h2><Orbit size={19}/>记忆星云</h2><strong>{data ? `${graph.nodes.length} / ${data.records.length} 条` : "读取中"}</strong></div>
        <MemoryNebula {...graph} active={active} recall={recall} selected={detail?.id ?? ""} onSelect={setSelected} theme={theme}>
          {data && !data.records.length && <p className="mg-empty" role="status">还没有长期记忆。可以在对话里说「记住……」。</p>}
          {!!data?.records.length && !records.length && <p className="mg-empty" role="status">没有找到匹配的记忆。</p>}
        </MemoryNebula>
        <div className="mg-map-footer"><span><AudioLines size={15} aria-hidden="true"/>最近送入对话的记忆</span>{recall && <time dateTime={recall.time}>{timestamp(recall.time)} · {active.size} 条</time>}</div>
      </div>
      <aside className="mg-inspector" aria-label="记忆详情">
        {detail ? <article className="mg-detail">
          <span className="mg-meta-text">{(types[detail.type] ?? fallback).name}</span>
          <p className="mg-detail-content">{detail.content}</p>
          <dl>
            <div><dt>来源</dt><dd>{sources[detail.source] ?? "本机记录"}</dd></div>
            <div><dt>记录时间</dt><dd>{timestamp(detail.created_at)}</dd></div>
            {detail.created_at!==detail.updated_at && <div><dt>更新时间</dt><dd>{timestamp(detail.updated_at)}</dd></div>}
          </dl>
          <div className="mg-source"><span><Quote size={14}/>对话原话</span>
            <p>{detail.original || "这条记录没有关联的原话。"}</p></div>
          {draft?.id===detail.id ? <form className="stack" onSubmit={event=>{
            event.preventDefault();
            void api(`/memory/${encodeURIComponent(draft.id)}`,'PUT',{text:draft.text.trim(),type:draft.type})
              .then(()=>{setDraft(null);setRefresh(value=>value+1);}).catch(error=>setError(error.message));
          }}>
            <label>记忆类型<select value={draft.type} onChange={event=>setDraft({...draft,type:event.target.value})}>
              {Object.entries(types).map(([type,item])=><option key={type} value={type}>{item.name}</option>)}
            </select></label>
            <label>记忆内容<textarea required maxLength={1000} value={draft.text} onChange={event=>setDraft({...draft,text:event.target.value})}/></label>
            <div className="actions"><button type="submit" disabled={!draft.text.trim()}>保存修改</button><button type="button" onClick={()=>setDraft(null)}>取消</button></div>
          </form>:<div className="actions">
            <button type="button" onClick={()=>setDraft({id:detail.id,text:detail.content,type:detail.type})}>编辑</button>
            <button className="danger" type="button" onClick={()=>{
              if(!window.confirm('删除这条记忆？'))return;
              void api(`/memory/${encodeURIComponent(detail.id)}`,'DELETE')
                .then(()=>{setSelected('');setRefresh(value=>value+1);}).catch(error=>setError(error.message));
            }}>删除</button>
          </div>}
        </article> : <div className="mg-detail mg-placeholder"><CircleDot size={23}/><p>点选节点或下方记忆，查看原话、来源和时间。</p></div>}
        <section className="mg-entries" aria-label="记忆列表">
          <h3><Clock3 size={15}/>记忆列表</h3>
          <div className="mg-list">{records.map(row=><button key={row.id} type="button" aria-pressed={detail?.id===row.id}
            onClick={()=>setSelected(row.id)}><i style={{background:(types[row.type] ?? fallback).color}}/>
            <span>{short(row.content,46)}</span>{active.has(row.id) && <small title="最近送入对话">已召回</small>}</button>)}</div>
        </section>
      </aside>
    </div>
  </section>;
}
