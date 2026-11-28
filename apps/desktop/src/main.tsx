import {createRoot} from "react-dom/client";
import App from "./App";
import PetWindow from "./PetWindow";
import PetContextMenu from "./PetContextMenu";
import "./style.css";
import "./memory-graph.css";

const query=new URLSearchParams(window.location.search);
const role=query.get('role');
const petMenu=query.has('pet-menu');
const mount=createRoot(document.getElementById('root')!);
if(role||petMenu)document.body.classList.add('pet-mode');
mount.render(petMenu?<PetContextMenu/>:role?<PetWindow identifier={role}/>:<App/>);
