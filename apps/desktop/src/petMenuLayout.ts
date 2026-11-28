type MenuBounds={x:number;y:number;width:number;height:number};

const margin=6;
const minSideWidth=280;
const maxFlyoutWidth=436;

export function petMenuLayout(menu:MenuBounds, trigger:{top:number;height:number}, viewport:{width:number;height:number}) {
  const maxLeft=viewport.width-menu.width-margin;
  const left=Math.max(margin,Math.min(menu.x+3,maxLeft));
  const top=Math.max(margin,Math.min(menu.y+3,viewport.height-menu.height-margin));
  const triggerTop=top+trigger.top;
  const rightRoom=maxLeft-left;
  if(rightRoom>=minSideWidth){
    const width=Math.min(maxFlyoutWidth,rightRoom);
    const height=Math.min(246,viewport.height-2*margin);
    return {left,top,side:'right',width,height,flyoutX:menu.width-2,flyoutY:trigger.top};
  }

  // The usable display edge can leave no room for three columns beside the main menu.
  const triggerBottom=triggerTop+trigger.height;
  const below=viewport.height-triggerBottom-margin;
  const above=triggerTop-margin;
  const side=below>=above?'below':'above';
  const height=Math.min(246,Math.max(above,below));
  const width=Math.min(maxFlyoutWidth,viewport.width-2*margin);
  const flyoutLeft=Math.max(margin,Math.min(left,viewport.width-width-margin));
  return {left,top,side,width,height,flyoutX:flyoutLeft-left,
    flyoutY:(side==='below'?triggerBottom:triggerTop-height)-top};
}

export function submenuTop(triggerTop:number,panelHeight:number,viewportHeight:number) {
  return Math.max(margin,Math.min(triggerTop,viewportHeight-panelHeight-margin));
}
