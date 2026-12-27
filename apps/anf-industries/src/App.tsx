import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type AnfState } from "./api";
import { DisplayPage } from "./DisplayPage";
import { ItemsPage } from "./ItemsPage";
import { LoginPage } from "./LoginPage";
import { RequestsPage } from "./RequestsPage";

type Page = "requests" | "display" | "items";

/** Sends a change to the server. Resolves to an error message, or null when it worked. */
export type Send = (method: "POST" | "PUT" | "DELETE", path: string, body?: object) => Promise<string | null>;

const POLL_MS = 4000;
const PAGE_LABEL: Record<Page, string> = { requests: "Requests", display: "Production display", items: "Items" };

const pageFromUrl = () => window.location.hash.slice(1) as Page;

export function App() {
  const [state, setState] = useState<AnfState | null>(null);
  const [checked, setChecked] = useState(false);
  const [offlineSince, setOfflineSince] = useState<Date | null>(null);
  const [page, setPage] = useState<Page>(pageFromUrl);
  // Counts changes, so a slower refresh never puts older data back on screen
  const changes = useRef(0);
  const lastOk = useRef(new Date());

  const accept = useCallback((next: AnfState) => {
    lastOk.current = new Date();
    setOfflineSince(null);
    setState(next);
  }, []);

  const refresh = useCallback(async () => {
    const started = changes.current;
    try {
      const next = await api("GET", "/state");
      if (started === changes.current) accept(next);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        if (started === changes.current) setState(null);
      } else {
        setOfflineSince(lastOk.current);
      }
    }
    setChecked(true);
  }, [accept]);

  const signedIn = state !== null;
  useEffect(() => {
    void refresh();
    if (!signedIn) return;
    const timer = window.setInterval(refresh, POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh, signedIn]);

  useEffect(() => {
    const onHash = () => setPage(pageFromUrl());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const send: Send = useCallback(
    async (method, path, body) => {
      changes.current += 1;
      try {
        const next = await api(method, path, body);
        changes.current += 1;
        accept(next);
        return null;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) setState(null);
        return (err as Error).message;
      }
    },
    [accept],
  );

  async function signOut() {
    changes.current += 1;
    try {
      await api<{ ok: true }>("POST", "/logout");
      changes.current += 1;
      setState(null);
    } catch (err) {
      window.alert((err as Error).message);
    }
  }

  if (!checked) return <div className="loading">Loading…</div>;
  if (!state) {
    return (
      <LoginPage
        onLogin={(next) => {
          changes.current += 1;
          accept(next);
        }}
      />
    );
  }

  const { role, name } = state.user;
  const pages: Page[] =
    role === "ADMIN" ? ["requests", "display", "items"] : role === "MANAGER" ? ["requests", "display"] : ["display"];
  const current = pages.includes(page) ? page : pages[0];

  return (
    <div className={`app ${current === "display" ? "dark" : ""}`}>
      <header className="topbar">
        <strong className="brand">ANF Industries</strong>
        {pages.length > 1 && (
          <nav>
            {pages.map((p) => (
              <a key={p} href={`#${p}`} aria-current={p === current ? "page" : undefined}>
                {PAGE_LABEL[p]}
              </a>
            ))}
          </nav>
        )}
        <span className="who">{name}</span>
        <button className="btn small" onClick={signOut}>Sign out</button>
      </header>
      {offlineSince && (
        <div className="offline" role="alert">
          No connection. Showing requests as of {offlineSince.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}. Trying again…
        </div>
      )}
      {current === "requests" && <RequestsPage state={state} send={send} />}
      {current === "display" && <DisplayPage state={state} send={send} />}
      {current === "items" && <ItemsPage state={state} send={send} />}
    </div>
  );
}
