type MenuBounds={x:number;y:number;width:number;height:number};

const margin=6;
const minSideWidth=352;
const maxFlyoutWidth=436;

export function petMenuLayout(menu:MenuBounds, trigger:{top:number;height:number}, viewport:{width:number;height:number}) {
  const maxLeft=viewport.width-menu.width-margin;
  const left=Math.max(margin,Math.min(menu.x,maxLeft));
  const top=Math.max(margin,Math.min(menu.y,viewport.height-menu.height-margin));
  const triggerTop=top+trigger.top;
  if(viewport.width-menu.width-2*margin>=minSideWidth){
    const anchor=Math.min(left,maxLeft-minSideWidth);
    const width=Math.min(maxFlyoutWidth,maxLeft-anchor);
    const height=Math.min(246,viewport.height-2*margin);
    return {left:anchor,top,side:'right',width,height,flyoutX:menu.width-2,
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
