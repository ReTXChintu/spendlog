// The shared foundation first, then the per-area styles, and only then the
// app: stylesheets a component imports land in the bundle in import order,
// so importing App first would put them ahead of index.css and let the
// foundation override them.
import "./index.css";
import "./styles/transactions.css";
import "./styles/analytics.css";
import "./styles/settings.css";
import "./styles/people.css";
import "./styles/groups.css";
import "./styles/ask.css";
import "./styles/signin.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./lib/auth";
import { applyLook, storedLook } from "./lib/theme";

// Applied before render so nobody on Night or Clean sees a flash of Pop.
applyLook(storedLook());

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);
