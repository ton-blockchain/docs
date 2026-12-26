'use client';
import type { ComponentPropsWithRef } from 'react';
import { ArrowUpCircleIcon } from 'lucide-react';

export function ScrollTop(props: ComponentPropsWithRef<'button'>) {
  return (
    <button
      className="flex not-prose items-center gap-1.5 text-fd-muted-foreground text-sm transition-colors hover:text-fd-foreground cursor-pointer"
      onClick={() => window.scrollTo({ top: 0, behavior: 'instant' })}
      type="button"
      {...props}
    >
      <ArrowUpCircleIcon className="size-3.5" />
      <span>Scroll to top</span>
    </button>
  );
}
