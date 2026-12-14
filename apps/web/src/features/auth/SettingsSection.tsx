import type { ReactNode } from 'react';
import { Card } from '../../components/ui/Card';

/** A settings block: title and explanation on the left, the controls in a card on the right. */
export function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="grid gap-4 border-t border-line pt-8 first:border-t-0 first:pt-0 md:grid-cols-[minmax(0,15rem)_1fr] md:gap-10"
    >
      <div>
        <h2 id={id} className="text-sm font-semibold text-fg">
          {title}
        </h2>
        <p className="mt-1 text-[13px] text-fg-muted">{description}</p>
      </div>
      <Card className="p-5">{children}</Card>
    </section>
  );
}
