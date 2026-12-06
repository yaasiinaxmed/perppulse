import type { ReactNode } from "react";

/** AlphaPulse-style page title: Inter Tight heading, one plain sentence, then numbered "how to use" steps. */
export function PageHeader({
  title,
  description,
  steps,
  actions,
}: {
  title: string;
  description: ReactNode;
  steps?: string[];
  actions?: ReactNode;
}) {
  return (
    <div className="mb-8 space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-3xl">
          <h1 className="font-heading text-2xl font-medium text-white sm:text-3xl">{title}</h1>
          <p className="mt-2 text-sm leading-relaxed text-zinc-400 sm:text-[15px]">{description}</p>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {steps && steps.length > 0 && (
        <ol className="grid gap-3 sm:grid-cols-3">
          {steps.map((s, i) => (
            <li key={i} className="card flex items-start gap-3 p-4">
              <span className="grid size-6 shrink-0 place-items-center rounded-md border border-white/[0.08] bg-white/[0.03] font-mono text-[11px] font-semibold text-zinc-300">
                {i + 1}
              </span>
              <span className="text-[13px] leading-snug text-zinc-300">{s}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Section title inside a page. */
export function SectionHeader({ title, description, right }: { title: string; description?: string; right?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h2 className="font-heading text-xl font-medium text-white sm:text-2xl">{title}</h2>
        {description && <p className="mt-1 text-sm text-zinc-400">{description}</p>}
      </div>
      {right}
    </div>
  );
}

/** AlphaPulse KPI card: uppercase label, icon top-right, mono value and sub line. */
export function MetricCard({
  title,
  value,
  sub,
  icon,
  tone,
  loading,
}: {
  title: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: ReactNode;
  tone?: "pos" | "neg";
  loading?: boolean;
}) {
  return (
    <div className="card card-hover p-4 sm:p-5">
      <div className="flex items-center justify-between">
        <span className="label">{title}</span>
        {icon && <span className="text-zinc-500">{icon}</span>}
      </div>
      {loading ? (
        <div className="mt-3 space-y-2">
          <div className="skeleton h-7 w-28" />
          <div className="skeleton h-4 w-16" />
        </div>
      ) : (
        <>
          <div className="num mt-2 truncate text-xl font-semibold text-white sm:text-2xl">{value}</div>
          {sub && (
            <div className={`num mt-1 truncate text-xs ${tone === "pos" ? "text-pos" : tone === "neg" ? "text-neg" : "text-zinc-500"}`}>
              {sub}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Small bordered icon tile used on feature cards. */
export function IconTile({ children }: { children: ReactNode }) {
  return <span className="inline-flex w-fit self-start rounded-xl border border-white/[0.08] bg-white/[0.02] p-2.5 text-violet-300">{children}</span>;
}
