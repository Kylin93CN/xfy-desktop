export const phases={idle:"待机",listening:"聆听",thinking:"思考",speaking:"说话",happy:"开心",picked:"拖动"};
export type Phase=keyof typeof phases;
export const edgeVoices={
  'zh-CN-XiaoyiNeural':'晓伊 · Xiaoyi', 'zh-CN-XiaoxiaoNeural':'晓晓 · Xiaoxiao',
  'zh-CN-YunxiNeural':'云希 · Yunxi', 'zh-CN-YunjianNeural':'云健 · Yunjian',
};
export type Voice={provider:string;enabled:boolean;speed:number;temperature:number;top_p:number;top_k:number;
  edge_name:string;custom_id:string;remote_url:string;breeze:{url:string;reference:string;prompt:string;instruction:string;[key:string]:unknown};[key:string]:unknown};
export type Role={id:string;persona:{identity:{name:string;[key:string]:string};speaking_style?:string;[key:string]:unknown};
  wake_words:string[];visible:boolean;audio:boolean;animation_scale:number;animations:Partial<Record<Phase,string>>;
  idle_animations:{animation:string;weight:number}[];animation_ids:string[];voice:Voice};
export type Clip={id:string;label:string;category:string;file:string;enabled:boolean};
export function animationUrl(clip:Clip) {
  if(clip.id.startsWith('custom/'))return `/pet-assets/${encodeURIComponent(clip.file.split('/').at(-1)!)}`;
  return `/pet-assets/dsh/${clip.file.split('/').map(encodeURIComponent).join('/')}`;
}
export type Settings={model:string;asr_backend:string;asr_root:string;whisper_path:string;asr_hotwords:string[];
  silence_seconds:number;threshold:number;continuous_seconds:number;bubble_seconds:number};
export type Frame={role_id:string;phase:Phase;text:string;run_id:string|null};
export type Note={text:string;time:string};
export type Snapshot={roles:Role[];settings:Settings;frames:Record<string,Frame>;run_id:string|null;
  paused:boolean;asr_history:Note[];notices:Note[];key_configured:boolean;auto_memory:boolean};
export type VoiceJob={id:string;kind:"import"|"train";state:"running"|"done"|"cancelled"|"error";
  phase:string;progress:number;message?:string;result?:{id?:string;name?:string}};
export type VoiceStatus={engines:Record<string,{name:string;training:boolean;voice:string;state:'stopped'|'starting'|'running'|'stopping'}>;
  voices:{id:string;name:string}[];running:string|null;job:VoiceJob|null};
