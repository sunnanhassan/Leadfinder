import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { formatLocation, formatRating, isActiveStatus, safeHttpUrl, statusLabel } from '../../lib/ui/format';
import {
  fetchResults,
  fetchSearch,
  listSearches,
  searchTitle,
  startSearch,
  type ResultRow,
  type SearchSummary,
} from '../../lib/ui/search-api';
import LookupCombobox, { type LookupState } from './LookupCombobox';

const DEPTHS = [100, 300, 500, 700] as const;
type Depth = (typeof DEPTHS)[number];
const POLL_MS = 1000;
const POLL_LIMIT = 300; // about five minutes
const PAGE = 50;

const EMPTY: LookupState = { text: '', value: '' };

/** The whole search screen: form, live progress, results table and history. */
export default function SearchApp() {
  const [niche, setNiche] = useState<LookupState>(EMPTY);
  const [location, setLocation] = useState<LookupState>(EMPTY);
  const [depth, setDepth] = useState<Depth>(100);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [active, setActive] = useState<SearchSummary | null>(null);
  const [results, setResults] = useState<ResultRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [history, setHistory] = useState<SearchSummary[]>([]);
  const polling = useRef(0);

  const busy = submitting || (active ? isActiveStatus(active.status) : false);
  const canSubmit = !busy && niche.text.trim().length > 0 && location.value !== '';

  const refreshHistory = useCallback(async () => setHistory(await listSearches(10)), []);

  const loadResults = useCallback(async (searchId: string, offset: number) => {
    const page = await fetchResults(searchId, offset, PAGE);
    if (!page) return;
    setTotal(page.total);
    setResults((current) => (offset === 0 ? page.results : [...current, ...page.results]));
  }, []);

  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory]);

  // Follow a running search until it finishes, then load its results.
  const follow = useCallback(
    async (first: SearchSummary) => {
      const token = ++polling.current;
      let current = first;
      setActive(current);
      for (let i = 0; i < POLL_LIMIT && isActiveStatus(current.status); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        if (polling.current !== token) return; // another search took over
        const next = await fetchSearch(current.id);
        if (next) {
          current = next;
          setActive(next);
        }
      }
      if (polling.current !== token) return;
      if (current.status === 'completed') await loadResults(current.id, 0);
      void refreshHistory();
    },
    [loadResults, refreshHistory]
  );

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    setResults([]);
    setTotal(0);
    const outcome = await startSearch({
      keyword: niche.text,
      exactCategoryKey: niche.value || null,
      locationId: Number(location.value),
      depth,
    });
    setSubmitting(false);
    if (!outcome.ok) {
      setError(outcome.message);
      return;
    }
    void refreshHistory();
    void follow({ ...outcome.search, location: { name: location.text.split(',')[0], region_code: null } });
  }

  async function openPast(search: SearchSummary) {
    polling.current += 1; // stop following any running search
    setError(null);
    setActive(search);
    setResults([]);
    setTotal(0);
    if (isActiveStatus(search.status)) void follow(search);
    else if (search.status === 'completed') await loadResults(search.id, 0);
  }

  async function loadMore() {
    if (!active) return;
    setLoadingMore(true);
    await loadResults(active.id, results.length);
    setLoadingMore(false);
  }

  return (
    <div className="flex flex-col gap-8">
      <form className="card flex flex-col gap-4" onSubmit={onSubmit} data-testid="search-form">
        <div className="flex flex-col gap-4 md:flex-row md:items-end">
          <LookupCombobox
            kind="category"
            label="Niche"
            name="keyword"
            hiddenName="exact_category_key"
            placeholder="Plumber, dentist, roofer"
            testId="niche"
            onChange={setNiche}
          />
          <LookupCombobox kind="location" label="Location" hiddenName="location_id" placeholder="City, state or province" testId="location" onChange={setLocation} />
          <label className="flex flex-col gap-1 text-sm md:w-44">
            Depth
            <select className="input" value={depth} onChange={(event) => setDepth(Number(event.target.value) as Depth)} data-testid="depth">
              {DEPTHS.map((value) => (
                <option key={value} value={value}>
                  Up to {value} results
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn-primary" disabled={!canSubmit} aria-disabled={!canSubmit} data-testid="search-submit">
            {submitting ? 'Starting…' : 'Search'}
          </button>
        </div>
        <p className="text-sm text-muted">A search holds up to {depth} credits and charges only for the businesses it finds. The rest is refunded.</p>
        {error && (
          <p className="border border-(--lf-accent) p-3 text-sm" role="alert" data-testid="search-error">
            {error}
          </p>
        )}
      </form>

      <section aria-labelledby="results-heading" className="flex flex-col gap-4" data-testid="results-section">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="results-heading" className="text-xl">
            {active ? searchTitle(active) : 'Results'}
          </h2>
          {active && (
            <span className="badge" data-testid="search-status" data-status={active.status}>
              {statusLabel(active.status)}
            </span>
          )}
        </div>

        <p className="text-sm text-muted" role="status" aria-live="polite" data-testid="search-summary">
          {!active && 'Run a search to see businesses here.'}
          {active && isActiveStatus(active.status) && `Holding ${active.credits_reserved} credits while the search runs…`}
          {active?.status === 'completed' && `Found ${active.results_count ?? 0} businesses. Charged ${active.credits_charged ?? 0} credits.`}
          {active?.status === 'failed' && `${active.error_message ?? 'The search failed.'} You were not charged.`}
        </p>

        {results.length > 0 && (
          <div className="overflow-x-auto border border-(--lf-hairline)">
            <table className="w-full min-w-[720px] border-collapse text-left text-sm" data-testid="results-table">
              <caption className="sr-only">Businesses found by this search</caption>
              <thead>
                <tr className="border-b border-(--lf-hairline) text-muted">
                  {['#', 'Business', 'Category', 'Phone', 'Website', 'Rating', 'Location'].map((heading) => (
                    <th key={heading} scope="col" className="px-4 py-3 text-[13px] font-medium">
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {results.map((row) => {
                  const site = safeHttpUrl(row.website);
                  return (
                    <tr key={row.id} className="table-row" data-testid="result-row">
                      <td className="px-4 py-3 text-muted">{row.rank}</td>
                      <td className="px-4 py-3 font-medium">{row.name}</td>
                      <td className="px-4 py-3">{row.category ?? '-'}</td>
                      <td className="px-4 py-3">{row.phone ?? '-'}</td>
                      <td className="px-4 py-3">
                        {site ? (
                          <a className="underline" href={site} target="_blank" rel="noopener noreferrer">
                            {row.domain ?? site}
                          </a>
                        ) : (
                          <span className="text-muted">No website</span>
                        )}
                      </td>
                      <td className="px-4 py-3">{formatRating(row.rating, row.review_count)}</td>
                      <td className="px-4 py-3">{formatLocation(row.city, row.region)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {results.length > 0 && (
          <div className="flex items-center justify-between text-sm text-muted">
            <span data-testid="results-count">
              Showing {results.length} of {total}
            </span>
            {results.length < total && (
              <button type="button" className="btn-filled" onClick={loadMore} disabled={loadingMore} data-testid="load-more">
                {loadingMore ? 'Loading…' : 'Load more'}
              </button>
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="history-heading" className="flex flex-col gap-3">
        <h2 id="history-heading" className="text-xl">
          Search history
        </h2>
        {history.length === 0 ? (
          <p className="text-sm text-muted" data-testid="history-empty">
            No searches yet. Your searches will be listed here.
          </p>
        ) : (
          <ul className="flex flex-col border border-(--lf-hairline)" data-testid="history-list">
            {history.map((search) => (
              <li key={search.id} className="table-row">
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left text-sm"
                  onClick={() => void openPast(search)}
                  aria-label={`Open search ${searchTitle(search)}`}
                  data-testid="history-item"
                >
                  <span className="font-medium">{searchTitle(search)}</span>
                  <span className="flex items-center gap-3 text-muted">
                    <span>{search.results_count ?? '-'} found</span>
                    <span className="badge" data-status={search.status}>
                      {statusLabel(search.status)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
