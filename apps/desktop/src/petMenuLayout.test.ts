import {expect,test} from "vitest";
import {petMenuLayout} from "./petMenuLayout";

test('the cascading list opens on the right and falls inside compact pet windows',()=>{
  const trigger={top:78,height:32};
  for(const [width,height,x,y,side] of [
    [640,490,50,50,'right'],[640,490,320,400,'right'],[640,490,630,180,'right'],
    [320,310,160,170,'above'],[320,310,25,30,'below'],
  ] as const){
    const layout=petMenuLayout({x,y,width:168,height:182},trigger,{width,height});
    const left=layout.left+layout.flyoutX;
    const top=layout.top+layout.flyoutY;
    expect(layout.side).toBe(side);
    expect(left).toBeGreaterThanOrEqual(5);
    expect(top).toBeGreaterThanOrEqual(5);
    expect(left+layout.width).toBeLessThanOrEqual(width-5);
    expect(top+layout.height).toBeLessThanOrEqual(height-5);
    if(side==='right')expect(left).toBeGreaterThanOrEqual(layout.left+166);
  }
});
