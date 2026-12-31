import React, { useState } from "react";
import { hashPassword } from "../storage";
import {
  ASSIGNABLE_ROLES,
  EDITABLE_PERMISSIONS,
  getCapabilities,
  ROLE_MATRIX,
  SUPERADMIN_USERNAME,
  type EditablePermission,
  type RestaurantWorkspace,
  type UserAccount,
  type UserRole,
} from "../types";

interface StaffManagerProps {
  workspace: RestaurantWorkspace;
  currentUser: UserAccount;
  onUpdate: (updater: (prev: RestaurantWorkspace) => RestaurantWorkspace) => void;
}

export function StaffManager({ workspace, currentUser, onUpdate }: StaffManagerProps) {
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [role, setRole] = useState<UserRole>("CAPTAIN");
  const [error, setError] = useState<string | null>(null);
  const staff = workspace.users.filter((u) => u.role !== "SUPER_ADMIN");
  const isSuperAdmin = currentUser.role === "SUPER_ADMIN";
  // Staff who were given this page must not be able to make themselves an owner
  const mayManageOwners = isSuperAdmin || currentUser.role === "OWNER";
  const matrixRoles: UserRole[] = staff.some((u) => u.role === "CASHIER") ? [...ASSIGNABLE_ROLES, "CASHIER"] : ASSIGNABLE_ROLES;

  function setPermission(target: UserRole, key: EditablePermission, allowed: boolean) {
    if (!isSuperAdmin) return;
    onUpdate((prev) => {
      const changes = { ...prev.rolePermissions[target], [key]: allowed };
      if (ROLE_MATRIX[target][key] === allowed) delete changes[key];
      return { ...prev, rolePermissions: { ...prev.rolePermissions, [target]: changes } };
    });
  }

  async function handleAddUser(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!fullName.trim() || !username.trim()) return setError("Full name and username are required.");
    if (password.length < 6) return setError("Password must be at least 6 characters.");
    const uname = username.trim().toLowerCase();
    if (uname === SUPERADMIN_USERNAME) return setError("This username is reserved. Please choose another one.");
    if (workspace.users.some((u) => u.username.toLowerCase() === uname)) {
      return setError(`Username "${uname}" already exists.`);
    }

    const passwordHash = await hashPassword(password);
    const newUser: UserAccount = {
      id: `usr-${Date.now()}`,
      fullName: fullName.trim(),
      username: uname,
      passwordHash,
      pin: pin.trim() || "0000",
      role,
      active: true,
    };

    onUpdate((prev) => ({ ...prev, users: [...prev.users, newUser] }));
    setFullName("");
    setUsername("");
    setPassword("");
    setPin("");
    setRole("CAPTAIN");
  }

  function deleteUser(userId: string) {
    if (userId === currentUser.id) {
      alert("You cannot delete your own currently logged-in account.");
      return;
    }
    if (!window.confirm("Remove this staff account?")) return;
    onUpdate((prev) => ({
      ...prev,
      users: prev.users.filter((u) => u.id !== userId),
    }));
  }

  return (
    <div className="page-wrap" style={{ display: "grid", gap: 16 }}>
      <div className="panel">
        <h3 style={{ margin: "0 0 10px" }}>Add Staff / User Account</h3>
        {error && <div className="alert-error">{error}</div>}
        <form onSubmit={handleAddUser} style={{ display: "grid", gap: 12 }}>
          <div className="form-grid">
            <div className="field">
              <label>Full Name *</label>
              <input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </div>
            <div className="field">
              <label>Username *</label>
              <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} />
            </div>
            <div className="field">
              <label>Password (min 6 chars) *</label>
              <input
                className="input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Counter PIN</label>
              <input className="input" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value)} />
            </div>
            <div className="field">
              <label>Role *</label>
              <select className="select" value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
                {ASSIGNABLE_ROLES.filter((key) => key !== "OWNER" || mayManageOwners).map((key) => (
                  <option key={key} value={key}>
                    {ROLE_MATRIX[key].label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <button type="submit" className="btn btn-primary">
              Create Staff User
            </button>
          </div>
        </form>
      </div>

      <div className="panel">
        <h3 style={{ margin: "0 0 10px" }}>Configured Users ({staff.length})</h3>
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Username</th>
              <th>Role</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {staff.map((u) => (
              <tr key={u.id}>
                <td><strong>{u.fullName}</strong></td>
                <td>{u.username}</td>
                <td><span className="badge badge-role">{ROLE_MATRIX[u.role].label}</span></td>
                <td>{u.active ? "Active" : "Disabled"}</td>
                <td>
                  {u.id !== currentUser.id && (u.role !== "OWNER" || mayManageOwners) && (
                    <button className="btn btn-sm btn-danger-outline" onClick={() => deleteUser(u.id)}>
                      Delete
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="panel">
        <h3 style={{ margin: "0 0 6px" }}>Role Permissions Matrix</h3>
        <p style={{ margin: "0 0 10px", fontSize: 12, color: "var(--muted)" }}>
          {isSuperAdmin
            ? "Tick or untick to change what a role can do in this restaurant. It is saved at once. Editing or voiding a bill always asks for a reason."
            : "Editing or voiding a bill always asks for a reason."}
        </p>
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead>
              <tr>
                <th>Role</th>
                {EDITABLE_PERMISSIONS.map((p) => (
                  <th key={p.key}>{p.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrixRoles.map((key) => {
                const caps = getCapabilities(workspace, key);
                return (
                  <tr key={key}>
                    <td><strong>{caps.label}</strong></td>
                    {EDITABLE_PERMISSIONS.map((p) => (
                      <td key={p.key}>
                        {isSuperAdmin ? (
                          <input
                            type="checkbox"
                            aria-label={`${caps.label}: ${p.label}`}
                            checked={caps[p.key]}
                            onChange={(e) => setPermission(key, p.key, e.target.checked)}
                          />
                        ) : caps[p.key] ? (
                          "Yes"
                        ) : (
                          "—"
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
