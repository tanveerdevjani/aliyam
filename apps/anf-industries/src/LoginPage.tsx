import React, { useState } from "react";
import { api, type AnfState } from "./api";
import { PcbBackground } from "./PcbBackground";

export function LoginPage({ onLogin }: { onLogin: (state: AnfState) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onLogin(await api("POST", "/login", { username, password }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <PcbBackground />
      <form className="login-card" onSubmit={submit}>
        <h1>ANF Industries</h1>
        <p>LED PCB production requests</p>
        {error && <div className="message error" role="alert">{error}</div>}
        <label className="field">
          Username
          <input autoFocus autoComplete="username" autoCapitalize="none" required value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="field">
          Password
          <input type={visible ? "text" : "password"} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />
          Show password
        </label>
        <button className="btn primary big" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </main>
  );
}
