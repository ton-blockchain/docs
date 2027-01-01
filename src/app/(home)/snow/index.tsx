'use client';

import { HomeLayout as FumadocsHomeLayout, type HomeLayoutProps } from 'fumadocs-ui/layouts/home';
import { ThemeSwitch } from 'fumadocs-ui/layouts/shared/slots/theme-switch';
import { Snowflake } from 'lucide-react';
import dynamic from 'next/dynamic';
import { createContext, use, useLayoutEffect, useMemo, useState } from 'react';
import styles from './toggle.module.css';

const Snowfall = dynamic(() => import('./snowfall'), { ssr: false });
const preference = 'ton-home-snow';
const reducedMotion = '(prefers-reduced-motion: reduce)';
const SnowContext = createContext({ enabled: false, toggle: () => {} });

// The browser can paint the static background before React hydrates.
const initialMode = `(() => {
  let saved;
  try { saved = localStorage.getItem('${preference}'); } catch {}
  if (saved == null ? !matchMedia('${reducedMotion}').matches : saved === 'on') {
    document.currentScript.dataset.snowing = '';
  }
})();`;

function HomeThemeSwitch() {
  const { enabled, toggle } = use(SnowContext);

  return (
    <>
      <ThemeSwitch />
      <button
        type="button"
        aria-label="Snow"
        aria-pressed={enabled}
        title={enabled ? 'Turn off snow' : 'Turn on snow'}
        className={styles.toggle}
        onClick={toggle}
      >
        <Snowflake size={18} aria-hidden />
      </button>
    </>
  );
}

export function HomeLayout(props: HomeLayoutProps) {
  const [enabled, setEnabled] = useState(false);

  useLayoutEffect(() => {
    const motion = matchMedia(reducedMotion);
    function update() {
      let saved;
      try {
        saved = localStorage.getItem(preference);
      } catch {}
      setEnabled(saved == null ? !motion.matches : saved === 'on');
    }
    update();
    motion.addEventListener('change', update);
    return () => motion.removeEventListener('change', update);
  }, []);

  const snow = useMemo(
    () => ({
      enabled,
      toggle() {
        setEnabled(!enabled);
        try {
          localStorage.setItem(preference, enabled ? 'off' : 'on');
        } catch {}
      },
    }),
    [enabled],
  );

  return (
    <SnowContext value={snow}>
      <FumadocsHomeLayout
        {...props}
        className="relative isolate"
        slots={{ themeSwitch: HomeThemeSwitch }}
      >
        <script
          suppressHydrationWarning
          className={styles.mode}
          data-snowing={enabled ? '' : undefined}
          dangerouslySetInnerHTML={{ __html: initialMode }}
        />
        {props.children}
        {enabled && <Snowfall />}
      </FumadocsHomeLayout>
    </SnowContext>
  );
}
