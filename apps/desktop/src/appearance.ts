import {useEffect,useState} from 'react';

export type Theme='light'|'dark';
export type Appearance={mode:Theme|'schedule';dark_from:string;dark_until:string};
const defaults:Appearance={mode:'light',dark_from:'19:00',dark_until:'07:00'};

export function appearanceAt(appearance:Appearance,date:Date):Theme {
  if(appearance.mode!=='schedule')return appearance.mode;
  const minutes=(value:string)=>Number(value.slice(0,2))*60+Number(value.slice(3));
  const from=minutes(appearance.dark_from),until=minutes(appearance.dark_until);
  const now=date.getHours()*60+date.getMinutes();
  const dark=from<until?(now>=from&&now<until):(now>=from||now<until);
  return dark?'dark':'light';
}

export function useAppearance(appearance=defaults,onChange?:(theme:Theme)=>void){
  const {mode,dark_from,dark_until}=appearance;
  const [resolved,setResolved]=useState<Theme>(()=>appearanceAt(appearance,new Date()));
  useEffect(()=>{
    const update=()=>{
      const theme=appearanceAt({mode,dark_from,dark_until},new Date());
      setResolved(theme);
      if(document.documentElement.dataset.theme===theme)return;
      document.documentElement.dataset.theme=theme;
      onChange?.(theme);
    };
    update();
    if(mode!=='schedule')return;
    const timer=window.setInterval(update,1000);
    window.addEventListener('focus',update);
    document.addEventListener('visibilitychange',update);
    return ()=>{window.clearInterval(timer);window.removeEventListener('focus',update);document.removeEventListener('visibilitychange',update);};
  },[mode,dark_from,dark_until,onChange]);
  return resolved;
}
