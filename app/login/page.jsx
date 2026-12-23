'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/dashboard/Icons';
import OcrProcessMotion from '@/components/login/OcrProcessMotion';
import PaseEmblem from '@/components/branding/PaseEmblem';
import peruMap from '@/lib/peru-departments.json';
import provinceIndex from '@/lib/peru-province-index.json';
import heroImage from '../../HERO IMAGEN PRINCIPAL.png';

const SAVED_USERNAME_KEY = 'pase-remembered-username';

const HERO_NAV_ITEMS = [
  { id: 'capacidades', label: 'Capacidades' },
  { id: 'instituciones', label: 'Instituciones' },
  { id: 'seguridad', label: 'Seguridad' },
  { id: 'experiencia', label: 'Experiencia' },
];

const PASE_CAPABILITIES = [
  {
    title: 'Lectura documental asistida',
    body: 'OCR adaptativo e inteligencia artificial convierten papeletas y expedientes en datos estructurados, conservando la evidencia de origen.',
  },
  {
    title: 'Revisión y trazabilidad',
    body: 'Cada campo, corrección y generación queda conectado con su fuente para que el equipo pueda validar con claridad y control.',
  },
  {
    title: 'Documentos oficiales',
    body: 'Informe, resolución y cédula se generan desde una única ficha vigente, con control de cambios y regeneración contextual.',
  },
];

const PASE_STATS = [
  { label: 'Campos de la ficha PASE', value: '12', featured: true },
  { label: 'Documentos oficiales', value: '3' },
  { label: 'Trazabilidad del flujo', value: '100%' },
  { label: 'Expediente unificado', value: '1' },
];

const PASE_TRUST = [
  {
    title: 'Evidencia visible',
    body: 'Cada propuesta mantiene el documento y la página de origen para que la revisión humana sea verificable.',
  },
  {
    title: 'Control de versiones',
    body: 'Los cambios de la ficha identifican documentos desactualizados y permiten regenerarlos de forma consciente.',
  },
  {
    title: 'Producto adaptable',
    body: 'La identidad E-PASE se conserva mientras la experiencia puede configurarse para distintas municipalidades.',
  },
];

const PASE_INSIGHTS = [
  {
    title: 'OCR híbrido: precisión donde realmente importa',
    body: 'El pipeline prioriza texto nativo, aplica visión cuando es necesaria y deriva a revisión cualquier dato crítico que no alcance la confianza requerida.',
    meta: 'ARQUITECTURA DOCUMENTAL',
  },
  {
    title: 'Generación auditable y siempre vinculada a la ficha',
    body: 'La vigencia documental, las fuentes y la regeneración se comunican como parte de un único ciclo de trabajo.',
    meta: 'FLUJO INSTITUCIONAL',
  },
];

const AUROS_FEATURED_BRANDS = [
  { name: 'Pyth', src: '/branding/auros-carousel/pyth.svg', width: 150, height: 36 },
  { name: 'GTE', src: '/branding/auros-carousel/gte.svg', width: 100, height: 36 },
  { name: 'Aethir', src: '/branding/auros-carousel/aethir.svg', width: 156, height: 32 },
];

const AUROS_MARQUEE_BRANDS = [
  { name: 'Titan', src: '/branding/auros-carousel/titan.png', width: 140, height: 35 },
  { name: 'Jupiter', src: '/branding/auros-carousel/jupiter.svg', width: 161, height: 50 },
  { name: 'WLFI', src: '/branding/auros-carousel/wlfi.svg', width: 200, height: 37 },
  ...AUROS_FEATURED_BRANDS,
  { name: 'Drift', src: '/branding/auros-carousel/drift.svg', width: 143, height: 50 },
  { name: 'Derive', src: '/branding/auros-carousel/derive.svg', width: 266, height: 34 },
];

const [, , PERU_MAP_WIDTH, PERU_MAP_HEIGHT] = peruMap.viewBox.split(' ').map(Number);
const PERU_MAP_ASPECT = PERU_MAP_WIDTH / PERU_MAP_HEIGHT;

