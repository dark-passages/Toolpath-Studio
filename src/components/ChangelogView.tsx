import { useMemo, useState } from 'react';
import { Sparkles } from 'lucide-react';
import {
  CHANGELOG_ENTRIES,
  type ChangeCategory,
} from '../data/changelog';
import { useI18n } from '../i18n/LanguageContext';

const CATEGORY_STYLES: Record<ChangeCategory, string> = {
  new: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400',
  improved: 'border-sky-500/40 bg-sky-500/10 text-sky-400',
  fixed: 'border-amber-500/40 bg-amber-500/10 text-amber-400',
};

export function ChangelogView() {
  const { t } = useI18n();
  const [filter, setFilter] = useState<'all' | ChangeCategory>('all');

  const categoryLabel = (cat: ChangeCategory) =>
    cat === 'new'
      ? t.updatesCatNew
      : cat === 'improved'
      ? t.updatesCatImproved
      : t.updatesCatFixed;

  const filteredReleases = useMemo(() => {
    if (filter === 'all') return CHANGELOG_ENTRIES;
    return CHANGELOG_ENTRIES.map((release) => ({
      ...release,
      changes: release.changes.filter((c) => c.category === filter),
    })).filter((release) => release.changes.length > 0);
  }, [filter]);

  const counts = useMemo(() => {
    let all = 0;
    let added = 0;
    let improved = 0;
    let fixed = 0;
    for (const r of CHANGELOG_ENTRIES) {
      for (const c of r.changes) {
        all++;
        if (c.category === 'new') added++;
        else if (c.category === 'improved') improved++;
        else fixed++;
      }
    }
    return { all, new: added, improved, fixed };
  }, []);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#0f1115]">
      <div className="max-w-[1100px] mx-auto px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <Sparkles className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <h1 className="text-xl font-semibold text-slate-100">{t.updatesTitle}</h1>
              <p className="text-xs text-slate-400 mt-1">{t.updatesSubtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-1 bg-[#161920] border border-[#262b36] rounded-md p-1 text-xs">
            {(['all', 'new', 'improved', 'fixed'] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap ${
                  filter === key
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {key === 'all' ? t.updatesFilterAll : categoryLabel(key)}{' '}
                <span className="font-mono tabular-nums opacity-80">
                  {counts[key]}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-5">
          {filteredReleases.map((release, idx) => (
            <section
              key={release.version}
              className="bg-[#161920] border border-[#262b36] rounded-xl p-6 space-y-4"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-[#262b36]">
                <div className="flex flex-wrap items-baseline gap-2.5">
                  <span className="font-mono tabular-nums text-xs font-semibold px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-400">
                    v{release.version}
                  </span>
                  <h2 className="text-base font-semibold text-slate-100">
                    {release.title}
                  </h2>
                  {idx === 0 && filter === 'all' && (
                    <span className="text-[11px] font-medium text-emerald-400">
                      {t.updatesLatest}
                    </span>
                  )}
                </div>
                <span className="font-mono tabular-nums text-xs text-slate-500">
                  {release.date}
                </span>
              </div>

              <p className="text-xs text-slate-400 leading-relaxed">
                {release.summary}
              </p>

              <ul className="space-y-2.5">
                {release.changes.map((item, i) => (
                  <li
                    key={`${release.version}-${i}`}
                    className="flex items-start gap-3 text-xs leading-relaxed"
                  >
                    <span
                      className={`shrink-0 w-[68px] text-center py-0.5 rounded border text-[10px] font-medium uppercase tracking-wide mt-0.5 ${CATEGORY_STYLES[item.category]}`}
                    >
                      {categoryLabel(item.category)}
                    </span>
                    <span className="text-slate-200">{item.text}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
