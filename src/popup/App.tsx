// src/popup/App.tsx — Firefox add-on options page. Settings themselves live
// in the sidebar (see src/sidebar/Sidebar.tsx); this page is just a short,
// themed pointer to it, so it never becomes a second, divergent settings UI.
import { useEffect, useState } from "react";
import { getSettings } from "../lib/storage";
import { dict } from "../sidebar/i18n";
import "../ui.css";

export function App() {
  const [dark, setDark] = useState(false);
  const [lang, setLang] = useState<"vi" | "en">("vi");
  useEffect(() => { getSettings().then((s) => { setDark(s.darkMode); setLang(s.lang); }); }, []);
  useEffect(() => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, [dark]);
  const t = dict(lang);

  return (
    <div className="app">
      <main className="body optpage">
        <h1>{t.opt_title}</h1>
        <p>{t.opt_body}</p>
        <ol>
          <li>{t.opt_open1}</li>
          <li>{t.opt_open2}</li>
        </ol>
      </main>
      <footer className="footer">{t.footer}</footer>
    </div>
  );
}
