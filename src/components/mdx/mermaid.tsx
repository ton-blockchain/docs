'use client';

import dynamic from 'next/dynamic';
import { use } from 'react';

export interface MermaidProps {
  chart: string;
}

const MermaidRenderer = dynamic<MermaidProps>(
  async () => {
    const [{ default: mermaid }, { htmlLabels }] = await Promise.all([
      import('mermaid'),
      import('@mermaid-js/plugin-html-labels'),
    ]);
    await mermaid.registerPlugins([htmlLabels]);
    mermaid.initialize({
      theme: 'neutral',
      markdownAlwaysOn: true,
      fontFamily: 'inherit',
      themeVariables: { clusterBkg: 'transparent', fontSize: '13px' },
      block: { padding: 10 },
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
      let promise = charts.get(chart);
      if (!promise) {
        promise = mermaid.render(`mermaid-${charts.size}`, chart);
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
  {
    ssr: false,
    loading: () => <div className="min-h-16" aria-label="Loading diagram..." />,
  },
);

export function Mermaid(props: MermaidProps) {
  return <MermaidRenderer {...props} />;
}
