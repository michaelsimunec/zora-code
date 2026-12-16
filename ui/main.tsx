// The page's entry: renders the app into #app and pulls in the stylesheet for the bundle.
import { render } from "preact";
import { App } from "./app";
import "./styles.css";

render(<App />, document.getElementById("app") as HTMLElement);
