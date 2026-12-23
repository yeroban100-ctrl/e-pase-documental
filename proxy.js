import { NextResponse } from 'next/server';
import { CSRF_COOKIE, SESSION_COOKIE, verifySessionValue } from '@/lib/session';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function secure(response, request) {
  response.headers.set('X-Content-Type-Options', 'nosniff');
  // La vista previa PDF se carga dentro de un iframe de esta misma
  // plataforma. Mantener DENY para el resto de respuestas y permitir solo
  // el mismo origen para los artefactos PDF autenticados.
  const sameOriginPdf = request.nextUrl.pathname.startsWith('/api/generated-documents/')
    && request.method === 'GET';
  response.headers.set('X-Frame-Options', sameOriginPdf ? 'SAMEORIGIN' : 'DENY');
  if (sameOriginPdf) response.headers.set('Content-Security-Policy', "frame-ancestors 'self'");
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  response.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  if (process.env.NODE_ENV === 'production' && request.nextUrl.protocol === 'https:') response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  return response;
}

export function proxy(request) {
  const authenticated = verifySessionValue(request.cookies.get(SESSION_COOKIE)?.value);
  const { pathname } = request.nextUrl;

  if (pathname === '/login') {
    return secure(authenticated
      ? NextResponse.redirect(new URL('/', request.url))
      : NextResponse.next(), request);
  }

  if (!authenticated) {
    if (pathname.startsWith('/api/')) {
      return secure(Response.json({ error: 'UNAUTHORIZED' }, { status: 401 }), request);
    }
    return secure(NextResponse.redirect(new URL('/login', request.url)), request);
  }

  if (pathname.startsWith('/api/') && !SAFE_METHODS.has(request.method) && pathname !== '/api/auth/logout') {
    const origin = request.headers.get('origin');
    if (origin && origin !== request.nextUrl.origin) return secure(Response.json({ error: 'csrf_origin_invalid' }, { status: 403 }), request);
    const cookieToken = request.cookies.get(CSRF_COOKIE)?.value;
    const headerToken = request.headers.get('x-csrf-token');
    // Vercel Blob's upload handshake controls its own request headers; the
    // same-origin check still protects that endpoint while application APIs
    // use the double-submit token below.
    if (pathname !== '/api/uploads' && (!cookieToken || !headerToken || cookieToken !== headerToken)) {
      return secure(Response.json({ error: 'csrf_invalid', message: 'Token de seguridad inválido. Recarga la página e inténtalo de nuevo.' }, { status: 403 }), request);
    }
  }

  const response = secure(NextResponse.next(), request);
  if (!request.cookies.get(CSRF_COOKIE)) {
    response.cookies.set(CSRF_COOKIE, crypto.randomUUID().replaceAll('-', ''), {
      httpOnly: false,
      sameSite: 'lax',
      secure: request.nextUrl.protocol === 'https:',
      maxAge: 60 * 60 * 24 * 7,
      path: '/',
    });
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|branding/|sounds/|reference-icons/|geography/|api/auth/login|api/public-status).*)'],
};
