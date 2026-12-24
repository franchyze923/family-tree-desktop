import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";
import { isWindows } from "./lib/platform";

// Lets styles.css give Windows (classic, space-taking scrollbars) a lighter scrollbar.
if (isWindows) document.documentElement.classList.add("win");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
