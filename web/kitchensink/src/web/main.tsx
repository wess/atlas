import "@wess/atlas/ui/styles.css";
import { AtlasProvider } from "@wess/atlas/ui/provider";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("index.html is missing #root");

createRoot(root).render(
  <AtlasProvider>
    <App />
  </AtlasProvider>,
);
