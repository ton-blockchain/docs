'use client';
import SearchDialog, { type QuickJumpPage } from '@/components/search';
import { RootProvider } from 'fumadocs-ui/provider/next';
import type { SharedProps } from 'fumadocs-ui/components/dialog/search';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef } from 'react';

export function Provider({
  children,
  quickJumpPages,
}: {
  children: ReactNode;
  quickJumpPages: QuickJumpPage[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const renderedPath = useRef('');
  const pending = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    renderedPath.current = window.location.pathname;
    if (pending.current) requestAnimationFrame(pending.current);
  }, [pathname]);

  useEffect(() => {
    function savePosition() {
      if (pending.current || !history.state) return;
      const docsScroll = { top: window.scrollY, height: document.body.scrollHeight };
      history.replaceState({ ...history.state, docsScroll }, '');
    }

    function onPopState(event: PopStateEvent) {
      // Native anchor links create history entries that Next.js skips on Back and Forward.
      if (event.state === null) {
        pending.current = null;
        router.replace(window.location.href, { scroll: false });
        return;
      }

      const url = window.location.href;
      const saved = event.state.docsScroll;
      function restore() {
        if (pending.current !== restore) return;
        pending.current = null;
        if (window.location.href !== url) return;
        if (saved?.height === document.body.scrollHeight) {
          window.scrollTo({ top: saved.top, behavior: 'instant' });
        } else if (window.location.hash) {
          document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
        }
      }

      // An uncached page may render after popstate. Wait for its layout before scrolling.
      pending.current = restore;
      if (renderedPath.current === window.location.pathname) requestAnimationFrame(restore);
    }

    window.addEventListener('scrollend', savePosition);
    window.addEventListener('popstate', onPopState);
    return () => {
      pending.current = null;
      window.removeEventListener('scrollend', savePosition);
      window.removeEventListener('popstate', onPopState);
    };
  }, [router]);

  const ConfiguredSearchDialog = useCallback(
    (props: SharedProps) => <SearchDialog {...props} quickJumpPages={quickJumpPages} />,
    [quickJumpPages],
  );

  return <RootProvider search={{ SearchDialog: ConfiguredSearchDialog }}>{children}</RootProvider>;
}
