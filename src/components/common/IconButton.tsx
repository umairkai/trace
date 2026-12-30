import type { ButtonHTMLAttributes, ReactNode } from 'react';

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly label: string;
  readonly shortcut?: string;
  readonly active?: boolean;
  readonly variant?: 'ghost' | 'primary' | 'subtle';
  readonly children: ReactNode;
}

export function IconButton({
  label,
  shortcut,
  active = false,
  variant = 'ghost',
  className = '',
  children,
  ...rest
}: IconButtonProps) {
  const titleText = shortcut ? `${label} (${shortcut})` : label;

  const variantClasses =
    variant === 'primary'
      ? 'bg-accent text-insomnia hover:bg-accent-soft border border-accent/40 font-medium'
      : variant === 'subtle'
        ? active
          ? 'bg-accent-dim/80 text-accent-soft border border-accent/40'
          : 'bg-surface-elevated text-ink-muted hover:text-ink hover:bg-surface-hover border border-line'
        : active
          ? 'bg-accent-dim/70 text-accent-soft border border-transparent'
          : 'text-ink-muted hover:text-ink hover:bg-surface-hover border border-transparent';

  return (
    <button
      type="button"
      aria-label={label}
      title={titleText}
      className={[
        'trace-press inline-flex items-center justify-center gap-1.5 rounded-xs text-xs leading-none cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed disabled:pointer-events-none',
        variantClasses,
        className,
      ].join(' ')}
      {...rest}
    >
      {children}
    </button>
  );
}
