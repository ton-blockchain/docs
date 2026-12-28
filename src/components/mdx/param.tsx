import { Fragment, type ReactNode } from 'react';

type ParamProps = {
  id: string;
  name: string;
  type?: string;
  required?: boolean;
  default?: string | number | boolean | unknown[] | null;
  children?: ReactNode;
};

const badge = 'rounded-md border px-1.5 py-0.5 text-xs leading-4 [overflow-wrap:anywhere]';

export function Param({ id, name, type, required, default: value, children }: ParamProps) {
  const parts = name.split(/(?<=[._-])|(?<=[a-z0-9])(?=[A-Z])/);

  return (
    <div
      id={id}
      data-param=""
      className="group/param my-4 scroll-m-28 [&+[data-param]]:border-t [&+[data-param]]:pt-4 [&>div+p]:mt-2"
    >
      <div className="not-prose flex flex-wrap items-center gap-1.5 text-sm">
        <a
          href={`#${id}`}
          className="me-1 rounded font-mono font-semibold text-fd-primary [overflow-wrap:anywhere] underline-offset-4 group-target/param:bg-sky-100 hover:underline focus-visible:outline-2 dark:group-target/param:bg-sky-950"
        >
          {parts.map((part, index) => (
            <Fragment key={index}>
              {index > 0 && <wbr />}
              {part}
            </Fragment>
          ))}
        </a>
        {type && <code className={`${badge} bg-fd-muted text-fd-foreground`}>{type}</code>}
        {value !== undefined && (
          <span className={`${badge} bg-fd-muted text-fd-muted-foreground`}>
            Default <code className="text-fd-foreground">{JSON.stringify(value)}</code>
          </span>
        )}
        {required && (
          <span
            className={`${badge} border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300`}
          >
            required
          </span>
        )}
      </div>
      {children}
    </div>
  );
}
