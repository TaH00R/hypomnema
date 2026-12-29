import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "katex/dist/katex.min.css";
import "@hypomnema/renderer/page.css";
import "./style.css";
import { App } from "./App";
import { applyAppearance } from "./appearance";
import { brokerUrl } from "./github";
import { isNative, listenForCodes } from "./native";

applyAppearance();
if (isNative) listenForCodes(brokerUrl);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
