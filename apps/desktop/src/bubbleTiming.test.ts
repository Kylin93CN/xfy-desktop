import {it,expect} from 'vitest';
import {bubbleDelay} from './bubbleTiming';
it('keeps speech visible until actual completion, then one extra second',()=>{
 const frame={id:'current',text:'hello',kind:'dialogue'};
 expect(bubbleDelay(frame,{frame_id:'current',phase:'pending'},20)).toBeNull();
 expect(bubbleDelay(frame,{frame_id:'current',phase:'done'},20)).toBe(1000);
 expect(bubbleDelay(frame,{frame_id:'old',phase:'done'},20)).toBe(20000);
 expect(bubbleDelay({...frame,kind:'subtitle'},undefined,20)).toBeNull();
 expect(bubbleDelay(frame,{frame_id:'current',phase:'silent'},3)).toBe(3000);
});
