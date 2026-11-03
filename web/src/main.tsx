import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/source-serif-4/latin-500.css";
import "@fontsource/source-serif-4/latin-600.css";
import "@two-hats/shared/ui/views.css";
import "./app.css";
import "./library.css";
import { render } from "preact";
import { App } from "./App";
import { Library } from "./Library";

render(window.location.pathname.replace(/\/$/, "") === "/library" ? <Library /> : <App />, document.getElementById("root")!);
