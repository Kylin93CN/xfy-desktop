import {describe,expect,it} from 'vitest';
import {appearanceAt,type Appearance} from './appearance';

const at=(hours:number,minutes=0)=>new Date(2026,10,28,hours,minutes);

describe('appearance schedule',()=>{
  it('switches at the boundary and crosses midnight',()=>{
    const config:Appearance={mode:'schedule',dark_from:'19:00',dark_until:'07:00'};
    expect(appearanceAt(config,at(18,59))).toBe('light');
    expect(appearanceAt(config,at(19))).toBe('dark');
    expect(appearanceAt(config,at(0))).toBe('dark');
    expect(appearanceAt(config,at(7))).toBe('light');
  });
  it('supports daytime periods and fixed modes',()=>{
    const config:Appearance={mode:'schedule',dark_from:'09:30',dark_until:'18:20'};
    expect(appearanceAt(config,at(9,30))).toBe('dark');
    expect(appearanceAt(config,at(18,20))).toBe('light');
    expect(appearanceAt({...config,mode:'dark'},at(2))).toBe('dark');
  });
});
