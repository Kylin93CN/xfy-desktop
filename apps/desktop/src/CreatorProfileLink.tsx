import {invoke,isTauri} from "@tauri-apps/api/core";

const profile='https://www.douyin.com/user/MS4wLjABAAAAlKfSDdOeg80RktMqXcJ16EwpRk7JkC66WtI05Oa9wqudDlXTd0g8Tj8G7VAzqeiq?from_tab_name=main';

export default function CreatorProfileLink({report}:{report:(message:string)=>void}){
  return <a className="creator-link" href={profile} target="_blank" rel="noopener noreferrer" title="打开抖音主页"
    aria-label="一只小肥鱼OvO的抖音主页" onClick={event=>{
      if(!isTauri())return;
      event.preventDefault();
      void invoke('open_creator_profile',{url:profile}).catch(problem=>report(String(problem)));
    }}><img src="/douyin.ico" width={18} height={18} alt=""/><span>一只小肥鱼OvO</span></a>;
}
