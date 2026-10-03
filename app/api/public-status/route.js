/**
 * Deliberately exposes only the availability of the public web surface.
 * Sensitive diagnostics remain behind the authenticated /api/health route.
 */
export async function GET() {
  return Response.json(
    { status: 'operational', service: 'PASE Documental' },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
