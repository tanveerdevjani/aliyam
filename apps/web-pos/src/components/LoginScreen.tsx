import React, { useState } from "react";
import { hashPassword } from "../storage";
import {
  SUPERADMIN_USERNAME,
  type PlatformAdminAccount,
  type RestaurantWorkspace,
  type UserAccount,
} from "../types";

interface LoginScreenProps {
  workspace: RestaurantWorkspace;
  platformAdmin: PlatformAdminAccount | null;
  onLogin: (user: UserAccount) => void;
}

export function LoginScreen({
  workspace,
  platformAdmin,
  onLogin,
}: LoginScreenProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const uname = username.trim().toLowerCase();
    const hashed = await hashPassword(password);

    // Fixed superadmin login of this restaurant; it is never listed among the staff users
    if (workspace.superAdminPasswordHash) {
      if (uname === SUPERADMIN_USERNAME && hashed === workspace.superAdminPasswordHash) {
        onLogin({
          id: "restaurant-super-admin",
          fullName: "Admin",
          username: SUPERADMIN_USERNAME,
          passwordHash: "",
          pin: "0000",
          role: "SUPER_ADMIN",
          active: true,
        });
        return;
      }
    } else if (
      // Restaurants onboarded before that existed: the platform login still works until a password is set
      platformAdmin &&
      platformAdmin.username.toLowerCase() === uname &&
      platformAdmin.passwordHash === hashed
    ) {
      onLogin({
        id: "platform-super-admin",
        fullName: platformAdmin.fullName,
        username: platformAdmin.username,
        passwordHash: platformAdmin.passwordHash,
        pin: "0000",
        role: "SUPER_ADMIN",
        active: true,
      });
      return;
    }

    const user = workspace.users.find((u) => u.username.toLowerCase() === uname && u.active);
    if (!user || hashed !== user.passwordHash) {
      return setError("Invalid username or password.");
    }
    onLogin(user);
  }

  return (
    <div className="auth-page restaurant-bg">
      <div className="auth-card login-elevated">
        <div style={{ textAlign: "center", marginBottom: 20 }}>
          <div className="login-emblem" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 18h18" />
              <path d="M5 18a7 7 0 0 1 14 0" />
              <path d="M12 11V8" />
              <circle cx="12" cy="7" r="1" />
            </svg>
          </div>
          <div>
            <span className="brand-pill">ALIYAM POS</span>
          </div>
          <h1 style={{ margin: "10px 0 4px", fontSize: 22, letterSpacing: "-0.01em" }}>
            {workspace.restaurant.name}
          </h1>
          <p style={{ margin: 0, color: "var(--muted)", fontSize: 13 }}>
            {workspace.restaurant.city ? `${workspace.restaurant.city} • ` : ""}
            Sign in to continue
          </p>
        </div>

        {error && <div className="alert-error">{error}</div>}

        <form onSubmit={handleSubmit} style={{ display: "grid", gap: 14 }}>
          <div className="field">
            <label>Username</label>
            <input
              className="input"
              autoFocus
              autoComplete="username"
              placeholder="Enter your username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>
          <div className="field">
            <label>Password</label>
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <button
            type="submit"
            className="btn btn-primary"
            style={{ padding: "11px", marginTop: 4, fontSize: 14 }}
          >
            Sign In
          </button>
        </form>

        <div
          style={{
            marginTop: 22,
            paddingTop: 14,
            borderTop: "1px solid var(--border)",
            textAlign: "center",
            fontSize: 12,
            color: "var(--muted)",
          }}
        >
          <span>Powered by <strong>ALIYAM POS</strong></span>
        </div>
      </div>
    </div>
  );
}
