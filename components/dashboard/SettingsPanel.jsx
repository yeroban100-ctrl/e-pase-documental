'use client';

import { useEffect, useState } from 'react';
import { Icon } from './Icons';
import { api, csrfHeaders } from '@/lib/api-client';

export function SettingsPanel({ open, user, onClose, darkMode, onDarkModeChange, onLogout }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [users, setUsers] = useState([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [userForm, setUserForm] = useState({ username: '', displayName: '', role: 'operator', password: '' });
  const canManageUsers = user?.role === 'administrator' || user?.permissions?.includes('users:manage');

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !canManageUsers) return undefined;
    let cancelled = false;
    setUsersLoading(true);
    api('/api/auth/users')
      .then((data) => { if (!cancelled) setUsers(data.users || []); })
      .catch(() => { if (!cancelled) setUsers([]); })
      .finally(() => { if (!cancelled) setUsersLoading(false); });
    return () => { cancelled = true; };
  }, [open, canManageUsers]);

  if (!open) return null;

  const roleLabels = { administrator: 'Administrador', reviewer: 'Revisor', operator: 'Operador', consultation: 'Consulta', admin: 'Administrador', editor: 'Operador', viewer: 'Consulta' };

  async function changePassword(event) {
    event.preventDefault();
    setError(''); setMessage('');
    if (newPassword.length < 8) { setError('La nueva contraseña debe tener al menos 8 caracteres.'); return; }
    if (newPassword !== confirmPassword) { setError('Las contraseñas nuevas no coinciden.'); return; }
    setBusy(true);
    try {
      const response = await fetch('/api/auth/password', {
        method: 'POST', headers: { 'content-type': 'application/json', ...csrfHeaders() },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || (data.error === 'forbidden' ? 'Tu usuario no tiene permiso para cambiar la contraseña.' : data.error) || 'No se pudo cambiar la contraseña.');
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
      setMessage('Contraseña actualizada correctamente.');
    } catch (requestError) { setError(requestError.message); } finally { setBusy(false); }
  }

  async function createUser(event) {
    event.preventDefault();
    setError(''); setMessage('');
    if (userForm.password.length < 8) { setError('La contraseña del usuario debe tener al menos 8 caracteres.'); return; }
    setBusy(true);
    try {
      const created = await api('/api/auth/users', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(userForm) });
      setUsers((current) => [...current, created.user].sort((a, b) => a.username.localeCompare(b.username)));
      setUserForm({ username: '', displayName: '', role: 'operator', password: '' });
      setMessage('Usuario creado correctamente.');
    } catch (requestError) { setError(requestError.message); } finally { setBusy(false); }
  }

  async function updateUser(account, changes) {
    setError(''); setMessage('');
    try {
      const result = await api(`/api/auth/users/${account.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(changes) });
      setUsers((current) => current.map((item) => item.id === account.id ? result.user : item));
      setMessage('Permisos de usuario actualizados.');
    } catch (requestError) { setError(requestError.message); }
  }

  return (
    <div className="settings-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="settings-panel" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <header className="settings-header">
          <div><span className="eyebrow">Preferencias</span><h2 id="settings-title">Configuración de usuario</h2></div>
          <button className="icon-button" type="button" aria-label="Cerrar configuración" onClick={onClose}><Icon name="close" /></button>
        </header>

        <div className="settings-content">
          <section className="settings-section" aria-labelledby="appearance-title">
            <div className="settings-section-heading"><span className="settings-icon"><Icon name="settings" /></span><div><h3 id="appearance-title">Apariencia</h3><p>Personaliza cómo se muestra PASE Documental.</p></div></div>
            <label className="settings-toggle"><span><strong>Modo oscuro</strong><small>Reduce el brillo para trabajar con poca luz.</small></span><input type="checkbox" checked={darkMode} onChange={(event) => onDarkModeChange(event.target.checked)} /><i aria-hidden="true" /></label>
          </section>

          <section className="settings-section" aria-labelledby="security-title">
            <div className="settings-section-heading"><span className="settings-icon"><Icon name="lock" /></span><div><h3 id="security-title">Seguridad</h3><p>Cambia la contraseña de acceso a esta aplicación.</p></div></div>
            <form className="settings-form" onSubmit={changePassword}>
              <label>Contraseña actual<input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" required /></label>
              <label>Nueva contraseña<input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" minLength={8} required /></label>
              <label>Confirmar nueva contraseña<input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" minLength={8} required /></label>
              <button className="button primary" type="submit" disabled={busy}>{busy ? 'Guardando…' : 'Actualizar contraseña'}</button>
              {message && <p className="settings-success" role="status">{message}</p>}
              {error && <p className="inline-error" role="alert">{error}</p>}
            </form>
          </section>

          {canManageUsers && <section className="settings-section" aria-labelledby="users-title">
            <div className="settings-section-heading"><span className="settings-icon"><Icon name="users" /></span><div><h3 id="users-title">Usuarios y permisos</h3><p>Crea cuentas individuales y asigna el rol mínimo necesario.</p></div></div>
            <form className="settings-form settings-user-form" onSubmit={createUser}>
              <label>Usuario<input value={userForm.username} onChange={(event) => setUserForm((current) => ({ ...current, username: event.target.value }))} autoComplete="off" required /></label>
              <label>Nombre visible<input value={userForm.displayName} onChange={(event) => setUserForm((current) => ({ ...current, displayName: event.target.value }))} required /></label>
              <div className="settings-user-grid"><label>Rol<select value={userForm.role} onChange={(event) => setUserForm((current) => ({ ...current, role: event.target.value }))}><option value="administrator">Administrador</option><option value="reviewer">Revisor</option><option value="operator">Operador</option><option value="consultation">Consulta</option></select></label><label>Contraseña<input type="password" value={userForm.password} onChange={(event) => setUserForm((current) => ({ ...current, password: event.target.value }))} autoComplete="new-password" minLength={8} required /></label></div>
              <button className="button primary" type="submit" disabled={busy}>{busy ? 'Creando…' : 'Crear usuario'}</button>
            </form>
            <div className="settings-users-list" aria-live="polite">
              {usersLoading ? <p className="settings-muted">Cargando usuarios…</p> : users.map((account) => <div className="settings-user-row" key={account.id}><div><strong>{account.displayName || account.username}</strong><small>@{account.username}</small></div><select aria-label={`Rol de ${account.username}`} value={account.role} onChange={(event) => updateUser(account, { role: event.target.value })} disabled={account.id === user?.id}><option value="administrator">Administrador</option><option value="reviewer">Revisor</option><option value="operator">Operador</option><option value="consultation">Consulta</option></select><label className="settings-user-active"><input type="checkbox" checked={account.active} onChange={(event) => updateUser(account, { active: event.target.checked })} disabled={account.id === user?.id} /><span>Activo</span></label></div>)}
            </div>
          </section>}

          <section className="settings-section" aria-labelledby="platform-title">
            <div className="settings-section-heading"><span className="settings-icon"><Icon name="info" /></span><div><h3 id="platform-title">Plataforma</h3><p>Estado de la sesión y preferencias de trabajo.</p></div></div>
            <div className="settings-row"><span>Sesión protegida</span><strong className="settings-online"><i aria-hidden="true" /> Activa</strong></div>
            <div className="settings-row"><span>Usuario y permisos</span><strong>{user?.username || 'admin'} · {roleLabels[user?.role] || 'Administrador'}</strong></div>
            <div className="settings-row"><span>Idioma de la interfaz</span><strong>Español (Perú)</strong></div>
            <div className="settings-row"><span>Proveedor de análisis</span><strong>Ollama Cloud</strong></div>
          </section>
        </div>

        <footer className="settings-footer"><button className="button secondary" type="button" onClick={onClose}>Cerrar</button><button className="button ghost" type="button" onClick={onLogout}>Cerrar sesión</button></footer>
      </section>
    </div>
  );
}
