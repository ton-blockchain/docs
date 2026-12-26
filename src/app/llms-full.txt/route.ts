import { getLLMText, getIndexablePages } from '@/lib/source';

export const dynamic = 'force-static';
export const revalidate = false;

export async function GET() {
  const scan = getIndexablePages().map((page) => getLLMText(page, true));
  const scanned = await Promise.all(scan);

  return new Response(scanned.join('\n\n'));
}
