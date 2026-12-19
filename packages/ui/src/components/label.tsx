import * as React from 'react';
import { cn } from '../lib/cn';

export function Label({
  className,
  ...props
}: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn(
        'block text-xs font-medium text-[var(--ink-secondary)]',
        className
      )}
      {...props}
    />
  );
}