function PeruDepartmentsMap() {
  const svgRef = useRef(null);
  const provinceCacheRef = useRef(new Map());
  const requestIdRef = useRef(0);
  const [activeRegion, setActiveRegion] = useState(null);
  const [selectedRegion, setSelectedRegion] = useState(null);
  const [loadingRegion, setLoadingRegion] = useState(null);
  const [mapError, setMapError] = useState(null);

  const restoreMap = () => {
    const regionId = selectedRegion?.id;
    requestIdRef.current += 1;
    setSelectedRegion(null);
    setActiveRegion(null);
    setLoadingRegion(null);
    setMapError(null);
    if (regionId) {
      requestAnimationFrame(() => svgRef.current?.querySelector(`[data-region-id="${regionId}"]`)?.focus());
    }
  };

  const toggleRegion = async (region) => {
    if (selectedRegion) {
      restoreMap();
      return;
    }

    const departmentId = provinceIndex[region.id];
    if (!departmentId) return;
    const requestId = ++requestIdRef.current;
    setLoadingRegion(region.name);
    setMapError(null);
    try {
      let source = provinceCacheRef.current.get(departmentId);
      if (!source) {
        const response = await fetch('/geography/provinces/' + departmentId + '.json');
        if (!response.ok) throw new Error('No se pudo cargar el mapa provincial.');
        source = (await response.json()).region;
        if (source.id !== departmentId || !Array.isArray(source.provinces) || !source.provinces.length) {
          throw new Error('Los límites provinciales recibidos no son válidos.');
        }
        provinceCacheRef.current.set(departmentId, source);
      }
      if (requestId !== requestIdRef.current) return;

      const [minX, minY, maxX, maxY] = source.bounds;
      const width = maxX - minX;
      const height = maxY - minY;
      if (!width || !height) throw new Error('El departamento no tiene una extensión válida.');
      const focusedWidth = Math.max(width * 1.24, height * 1.24 * PERU_MAP_ASPECT);
      const focusedHeight = focusedWidth / PERU_MAP_ASPECT;
      const focusedX = minX + width / 2 - focusedWidth / 2;
      const focusedY = minY + height / 2 - focusedHeight / 2;
      setSelectedRegion({
        id: region.id,
        name: region.name,
        d: source.d,
        provinces: source.provinces,
        viewBox: focusedX + ' ' + focusedY + ' ' + focusedWidth + ' ' + focusedHeight,
      });
      setActiveRegion(region.name);
    } catch {
      if (requestId === requestIdRef.current) setMapError('No se pudieron cargar las provincias. Intenta de nuevo.');
    } finally {
      if (requestId === requestIdRef.current) setLoadingRegion(null);
    }
  };

  const mapStatus = mapError || (loadingRegion
    ? 'Cargando provincias de ' + loadingRegion + '…'
    : selectedRegion
      ? selectedRegion.provinces.length + ' provincias · Límites referenciales INEI'
      : activeRegion || 'Explora los departamentos');

  return (
    <div className="peru-map-panel" aria-label="Mapa interactivo del Perú">
      <div className="peru-map-panel-head">
        <span title={selectedRegion ? 'Perú / ' + selectedRegion.name : undefined}>{selectedRegion ? 'Perú / ' + selectedRegion.name : 'Perú / departamentos'}</span>
        {selectedRegion ? (
          <button type="button" className="peru-map-back" onClick={restoreMap} aria-label="Volver al mapa completo del Perú">
            <span aria-hidden="true">←</span> Volver
          </button>
        ) : (
          <span className="peru-map-panel-dot" aria-hidden="true" />
        )}
      </div>
      <div className="peru-map-stage">
        <svg
          ref={svgRef}
          className={`peru-map-svg ${selectedRegion ? 'is-zoomed' : ''}`}
          viewBox={selectedRegion?.viewBox || peruMap.viewBox}
          role="group"
          aria-label={selectedRegion ? selectedRegion.name + ' ampliado con sus ' + selectedRegion.provinces.length + ' provincias' : 'Departamentos del Perú. Pasa el cursor o usa Tab para explorar cada región.'}
          onMouseLeave={() => setActiveRegion(null)}
        >
          {(selectedRegion ? [selectedRegion] : peruMap.regions).map((region) => (
            <path
              key={region.id}
              className={`peru-map-region ${selectedRegion ? 'is-selected' : ''}`}
              data-region-id={region.id}
              d={region.d}
              fillRule="evenodd"
              role="button"
              aria-label={selectedRegion ? `Volver al mapa del Perú desde ${region.name}` : `Ampliar ${region.name}`}
              aria-pressed={selectedRegion?.id === region.id}
              tabIndex={0}
              onMouseEnter={() => setActiveRegion(region.name)}
              onFocus={() => setActiveRegion(region.name)}
              onBlur={() => setActiveRegion(null)}
              onClick={() => toggleRegion(region)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  toggleRegion(region);
                }
              }}
            >
              <title>{region.name}</title>
            </path>
          ))}
          {selectedRegion && (
            <>
              <defs>
                <clipPath id="peru-map-selected-clip">
                  <path d={selectedRegion.d} clipRule="evenodd" />
                </clipPath>
              </defs>
              <g className="peru-map-province-lines" clipPath="url(#peru-map-selected-clip)" aria-hidden="true">
                {selectedRegion.provinces.map((province) => (
                  <path key={province.id} d={province.d} fillRule="evenodd" />
                ))}
              </g>
              <path className="peru-map-department-outline" d={selectedRegion.d} fillRule="evenodd" aria-hidden="true" />
            </>
          )}
        </svg>
      </div>
      <div className="peru-map-panel-foot" aria-live="polite">
        <span className="peru-map-panel-indicator" aria-hidden="true" />
        <span title={mapStatus}>{mapStatus}</span>
      </div>
    </div>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const loginTriggerRef = useRef(null);
  const usernameRef = useRef(null);
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [serviceStatus, setServiceStatus] = useState('checking');
  const [loginOpen, setLoginOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeHeroSection, setActiveHeroSection] = useState(null);

  useEffect(() => {
    const savedTheme = window.localStorage.getItem('pase-theme');
    const initialDark = savedTheme ? savedTheme === 'dark' : (window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ?? false);
    document.documentElement.dataset.theme = initialDark ? 'dark' : 'light';
    const savedUsername = window.localStorage.getItem(SAVED_USERNAME_KEY);
    // Values that depend on browser storage are restored after hydration.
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
    if (!loginOpen) return undefined;
    const focusFrame = window.requestAnimationFrame(() => usernameRef.current?.focus());
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setLoginOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener('keydown', closeOnEscape);
      loginTriggerRef.current?.focus();
    };
  }, [loginOpen]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [menuOpen]);

  useEffect(() => {
    let frameId = 0;
    const updateActiveSection = () => {
      frameId = 0;
      const activeOffset = 112;
      const activeSection = HERO_NAV_ITEMS
        .map(({ id }) => {
          const element = document.getElementById(id);
          return element ? { id, top: element.getBoundingClientRect().top } : null;
        })
        .filter(Boolean)
        .filter(({ top }) => top <= activeOffset)
        .sort((first, second) => second.top - first.top)[0]?.id ?? null;

      setActiveHeroSection((current) => current === activeSection ? current : activeSection);
    };
    const scheduleActiveSectionUpdate = () => {
      if (!frameId) frameId = window.requestAnimationFrame(updateActiveSection);
    };

    updateActiveSection();
    window.addEventListener('scroll', scheduleActiveSectionUpdate, { passive: true });
    window.addEventListener('resize', scheduleActiveSectionUpdate);
    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener('scroll', scheduleActiveSectionUpdate);
      window.removeEventListener('resize', scheduleActiveSectionUpdate);
    };
  }, []);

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
    ? 'Servicio disponible'
    : serviceStatus === 'unavailable'
      ? 'Estado por verificar'
      : 'Verificando servicio';

  return (
    <main className="login-page">
      <header className="login-hero-nav">
        <a className="login-hero-slot" href="#inicio" aria-label="Ir al inicio de E-PASE" onClick={() => setMenuOpen(false)}>
          <Image className="login-hero-isotipo" src="/branding/e-pase-hero-isotipo.png" alt="" width={425} height={425} loading="eager" />
          <Image className="login-hero-wordmark" src="/branding/e-pase-hero-wordmark.png" alt="" width={1542} height={425} loading="eager" />
        </a>

        <nav className={`login-hero-links${menuOpen ? ' is-open' : ''}`} id="login-hero-menu" aria-label="Navegación de presentación">
          {HERO_NAV_ITEMS.map(({ id, label }) => (
            <a
              className={activeHeroSection === id ? 'is-active' : undefined}
              href={`#${id}`}
              key={id}
              aria-current={activeHeroSection === id ? 'location' : undefined}
              onClick={() => {
                setActiveHeroSection(id);
                setMenuOpen(false);
              }}
            >
              {label}
            </a>
          ))}
        </nav>

        <div className="login-hero-actions">
          <span className={`login-hero-service ${serviceStatus}`}><i aria-hidden="true" />{serviceCopy}</span>
          <button ref={loginTriggerRef} className="login-hero-access" type="button" onClick={() => { setMenuOpen(false); setLoginOpen(true); }} aria-expanded={loginOpen} aria-controls="login-access-panel">
            <Icon name="lock" size={16} />
            <span>Iniciar sesión</span>
            <Icon name="chevron" size={16} />
          </button>
          <button className={`login-hero-menu-toggle${menuOpen ? ' is-open' : ''}`} type="button" onClick={() => setMenuOpen((open) => !open)} aria-label={menuOpen ? 'Cerrar menú' : 'Abrir menú'} aria-expanded={menuOpen} aria-controls="login-hero-menu">
            <span /><span /><span />
          </button>
        </div>
      </header>

      <section className="login login-hero-page" id="inicio">
        <Image className="login-hero-image" src={heroImage} alt="Equipo profesional gestionando documentación institucional" fill priority sizes="100vw" />
        <div className="login-hero-overlay" aria-hidden="true" />

        <div className="login-hero-frame">
          <div className="login-hero-copy">
            <span className="login-hero-eyebrow">PLATAFORMA INSTITUCIONAL</span>
            <h1 id="login-hero-title">Más claridad para cada expediente.</h1>
            <p>E-PASE reúne análisis, revisión y generación documental en un flujo seguro para una gestión pública más ágil.</p>
          </div>

          <section className="login-hero-features" aria-label="Capacidades principales de E-PASE">
            <article>
              <span><Icon name="scan" size={19} /></span>
              <div><strong>Lectura asistida</strong><small>OCR e IA aplicada</small></div>
            </article>
            <article>
              <span><Icon name="audit" size={19} /></span>
              <div><strong>Trazabilidad</strong><small>Cada cambio registrado</small></div>
            </article>
            <article>
              <span><Icon name="file" size={19} /></span>
              <div><strong>Documentos oficiales</strong><small>Generación controlada</small></div>
            </article>
          </section>
        </div>

      </section>

      <section className="auros-clone" aria-labelledby="auros-clone-title">
        <div className="auros-clone-shell">
          <div className="auros-clone-nav auros-clone-nav-empty" aria-hidden="true" />

          <div className="auros-clone-content">
            <div className="auros-clone-copy">
              <span className="auros-clone-eyebrow">E-PASE</span>
              <h2 id="auros-clone-title">
                Gestión documental
                <span>que mueve lo público.</span>
              </h2>
              <p>
                Infraestructura inteligente para convertir expedientes complejos en decisiones
                claras, trazables y listas para continuar.
              </p>
              <button className="auros-clone-cta" type="button" onClick={() => setLoginOpen(true)}>
                Explorar la plataforma
                <span aria-hidden="true">↗</span>
              </button>
            </div>

            <div className="auros-liquid-orb" aria-hidden="true">
              <div className="auros-liquid-orb-glow" />
              <svg viewBox="0 0 720 720" role="presentation">
                <defs>
                  <radialGradient id="epase-orb-fill" cx="40%" cy="34%" r="70%">
                    <stop offset="0%" stopColor="#cafff7" stopOpacity="0.92" />
                    <stop offset="42%" stopColor="#67dfd1" stopOpacity="0.42" />
                    <stop offset="100%" stopColor="#003b38" stopOpacity="0" />
                  </radialGradient>
                  <linearGradient id="epase-orb-line" x1="0" x2="1" y1="0" y2="1">
                    <stop offset="0%" stopColor="#ffffff" stopOpacity="0.8" />
                    <stop offset="48%" stopColor="#a9fff2" stopOpacity="0.35" />
                    <stop offset="100%" stopColor="#fde9ff" stopOpacity="0.72" />
                  </linearGradient>
                </defs>
                <circle cx="360" cy="360" r="256" fill="url(#epase-orb-fill)" opacity="0.72" />
                <ellipse cx="360" cy="360" rx="294" ry="176" fill="none" stroke="url(#epase-orb-line)" strokeWidth="1.25" opacity="0.62" transform="rotate(-18 360 360)" />
                <ellipse cx="360" cy="360" rx="304" ry="132" fill="none" stroke="url(#epase-orb-line)" strokeWidth="1" opacity="0.4" transform="rotate(28 360 360)" />
                <ellipse cx="360" cy="360" rx="276" ry="202" fill="none" stroke="url(#epase-orb-line)" strokeWidth="0.9" opacity="0.3" transform="rotate(68 360 360)" />
                <path d="M145 430C239 315 294 252 367 242c82-11 133 67 208 41" fill="none" stroke="url(#epase-orb-line)" strokeWidth="1.2" opacity="0.56" />
                <path d="M173 242c106 31 165 89 212 178 37 69 89 89 164 54" fill="none" stroke="url(#epase-orb-line)" strokeWidth="0.9" opacity="0.45" />
                <g fill="#e9fffb">
                  <circle cx="144" cy="430" r="3.5" />
                  <circle cx="367" cy="242" r="4" />
                  <circle cx="575" cy="283" r="3" />
                  <circle cx="173" cy="242" r="2.8" />
                  <circle cx="385" cy="420" r="3.8" />
                  <circle cx="549" cy="474" r="3.2" />
                </g>
              </svg>
              <span className="auros-particle auros-particle-1" />
              <span className="auros-particle auros-particle-2" />
              <span className="auros-particle auros-particle-3" />
              <span className="auros-particle auros-particle-4" />
              <span className="auros-particle auros-particle-5" />
              <span className="auros-particle auros-particle-6" />
              <span className="auros-particle auros-particle-7" />
              <span className="auros-particle auros-particle-8" />
            </div>
          </div>

        </div>
      </section>

      <section className="auros-story" aria-labelledby="auros-story-title">
        <div className="auros-story-statement">
          <div className="auros-story-kinetic" aria-hidden="true">
            <span>Impulsamos</span>
            <span>la gestión</span>
          </div>
          <div className="auros-story-copy">
            <h2 id="auros-story-title">
              E-PASE conecta análisis, revisión y generación documental en un solo flujo.
            </h2>
          </div>
        </div>

        <div className="auros-story-shell">
          <section className="auros-explore auros-explore-hud" id="capacidades" aria-labelledby="auros-explore-title">
            <div className="auros-section-head auros-section-head-split">
              <div>
                <span className="auros-story-label">Capacidades</span>
                <h3 id="auros-explore-title">Explora E-PASE</h3>
              </div>
              <span className="auros-story-action auros-story-action-placeholder" aria-hidden="true">
                Iniciar sesión <span aria-hidden="true">↗</span>
              </span>
            </div>

            <div className="auros-explore-grid">
              <OcrProcessMotion />

              <div className="auros-capability-list">
                {PASE_CAPABILITIES.map((item) => (
                  <article key={item.title}>
                    <div>
                      <h4>{item.title}</h4>
                      <p>{item.body}</p>
                    </div>
                    <span aria-hidden="true">↗</span>
                  </article>
                ))}
              </div>
            </div>
          </section>

          <section className="auros-stats" aria-labelledby="auros-stats-title">
            <div className="auros-section-head auros-section-head-center">
              <span className="auros-story-label">Sistema</span>
              <h3 id="auros-stats-title">E-PASE en números</h3>
              <p>Un flujo conectado para revisar datos, conservar evidencia y producir documentos institucionales.</p>
            </div>

            <div className="auros-stats-grid">
              {PASE_STATS.map((item) => (
                <article className={item.featured ? 'is-featured' : ''} key={item.label}>
                  <span>{item.label}</span>
                  <strong>{item.value}</strong>
                </article>
              ))}
            </div>
          </section>

          <p className="auros-story-manifesto">
            Estamos construyendo la próxima generación de gestión documental pública.
          </p>

          <section className="auros-network" id="instituciones" aria-labelledby="auros-network-title">
            <div className="auros-network-glow" aria-hidden="true" />
            <div className="auros-network-main">
              <div className="auros-network-content">
                <span className="auros-story-label">Instituciones</span>
                <h3 id="auros-network-title">Despliegue adaptable</h3>
                <p>
                  Una base tecnológica común que preserva la identidad de E-PASE y puede
                  configurarse para distintas municipalidades provinciales.
                </p>
                <button type="button" className="auros-story-action is-solid" onClick={() => setLoginOpen(true)}>
                  Conocer la plataforma <span aria-hidden="true">↗</span>
                </button>
              </div>
              <PeruDepartmentsMap />
            </div>
            <div className="auros-brand-carousel" aria-label="Carrusel visual de marcas de Auros">
              <div className="auros-brand-featured" aria-hidden="true">
                {AUROS_FEATURED_BRANDS.map((brand) => (
                  <div className="auros-brand-featured-item" key={brand.name}>
                    <Image src={brand.src} alt="" width={brand.width} height={brand.height} unoptimized />
                  </div>
                ))}
              </div>
              <div className="auros-brand-marquee" role="img" aria-label="Logotipos de Titan, Jupiter, WLFI, Pyth, GTE, Aethir, Drift y Derive">
                <div className="auros-brand-marquee-track" aria-hidden="true">
                  {[0, 1].map((copy) => (
                    <div className="auros-brand-marquee-group" key={copy}>
                      {AUROS_MARQUEE_BRANDS.map((brand) => (
                        <Image key={brand.name} src={brand.src} alt="" width={brand.width} height={brand.height} unoptimized />
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <p className="auros-story-manifesto auros-story-manifesto-trust">
            Ayudamos a las instituciones a operar con claridad y confianza.
          </p>

          <section className="auros-trust" id="seguridad" aria-labelledby="auros-trust-title">
            <div className="auros-section-head auros-section-head-center">
              <span className="auros-story-label">Confianza</span>
              <h3 id="auros-trust-title">Control en cada etapa</h3>
            </div>
            <div className="auros-trust-grid">
              {PASE_TRUST.map((item) => (
                <article key={item.title}>
                  <p>“{item.body}”</p>
                  <strong>{item.title}</strong>
                </article>
              ))}
            </div>
          </section>

          <p className="auros-story-manifesto auros-story-manifesto-systems">
            Sistemas que mantienen cada expediente en movimiento.
          </p>

          <section className="auros-insights" id="experiencia" aria-labelledby="auros-insights-title">
            <div className="auros-section-head auros-section-head-center">
              <span className="auros-story-label">Perspectivas</span>
              <h3 id="auros-insights-title">Arquitectura y experiencia</h3>
              <p>Decisiones de producto que hacen el trabajo documental más claro, verificable y eficiente.</p>
            </div>

            <div className="auros-insight-list">
              {PASE_INSIGHTS.map((item) => (
                <article key={item.title}>
                  <div>
                    <h4>{item.title}</h4>
                    <p>{item.body}</p>
                    <span>{item.meta}</span>
                  </div>
                  <span className="auros-insight-arrow" aria-hidden="true">↗</span>
                </article>
              ))}
            </div>

            <button type="button" className="auros-story-action is-solid auros-insight-cta" onClick={() => setLoginOpen(true)}>
              Acceder a E-PASE <span aria-hidden="true">↗</span>
            </button>
          </section>
        </div>

        <footer className="auros-story-footer">
          <div>
            <strong>Gestión documental<br />inteligente</strong>
            <span>E-PASE · Tecnología que cambia vidas</span>
          </div>
          <div>
            <p>Conecta con la plataforma</p>
            <button type="button" className="auros-clone-cta" onClick={() => setLoginOpen(true)}>
              Iniciar sesión <span aria-hidden="true">↗</span>
            </button>
          </div>
        </footer>
      </section>

      <div className="login-bottom-footer-transition" aria-hidden="true">
        <svg viewBox="0 0 1440 64" preserveAspectRatio="none" focusable="false">
          <path d="M0 30C176 62 310 55 468 31C666 1 817 3 998 25C1177 47 1291 29 1440 24V64H0Z" />
        </svg>
      </div>
      <footer className="login-bottom-footer" id="pie-de-pagina" aria-label="Pie de página de E-PASE">
        <div className="login-bottom-footer-main">
          <a className="login-bottom-footer-brand" href="#inicio" aria-label="E-PASE, volver al inicio">
            <Image src="/branding/e-pase-hero-isotipo.png" alt="" width={425} height={425} />
            <Image src="/branding/e-pase-hero-wordmark.png" alt="" width={1542} height={425} />
          </a>

          <nav className="login-bottom-footer-column" aria-label="Enlaces de E-PASE">
            <h2>E-PASE</h2>
            <a href="#inicio">Inicio</a>
            <a href="#capacidades">Capacidades</a>
            <a href="#instituciones">Instituciones</a>
            <a href="#experiencia">Experiencia</a>
          </nav>

          <nav className="login-bottom-footer-column" aria-label="Información de la plataforma">
            <h2>Información</h2>
            <a href="#capacidades">Lectura documental asistida</a>
            <a href="#seguridad">Seguridad y trazabilidad</a>
            <a href="#capacidades">Documentos oficiales</a>
            <a href="#instituciones">Despliegue adaptable</a>
          </nav>

          <div className="login-bottom-footer-column login-bottom-footer-contact">
            <h2>Contacto</h2>
            <p>Soporte institucional disponible</p>
            <p>Para ayuda con el acceso, comunícate con el administrador de E-PASE de tu institución.</p>
          </div>

          <div className="login-bottom-footer-column login-bottom-footer-access">
            <h2><Icon name="lock" size={15} /> Acceso institucional</h2>
            <button type="button" onClick={() => setLoginOpen(true)}>Iniciar sesión</button>
          </div>
        </div>
        <div className="login-bottom-footer-copyright">© E-PASE 2026. Todos los derechos reservados.</div>
      </footer>

      <div className={`login-access-backdrop ${loginOpen ? 'is-open' : ''}`} onMouseDown={(event) => { if (event.target === event.currentTarget) setLoginOpen(false); }} aria-hidden={!loginOpen}>
        <section id="login-access-panel" className="login-access-panel" role="dialog" aria-modal="true" aria-labelledby="login-panel-title" inert={!loginOpen ? true : undefined}>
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
                <PaseEmblem className="login-product-logo" priority />
              </div>
            </div>
            <div className="login-panel-controls">
              <button className="login-panel-close" type="button" onClick={() => setLoginOpen(false)} aria-label="Cerrar inicio de sesión" title="Cerrar"><Icon name="close" size={18} /></button>
            </div>
          </div>

          <div className="login-heading">
            <span className="eyebrow">ACCESO INSTITUCIONAL</span>
            <h2 id="login-panel-title">Bienvenido a E-PASE</h2>
            <p>Ingresa con tus credenciales para continuar con la gestión documental.</p>
          </div>

          <div className="login-field">
            <label htmlFor="username"><Icon name="users" size={15} /> Usuario</label>
            <input ref={usernameRef} id="username" type="text" placeholder="Ingresa tu usuario" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required />
          </div>
          <div className="login-field">
            <label htmlFor="password"><Icon name="lock" size={15} /> Contraseña</label>
            <div className="login-password-wrap">
              <input id="password" type={showPassword ? 'text' : 'password'} placeholder="Ingresa tu contraseña" value={password} onChange={(event) => setPassword(event.target.value)} onKeyDown={(event) => setCapsLock(event.getModifierState?.('CapsLock') || false)} onKeyUp={(event) => setCapsLock(event.getModifierState?.('CapsLock') || false)} autoComplete="current-password" required />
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
      </div>
    </main>
  );
}
