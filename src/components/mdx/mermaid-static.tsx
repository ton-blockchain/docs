import dynamic from 'next/dynamic';
import { use, useId } from 'react';
import { renderMermaidSVG } from 'beautiful-mermaid';
import { type MermaidProps } from './mermaid';

export default function MermaidRenderer({ chart }: MermaidProps) {
  try {
    const svg = renderMermaidSVG(chart, {
      bg: 'var(--color-fd-background)',
      fg: 'var(--color-fd-foreground)',
      interactive: true,
      transparent: true,
    });

    return <div className="flex justify-center" dangerouslySetInnerHTML={{ __html: svg }} />;
  } catch {
    return <MermaidFallback chart={chart} />;
  }
}

const MermaidFallback = dynamic<MermaidProps>(
  async () => {
    const [{ default: mermaid }, { htmlLabels }] = await Promise.all([
      import('mermaid'),
      import('@mermaid-js/plugin-html-labels'),
    ]);
    await mermaid.registerPlugins([htmlLabels]);
    mermaid.initialize({
      theme: 'neutral',
      fontFamily: 'inherit',
      themeVariables: { clusterBkg: 'transparent', fontSize: '13px' },
      flowchart: {
        diagramPadding: 2,
        padding: 8,
        minNodeWidth: 0,
        wrappingWidth: 150,
        nodeSpacing: 30,
        rankSpacing: 30,
        curve: 'basis',
      },
    });

    const charts = new Map<string, ReturnType<typeof mermaid.render>>();

    return function MermaidContent({ chart }) {
      const id = useId();
      let promise = charts.get(chart);
      if (!promise) {
        promise = mermaid.render(id, chart);
        charts.set(chart, promise);
      }
      const { svg, bindFunctions } = use(promise);
      return (
        <div
          className="mt-6 flex justify-center"
          ref={(el) => {
            if (el) bindFunctions?.(el);
          }}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      );
    };
  },
  { ssr: false },
);
