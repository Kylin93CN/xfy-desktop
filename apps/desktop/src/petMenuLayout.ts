type MenuBounds={x:number;y:number;width:number;height:number};

const margin=6;
const minSideWidth=292;
const maxFlyoutWidth=436;

export function petMenuLayout(menu:MenuBounds, trigger:{top:number;height:number}, viewport:{width:number;height:number}) {
  const leftRoom=viewport.width-menu.width-margin;
  let left=Math.max(margin,Math.min(menu.x,leftRoom));
  const top=Math.max(margin,Math.min(menu.y,viewport.height-menu.height-margin));
  const triggerTop=top+trigger.top;
  if(viewport.width-menu.width-2*margin>=minSideWidth){
    const side=left-margin>=leftRoom-left?'left':'right';
    left=side==='left'?Math.max(left,margin+minSideWidth):Math.min(left,leftRoom-minSideWidth);
    const width=Math.min(maxFlyoutWidth,side==='left'?left-margin:leftRoom-left);
    const height=Math.min(246,viewport.height-2*margin);
    return {left,top,side,width,height,flyoutX:side==='left'?1-width:menu.width-2,
      flyoutY:Math.max(margin,Math.min(triggerTop,viewport.height-margin-height))-top};
  }

  // The smallest pet windows have room for the hierarchy above or below its trigger.
  const triggerBottom=triggerTop+trigger.height;
  const below=viewport.height-triggerBottom-margin;
  const above=triggerTop-margin;
  const side=below>=above?'below':'above';
  const height=Math.min(246,Math.max(above,below));
  return {left,top,side,width:Math.min(maxFlyoutWidth,viewport.width-2*margin),height,flyoutX:margin-left,
    flyoutY:(side==='below'?triggerBottom:triggerTop-height)-top};
}
