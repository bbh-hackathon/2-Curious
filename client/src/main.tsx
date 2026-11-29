/// <reference types="vite/client" />
import { StrictMode, type ReactElement } from "react";
import { createRoot } from "react-dom/client";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root element #root not found");
}
const root = createRoot(rootEl);
const path = window.location.pathname;

async function boot(): Promise<void> {
  let view: ReactElement;
  if (path.startsWith("/observability") || path.startsWith("/legacy")) {
    // Old stage lab + ClickHouse dashboard keep their own styles.
    await import("./styles.css");
    const { App } = await import("./App");
    view = <App />;
  } else if (path.startsWith("/workflow")) {
    // Live pipeline map for demos.
    const { Workflow } = await import("./kid/Workflow");
    view = <Workflow />;
  } else if (path.startsWith("/play")) {
    // Main's mini-games, shown inside the kids app.
    await import("./styles.css");
    const { PlayRoom } = await import("./PlayRoom");
    view = <PlayRoom />;
  } else {
    const { KidApp } = await import("./kid/KidApp");
    view = <KidApp />;
  }
  root.render(<StrictMode>{view}</StrictMode>);
}

void boot();
