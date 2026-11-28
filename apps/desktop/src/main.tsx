import {createRoot} from "react-dom/client";
import App from "./App";
import PetWindow from "./PetWindow";
import "./style.css";
import "./memory-graph.css";

const role=new URLSearchParams(window.location.search).get('role');
if(role)document.body.classList.add('pet-mode');
createRoot(document.getElementById('root')!).render(role?<PetWindow identifier={role}/>:<App/>);
