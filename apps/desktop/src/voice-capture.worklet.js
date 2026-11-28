class VoiceFrames extends AudioWorkletProcessor {
 constructor(){super();this.frame=new Float32Array(1600);this.offset=0;}
 process(inputs,outputs){
  for(const output of outputs)for(const channel of output)channel.fill(0);
  const input=inputs[0]?.[0];if(!input)return true;
  for(const value of input){this.frame[this.offset++]=Math.max(-1,Math.min(1,value));if(this.offset===1600){this.port.postMessage(this.frame.buffer,[this.frame.buffer]);this.frame=new Float32Array(1600);this.offset=0;}}
  return true;
 }
}
registerProcessor('xiaofeiyu-voice-frames',VoiceFrames);
