import {afterEach,expect,it,vi} from 'vitest';
import {allowMediaEvent,markSessionResumed,sessionPaused} from './sessionPower';
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
it('blocks playback while locked and ignores media queued before unlock',()=>{
 const state={__petSessionPaused:true,__petMediaResumeAt:0};vi.stubGlobal('window',state);
 expect(sessionPaused()).toBe(true);expect(allowMediaEvent({type:'tts.ready'})).toBe(false);
 state.__petSessionPaused=false;vi.spyOn(Date,'now').mockReturnValue(2000);markSessionResumed();
 for(const type of ['tts.ready','stage.step','music.play']){
  expect(allowMediaEvent({type,timestamp:new Date(1000).toISOString()})).toBe(false);
  expect(allowMediaEvent({type,timestamp:new Date(2100).toISOString()})).toBe(true);
 }
 expect(allowMediaEvent({type:'message.created',timestamp:new Date(1000).toISOString()})).toBe(true);
});
