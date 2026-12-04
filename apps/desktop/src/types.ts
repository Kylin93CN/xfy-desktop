import type {Appearance} from './appearance';

export const phases={idle:"待机",listening:"聆听",thinking:"思考",speaking:"说话",happy:"开心",picked:"拖动"};
export type Phase=keyof typeof phases;
export const edgeVoices={
  'zh-CN-XiaoyiNeural':'晓伊 · Xiaoyi', 'zh-CN-XiaoxiaoNeural':'晓晓 · Xiaoxiao',
  'zh-CN-YunxiNeural':'云希 · Yunxi', 'zh-CN-YunjianNeural':'云健 · Yunjian',
};
export const voiceEngines={edge:'Edge TTS（在线）',windows:'Windows 系统音色',breeze:'Breeze TTS 2',gpt_sovits:'本地 GPT-SoVITS'};
export type VoiceEngine=keyof typeof voiceEngines;
export const isSystemVoice=(engine:string)=>engine==='edge'||engine==='windows';
export type Voice={provider:VoiceEngine;enabled:boolean;auto_start?:boolean;speed:number;temperature:number;top_p:number;top_k:number;
  edge_name:string;custom_id:string;breeze:{url:string;reference:string;prompt:string;instruction:string;[key:string]:unknown};[key:string]:unknown};
export type Role={id:string;persona:{identity:{name:string;[key:string]:string};speaking_style?:string;[key:string]:unknown};
  wake_words:string[];visible:boolean;audio:boolean;animation_scale:number;animations:Partial<Record<Phase,string>>;
  proactive_enabled:boolean;proactive_minutes:number;
  idle_animations:{animation:string;weight:number}[];animation_ids:string[];voice:Voice};
export type Clip={id:string;label:string;category:string;file:string;enabled:boolean};
export type AnimationLibrary={manifest:{clips:Clip[]};config:{categories:Record<string,string>}};
export function animationUrl(clip:Clip) {
  if(clip.id.startsWith('custom/'))return `/pet-assets/${encodeURIComponent(clip.file.split('/').at(-1)!)}`;
  return `/pet-assets/dsh/${clip.file.split('/').map(encodeURIComponent).join('/')}`;
}
export type Settings={model:string;asr_hotwords:string[];
  silence_seconds:number;threshold:number;continuous_seconds:number;bubble_seconds:number;appearance:Appearance};
export type Frame={role_id:string;phase:Phase;text:string;run_id:string|null};
export type Note={text:string;time:string};
export type DuetSession={id:string;topic:string;roles:[string,string];rounds:number;status:'running'|'done'|'stopped'|'error';
  speaker?:string|null;turns:{role_id:string;name:string;text:string}[]};
export type Snapshot={roles:Role[];avatars?:Record<string,string>;settings:Settings;frames:Record<string,Frame>;run_id:string|null;
  active_role:string|null;paused:boolean;local_voice_supported?:boolean;asr_installed:boolean;asr_history:Note[];notices:Note[];key_configured:boolean;auto_memory:boolean;duet?:DuetSession|null};
export type OfflineEngine='funasr'|'breeze'|'sovits';
export type VoiceJob={id:string;kind:"import"|"train";state:"running"|"done"|"cancelled"|"error";engine?:OfflineEngine|null;
  phase:string;progress:number;message?:string;warning?:string;result?:{id?:string;name?:string}};
export type VoiceStatus={engines:Record<string,{name:string;training:boolean;voice:string;state:'stopped'|'starting'|'running'|'stopping'}>;
  voices:{id:string;name:string}[];running:string|null;job:VoiceJob|null;asr_installed:boolean;
  packages:{sha256:string;engine:OfflineEngine;training:boolean;cached:boolean;active:boolean;quark_url:string;sha256_mismatch:boolean}[]};
export type DeepSeekBalance={is_available:boolean;balance_infos:{currency:'CNY'|'USD';total_balance:string}[]};
export function balanceAmount(row:DeepSeekBalance['balance_infos'][number]) {
  return `${row.currency==='CNY'?'¥':'US$'}${row.total_balance}`;
}
