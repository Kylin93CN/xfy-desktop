import {createRoot} from "react-dom/client";
import App from "./App";
import PetWindow from "./PetWindow";
import "./style.css";
import "./memory-graph.css";

const query=new URLSearchParams(window.location.search);
const role=query.get('role');
const mount=createRoot(document.getElementById('root')!);
if(role)document.body.classList.add('pet-mode');
if(!role&&query.get('preview')==='home'){
  void import('./HomePreview').then(({default:HomePreview})=>mount.render(<HomePreview/>));
}else{
  mount.render(role?<PetWindow identifier={role}/>:<App/>);
}
