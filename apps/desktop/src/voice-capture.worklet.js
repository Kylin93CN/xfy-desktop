class VoiceFrames extends AudioWorkletProcessor {
  constructor(){
    super();
    this.frame=new Float32Array(1600);
    this.offset=0;
    this.phase=0;
    this.sum=0;
  }
  process(inputs,outputs){
    for(const output of outputs)for(const channel of output)channel.fill(0);
    const input=inputs[0]?.[0];
    if(!input)return true;
    for(const value of input){
      let remaining=16000;
      while(remaining>0){
        const portion=Math.min(remaining,sampleRate-this.phase);
        this.sum+=Math.max(-1,Math.min(1,value))*portion;
        this.phase+=portion;
        remaining-=portion;
        if(this.phase<sampleRate)continue;
        this.frame[this.offset++]=this.sum/sampleRate;
        this.phase=0;
        this.sum=0;
        if(this.offset===1600){
          this.port.postMessage(this.frame.buffer,[this.frame.buffer]);
          this.frame=new Float32Array(1600);
          this.offset=0;
        }
      }
    }
    return true;
  }
}
registerProcessor('xiaofeiyu-voice-frames',VoiceFrames);
