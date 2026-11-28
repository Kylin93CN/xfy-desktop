import {expect,test} from "vitest";
import {petMenuLayout,submenuTop} from "./petMenuLayout";

const viewport={width:620,height:480};
const trigger={top:78,height:32};

test('opening the main menu anchors at the click without reserving submenu space',()=>{
  expect(petMenuLayout({x:81,y:73,width:168,height:182},trigger,viewport)).toMatchObject({
    left:84,top:76,side:'right',flyoutY:78,
  });
  expect(petMenuLayout({x:148,y:73,width:168,height:182},trigger,viewport)).toMatchObject({
    left:151,top:76,side:'right',flyoutY:78,width:295,
  });
  expect(petMenuLayout({x:280,y:73,width:168,height:182},trigger,viewport)).toMatchObject({
    left:283,top:76,side:'below',
  });
  expect(petMenuLayout({x:617,y:479,width:168,height:182},trigger,viewport)).toMatchObject({
    left:446,top:292,side:'above',
  });
});

test('each submenu starts at its own row and moves up only if its actual height would overflow',()=>{
  expect(submenuTop(160,42,480)).toBe(160);
  expect(submenuTop(235,78,480)).toBe(235);
  expect(submenuTop(420,120,480)).toBe(354);
});
