type PowerWindow=Window&{__petSessionPaused?:boolean;__petMediaResumeAt?:number};
export const sessionPaused=()=>!!(window as PowerWindow).__petSessionPaused;
export function allowMediaEvent(event:{type:string;timestamp?:string}){
 if(sessionPaused())return false;
 const cutoff=(window as PowerWindow).__petMediaResumeAt||0;
 return !['tts.ready','stage.step','music.play'].includes(event.type)||!event.timestamp||Date.parse(event.timestamp)>=cutoff;
}
export function markSessionResumed(){(window as PowerWindow).__petMediaResumeAt=Date.now();}
