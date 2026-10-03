import './globals.css';

export const metadata = { title: 'PASE Documental · Chincheros', description: 'Gestión documental de papeletas de tránsito asistida por IA' };
export const viewport = { width: 'device-width', initialScale: 1, colorScheme: 'light', themeColor: '#075b9e' };

export default function RootLayout({ children }) {
  return <html lang="es"><body>{children}</body></html>;
}
