import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

type Kind = 'location' | 'category';

interface Option {
  value: string;
  label: string;
}

export interface LookupState {
  /** What is typed in the box. */
  text: string;
  /** The chosen option's value (location id or category key), or '' when nothing is chosen. */
  value: string;
}

interface Props {
  kind: Kind;
  label: string;
  /** `name` of the visible text input (omit when only the hidden value should be submitted). */
  name?: string;
  /** `name` of the hidden input that carries the selected value (location id or category key). */
  hiddenName: string;
  placeholder?: string;
  testId: string;
  /** Called whenever the text or the chosen option changes. */
  onChange?: (state: LookupState) => void;
}

// Options come from our own API. Serializable props only (Astro islands), so mapping lives here.
const SOURCES: Record<Kind, { endpoint: string; toOptions: (body: unknown) => Option[] }> = {
  location: {
    endpoint: '/api/locations',
    toOptions: (body) =>
      ((body as { locations?: { id: number; full_name: string }[] }).locations ?? []).map((l) => ({
        value: String(l.id),
        label: l.full_name,
      })),
  },
  category: {
    endpoint: '/api/categories',
    toOptions: (body) =>
      ((body as { categories?: { category_key: string; display_name: string }[] }).categories ?? []).map((c) => ({
        value: c.category_key,
        label: c.display_name,
      })),
  },
};

const MIN_CHARS = 2;
const DEBOUNCE_MS = 200;

/** Accessible autocomplete (ARIA combobox) for locations and categories. */
export default function LookupCombobox({ kind, label, name, hiddenName, placeholder, testId, onChange }: Props) {
  const source = SOURCES[kind];
  const uid = useId();
  const listId = `${uid}-list`;
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<Option[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [selected, setSelected] = useState<string>('');
  const [status, setStatus] = useState('');
  const [hydrated, setHydrated] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  // A slow answer must not reopen the list after the user has moved on to another field.
  const focusedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setHydrated(true);
    return () => {
      abortRef.current?.abort();
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  function search(text: string) {
    if (timerRef.current) clearTimeout(timerRef.current);
    abortRef.current?.abort();
    if (text.trim().length < MIN_CHARS) {
      setOptions([]);
      setOpen(false);
      setStatus('');
      return;
    }
    timerRef.current = setTimeout(async () => {
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const response = await fetch(`${source.endpoint}?q=${encodeURIComponent(text.trim())}`, {
          signal: controller.signal,
          headers: { accept: 'application/json' },
        });
        if (!response.ok) throw new Error(String(response.status));
        const next = source.toOptions(await response.json());
        setOptions(next);
        setActive(next.length ? 0 : -1);
        setOpen(focusedRef.current);
        setStatus(next.length === 1 ? '1 suggestion' : `${next.length} suggestions`);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setOptions([]);
        setOpen(false);
        setStatus('Suggestions are unavailable right now');
      }
    }, DEBOUNCE_MS);
  }

  function choose(option: Option) {
    setQuery(option.label);
    setSelected(option.value);
    onChange?.({ text: option.label, value: option.value });
    setOpen(false);
    setOptions([]);
    setActive(-1);
    setStatus(`${option.label} selected`);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!options.length) return;
      event.preventDefault();
      setOpen(true);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (current + step + options.length) % options.length);
    } else if (event.key === 'Enter') {
      if (open && active >= 0 && options[active]) {
        event.preventDefault();
        choose(options[active]);
      }
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  }

  const activeId = open && active >= 0 ? `${uid}-opt-${active}` : undefined;

  return (
    <div className="relative flex flex-1 flex-col gap-1 text-sm" data-hydrated={hydrated ? 'true' : 'false'}>
      <label htmlFor={`${uid}-input`}>{label}</label>
      <input
        id={`${uid}-input`}
        className="input"
        type="text"
        name={name}
        value={query}
        placeholder={placeholder}
        autoComplete="off"
        maxLength={80}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        data-testid={testId}
        onChange={(event) => {
          setQuery(event.target.value);
          setSelected('');
          onChange?.({ text: event.target.value, value: '' });
          search(event.target.value);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          focusedRef.current = false;
          setOpen(false);
        }}
        onFocus={() => {
          focusedRef.current = true;
          if (options.length > 0) setOpen(true);
        }}
      />
      <input type="hidden" name={hiddenName} value={selected} data-testid={`${testId}-value`} />
      <ul
        id={listId}
        role="listbox"
        aria-label={`${label} suggestions`}
        hidden={!open}
        className="absolute top-full z-10 mt-1 max-h-64 w-full overflow-auto border border-(--lf-border) bg-surface"
      >
        {options.map((option, index) => (
          <li
            key={option.value}
            id={`${uid}-opt-${index}`}
            role="option"
            aria-selected={index === active}
            data-testid={`${testId}-option`}
            className={`cursor-pointer px-4 py-2 ${index === active ? 'bg-raised' : ''}`}
            // mousedown (not click) so the input keeps focus and onBlur does not close the list first.
            onMouseDown={(event) => {
              event.preventDefault();
              choose(option);
            }}
            onMouseEnter={() => setActive(index)}
          >
            {option.label}
          </li>
        ))}
      </ul>
      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>
    </div>
  );
}
