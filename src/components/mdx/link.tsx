import type { ComponentProps } from 'react';
import Link from 'fumadocs-core/link';
import type { Glossary } from '../../../source.config';
import { resolveExternalShortcut, source } from '@/lib/source';
import { Tooltip } from './tooltip';

const glossary = source.getPage(['foundations', 'glossary']);

export async function MDXLink(props: ComponentProps<'a'>) {
  const { href, children } = props;
  const destination = href && resolveExternalShortcut(href);
  if (destination) return <Link {...props} href={destination} />;
  if (!glossary || !href?.startsWith(glossary.url + '#')) return <Link {...props} />;

  const { _exports } = await glossary.data.load();
  const entries = _exports.glossary as Glossary | undefined;
  const entry = entries?.[href.slice(glossary.url.length)];
  if (!entry) return <Link {...props} />;

  const tip = (
    <>
      <strong className="mb-1.5 block font-semibold">{entry.term}</strong>
      {entry.definition}
    </>
  );

  return (
    <Tooltip tip={tip} cta="View in glossary" href={href}>
      {children}
    </Tooltip>
  );
}
