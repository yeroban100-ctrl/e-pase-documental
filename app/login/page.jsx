'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/dashboard/Icons';

const SAVED_USERNAME_KEY = 'pase-remembered-username';
const LOGIN_VISUALS = [
  { src: '/branding/login-chincheros-institucional.png', alt: 'Sede de la Municipalidad Provincial de Chincheros' },
  { src: '/branding/login-documental-seguridad.png', alt: 'Gestión documental y seguridad digital' },
  { src: '/branding/login-atencion-ciudadana.png', alt: 'Atención institucional al ciudadano' },
  { src: '/branding/login-archivo-documental.png', alt: 'Archivo documental institucional' },
  { src: '/branding/login-equipo-institucional.png', alt: 'Equipo de trabajo institucional' },
];

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [serviceStatus, setServiceStatus] = useState('checking');
  const [visualSlide, setVisualSlide] = useState(0);

  useEffect(() => {
    const savedTheme = window.localStorage.getItem('pase-theme');
    const initialDark = savedTheme ? savedTheme === 'dark' : (window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ?? false);
    document.documentElement.dataset.theme = initialDark ? 'dark' : 'light';
    const savedUsername = window.localStorage.getItem(SAVED_USERNAME_KEY);
    // Values that depend on browser storage are restored after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDarkMode(initialDark);
    if (savedUsername) {
      setUsername(savedUsername);
      setRememberMe(true);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    fetch('/api/public-status', { cache: 'no-store' })
      .then((response) => {
        if (!response.ok) throw new Error('status_unavailable');
        if (mounted) setServiceStatus('available');
      })
      .catch(() => { if (mounted) setServiceStatus('unavailable'); });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setVisualSlide((current) => (current + 1) % LOGIN_VISUALS.length);
    }, 7000);
    return () => window.clearInterval(interval);
  }, []);

  function toggleTheme() {
    const next = !darkMode;
    setDarkMode(next);
    document.documentElement.dataset.theme = next ? 'dark' : 'light';
    window.localStorage.setItem('pase-theme', next ? 'dark' : 'light');
  }

  function selectVisualSlide(index) {
    setVisualSlide((index + LOGIN_VISUALS.length) % LOGIN_VISUALS.length);
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password, rememberMe }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.message || (data.error === 'auth_not_configured' ? 'El acceso no está configurado en el servidor.' : 'Contraseña incorrecta o demasiados intentos.'));
      }
      if (rememberMe) window.localStorage.setItem(SAVED_USERNAME_KEY, username.trim());
      else window.localStorage.removeItem(SAVED_USERNAME_KEY);
      router.replace('/');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  const serviceCopy = serviceStatus === 'available'
    ? 'Servicio web disponible'
    : serviceStatus === 'unavailable'
      ? 'Estado del servicio sin verificar'
      : 'Comprobando servicio';

  return (
    <main className="login">
      <section className="login-shell" aria-label="Acceso a PASE Documental">
        <aside className="login-visual" aria-label="Municipalidad Provincial de Chincheros">
          <div className="login-visual-slides" aria-hidden="true">
            {LOGIN_VISUALS.map((visual, index) => (
              <Image key={visual.src} className={`login-visual-image login-visual-slide ${visualSlide === index ? 'is-active' : ''}`} src={visual.src} alt="" fill priority={index === 0} sizes="(max-width: 980px) 100vw, 48vw" />
            ))}
          </div>
          <div className="login-visual-overlay" aria-hidden="true" />
          <div className="login-visual-content">
            <div className="login-visual-topline"><span><i aria-hidden="true" /> Plataforma institucional</span><span>Gestión documental con IA</span></div>
            <div className="login-visual-copy">
              <p className="eyebrow">PASE DOCUMENTAL</p>
              <h2>Gestión ágil y segura para el servicio público.</h2>
              <p>Centraliza el análisis de papeletas, la revisión de datos y la generación de documentos oficiales.</p>
            </div>
            <div className="login-visual-metrics">
              <span><Icon name="lock" size={15} />Acceso protegido</span>
              <span className={`login-service-status ${serviceStatus}`}><i aria-hidden="true" />{serviceCopy}</span>
            </div>
            <div className="login-carousel-controls" aria-label="Navegación de imágenes institucionales">
              <button type="button" className="login-carousel-arrow" onClick={() => selectVisualSlide(visualSlide - 1)} aria-label="Imagen anterior" title="Imagen anterior">‹</button>
              <div className="login-carousel-track" role="tablist" aria-label="Seleccionar imagen">
                {LOGIN_VISUALS.map((visual, index) => (
                  <button key={visual.src} type="button" role="tab" aria-selected={visualSlide === index} aria-label={`Mostrar imagen ${index + 1} de ${LOGIN_VISUALS.length}: ${visual.alt}`} className={`login-carousel-dot ${visualSlide === index ? 'is-active' : ''}`} onClick={() => selectVisualSlide(index)}><span /></button>
                ))}
              </div>
              <span className="login-carousel-count" aria-live="polite">{visualSlide + 1} / {LOGIN_VISUALS.length}</span>
              <button type="button" className="login-carousel-arrow" onClick={() => selectVisualSlide(visualSlide + 1)} aria-label="Siguiente imagen" title="Siguiente imagen">›</button>
            </div>
          </div>
        </aside>

        <form className="login-card" onSubmit={submit}>
          <div className="login-toolbar">
            <div className="login-brand-group">
              <div className="login-visual-brand login-toolbar-institution" aria-label="Municipalidad Provincial de Chincheros, Sub Gerencia de Transporte y Seguridad Vial">
                <Image className="login-institution-crest" src="/branding/escudo-chincheros-recortado.png" alt="Escudo de Chincheros" width={54} height={66} priority />
                <div className="login-institution-name">
                  <span>MUNICIPALIDAD PROVINCIAL DE</span>
                  <strong>CHINCHEROS</strong>
                  <small>Sub Gerencia de Transporte y Seguridad Vial</small>
                </div>
              </div>
              <div className="login-product-brand">
                <Image className="login-product-logo" src="/branding/e-pase-login.png" alt="Logo e-PASE" width={108} height={108} priority />
              </div>
            </div>
            <button className="login-theme-toggle" type="button" onClick={toggleTheme} aria-label={darkMode ? 'Activar modo claro' : 'Activar modo oscuro'} title={darkMode ? 'Modo claro' : 'Modo oscuro'}>{darkMode ? '☼' : '☾'}</button>
          </div>

          <div className="login-heading">
            <span className="eyebrow">ACCESO INSTITUCIONAL</span>
            <h1>Bienvenido a e-PASE</h1>
            <p>Ingresa con tus credenciales para continuar con la gestión documental.</p>
          </div>

          <div className="login-field">
            <label htmlFor="username"><Icon name="users" size={15} /> Usuario</label>
            <input id="username" type="text" placeholder="Ingresa tu usuario" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required />
          </div>
          <div className="login-field">
            <label htmlFor="password"><Icon name="lock" size={15} /> Contraseña</label>
            <div className="login-password-wrap">
              <input id="password" autoFocus type={showPassword ? 'text' : 'password'} placeholder="Ingresa tu contraseña" value={password} onChange={(event) => setPassword(event.target.value)} onKeyDown={(event) => setCapsLock(event.getModifierState?.('CapsLock') || false)} onKeyUp={(event) => setCapsLock(event.getModifierState?.('CapsLock') || false)} autoComplete="current-password" required />
              <button className="login-password-toggle" type="button" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} title={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}><Icon name="eye" size={17} /></button>
            </div>
            {capsLock && <span className="login-caps-warning" role="status">Bloqueo de mayúsculas activado</span>}
          </div>

          <div className="login-options">
            <label className="login-remember"><input type="checkbox" checked={rememberMe} onChange={() => setRememberMe((current) => !current)} /><span>Recordar mi sesión</span></label>
            <button className="login-recovery" type="button" onClick={() => setSupportOpen((current) => !current)} aria-expanded={supportOpen}>¿Olvidaste tu contraseña?</button>
          </div>
          {supportOpen && <div className="login-support" role="status"><Icon name="info" size={16} /><div><strong>Soporte de acceso</strong><p>Para restablecer tu contraseña, comunícate con el administrador de PASE Documental. No compartas tu contraseña por ningún medio.</p></div></div>}

          <button className="button primary login-submit" type="submit" disabled={busy}><span>{busy ? 'Verificando acceso…' : 'Ingresar a PASE'}</span>{!busy && <Icon name="chevron" size={17} />}</button>
          {error && <p className="login-error" role="alert"><Icon name="alert" size={16} />{error}</p>}
          {process.env.NODE_ENV !== 'production' && <p className="login-dev-note">Entorno de desarrollo: si no se configuró una contraseña, puedes utilizar <code>demo</code>.</p>}
          <footer className="login-footer"><span><Icon name="lock" size={12} /> Sesión cifrada y protegida</span><span>·</span><span>Soporte institucional disponible</span></footer>
        </form>
      </section>
    </main>
  );
}
