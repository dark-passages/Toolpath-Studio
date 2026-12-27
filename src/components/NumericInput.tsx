import { useEffect, useState, type FocusEvent, type KeyboardEvent } from 'react';

export interface NumericInputProps {
  /** Committed numeric value. Pass undefined only when intentionally blank (e.g. mixed multi-selection). */
  value: number | undefined;
  /** Called on blur or Enter with the parsed and clamped numeric value. */
  onCommit: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Value used when an empty/invalid input is committed and allowEmpty is false. */
  fallback?: number;
  integer?: boolean;
  /** Optional max decimal places when formatting/rounding on commit. */
  decimals?: number;
  /** If true, committing an empty string invokes onCommitEmpty instead of reverting. */
  allowEmpty?: boolean;
  onCommitEmpty?: () => void;
  placeholder?: string;
  className?: string;
  title?: string;
  disabled?: boolean;
  'aria-label'?: string;
}

function formatNum(val: number | undefined, decimals?: number): string {
  if (val === undefined || !Number.isFinite(val)) return '';
  if (decimals !== undefined) {
    return String(Number(val.toFixed(decimals)));
  }
  return String(Number(val.toFixed(6)));
}

export function NumericInput({
  value,
  onCommit,
  min,
  max,
  fallback,
  integer = false,
  decimals,
  allowEmpty = false,
  onCommitEmpty,
  placeholder,
  className,
  title,
  disabled = false,
  'aria-label': ariaLabel,
}: NumericInputProps) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<string>(() => formatNum(value, decimals));

  useEffect(() => {
    if (!focused) {
      setDraft(formatNum(value, decimals));
    }
  }, [value, decimals, focused]);

  const commitDraft = (raw: string) => {
    const trimmed = raw.trim().replace(',', '.');
    if (trimmed === '') {
      if (allowEmpty && onCommitEmpty) {
        onCommitEmpty();
        setDraft('');
        return;
      }
      if (value !== undefined && Number.isFinite(value)) {
        setDraft(formatNum(value, decimals));
        return;
      }
      if (fallback !== undefined && Number.isFinite(fallback)) {
        let next = fallback;
        if (integer) next = Math.round(next);
        if (min !== undefined && next < min) next = min;
        if (max !== undefined && next > max) next = max;
        onCommit(next);
        setDraft(formatNum(next, decimals));
      }
      return;
    }

    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(formatNum(value, decimals));
      return;
    }

    let next = parsed;
    if (integer) next = Math.round(next);
    if (min !== undefined && next < min) next = min;
    if (max !== undefined && next > max) next = max;
    if (decimals !== undefined && !integer) {
      next = Number(next.toFixed(decimals));
    }
    onCommit(next);
    setDraft(formatNum(next, decimals));
  };

  const handleFocus = (e: FocusEvent<HTMLInputElement>) => {
    setFocused(true);
    setDraft(formatNum(value, decimals));
    // Allow quick editing of existing values
    void e;
  };

  const handleBlur = () => {
    setFocused(false);
    commitDraft(draft);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      setDraft(formatNum(value, decimals));
      setFocused(false);
      e.currentTarget.blur();
    }
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      disabled={disabled}
      value={focused && !disabled ? draft : formatNum(value, decimals)}
      placeholder={placeholder}
      title={title}
      aria-label={ariaLabel}
      className={className}
      onFocus={handleFocus}
      onChange={(e) => {
        if (!disabled) setDraft(e.target.value);
      }}
      onBlur={() => {
        if (!disabled) handleBlur();
      }}
      onKeyDown={handleKeyDown}
    />
  );
}
