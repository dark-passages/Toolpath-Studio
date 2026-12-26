import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Eye,
  Info,
  Wrench,
} from 'lucide-react';
import type { DiagnosticIssue, DiagnosticSeverity, ParsedSvgDocument } from '../types/cnc';
import { useI18n } from '../i18n/LanguageContext';

interface DiagnosticsViewProps {
  document: ParsedSvgDocument;
  diagnostics: DiagnosticIssue[];
  onQuickFix: (issue: DiagnosticIssue) => void;
  onFixAllSafe: () => void;
  onDismiss: (id: string) => void;
  onShowOnCanvas: (pathId: string) => void;
  onUploadSvg: () => void;
}

export function DiagnosticsView({
  document,
  diagnostics,
  onQuickFix,
  onFixAllSafe,
  onDismiss,
  onShowOnCanvas,
  onUploadSvg,
}: DiagnosticsViewProps) {
  const { t } = useI18n();
  const [filter, setFilter] = useState<'all' | DiagnosticSeverity>('all');

  const counts = useMemo(() => {
    return {
      error: diagnostics.filter((d) => d.severity === 'error').length,
      warning: diagnostics.filter((d) => d.severity === 'warning').length,
      info: diagnostics.filter((d) => d.severity === 'info').length,
      fixable: diagnostics.filter((d) => !!d.fixType).length,
    };
  }, [diagnostics]);

  const filtered = diagnostics.filter((d) => filter === 'all' || d.severity === filter);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#0f1115]">
      <div className="max-w-[1280px] mx-auto px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-100">{t.diagTitle}</h1>
            <p className="text-xs text-slate-400 mt-1">
              <span className="text-slate-200 font-medium">{document.fileName}</span>{' '}
              ({document.paths.length} · {document.widthMm} × {document.heightMm} mm)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onUploadSvg}
              className="px-3.5 py-2 bg-[#1f2430] hover:bg-[#2a3140] text-slate-100 text-xs font-medium rounded-md transition-colors whitespace-nowrap"
            >
              {t.diagImportDifferent}
            </button>
            {counts.fixable > 0 && (
              <button
                onClick={onFixAllSafe}
                className="px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Wrench className="w-3.5 h-3.5" />
                {t.diagApplyAllFixes} ({counts.fixable})
              </button>
            )}
          </div>
        </div>

        {/* Summary strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-[#161920] border border-[#262b36] rounded-lg p-4">
            <div className="text-xs text-slate-400">{t.diagBlockingErrors}</div>
            <div className={`text-2xl font-mono tabular-nums font-semibold mt-1 ${counts.error > 0 ? 'text-red-400' : 'text-slate-100'}`}>
              {counts.error}
            </div>
          </div>
          <div className="bg-[#161920] border border-[#262b36] rounded-lg p-4">
            <div className="text-xs text-slate-400">{t.diagPathWarnings}</div>
            <div className={`text-2xl font-mono tabular-nums font-semibold mt-1 ${counts.warning > 0 ? 'text-amber-400' : 'text-slate-100'}`}>
              {counts.warning}
            </div>
          </div>
          <div className="bg-[#161920] border border-[#262b36] rounded-lg p-4">
            <div className="text-xs text-slate-400">{t.diagAdvisories}</div>
            <div className="text-2xl font-mono tabular-nums font-semibold text-sky-400 mt-1">
              {counts.info}
            </div>
          </div>
          <div className="bg-[#161920] border border-[#262b36] rounded-lg p-4">
            <div className="text-xs text-slate-400">{t.diagAutoFixable}</div>
            <div className="text-2xl font-mono tabular-nums font-semibold text-emerald-400 mt-1">
              {counts.fixable}
            </div>
          </div>
        </div>

        {/* Filter segmented control */}
        <div className="flex items-center gap-1 bg-[#161920] border border-[#262b36] rounded-md p-1 w-fit">
          {(['all', 'error', 'warning', 'info'] as const).map((sev) => (
            <button
              key={sev}
              onClick={() => setFilter(sev)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                filter === sev
                  ? 'bg-[#262b36] text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {sev === 'all'
                ? `${t.sevAll} (${diagnostics.length})`
                : `${sev === 'error' ? t.sevError : sev === 'warning' ? t.sevWarning : t.sevInfo} (${counts[sev]})`}
            </button>
          ))}
        </div>

        {/* Issues list */}
        {filtered.length === 0 ? (
          <div className="bg-[#161920] border border-[#262b36] rounded-xl p-10 text-center space-y-2">
            <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
            <h2 className="text-sm font-semibold text-slate-100">{t.diagEmptyTitle}</h2>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              {t.diagEmptyBody}
            </p>
          </div>
        ) : (
          <div className="bg-[#161920] border border-[#262b36] rounded-xl divide-y divide-[#222733]">
            {filtered.map((issue) => (
              <div
                key={issue.id}
                className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-[#1a1e27] transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  {issue.severity === 'error' ? (
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  ) : issue.severity === 'warning' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  ) : (
                    <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-slate-100">{issue.title}</span>
                      <span className="text-[11px] font-mono text-slate-500">
                        {issue.severity}
                        {issue.elementTag ? ` · <${issue.elementTag}>` : ''}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">{issue.message}</p>
                    <p className="text-xs text-slate-500">{t.diagRecommendedFix}: {issue.suggestion}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 pl-7 md:pl-0">
                  {issue.pathId && (
                    <button
                      onClick={() => onShowOnCanvas(issue.pathId!)}
                      className="px-2.5 py-1.5 text-xs text-slate-300 hover:text-white bg-[#0f1115] border border-[#262b36] rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      {t.diagLocate}
                    </button>
                  )}
                  {issue.fixType && (
                    <button
                      onClick={() => onQuickFix(issue)}
                      className="px-3 py-1.5 text-xs font-medium bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      {issue.fixLabel || t.diagFix}
                    </button>
                  )}
                  <button
                    onClick={() => onDismiss(issue.id)}
                    className="px-2 py-1.5 text-xs text-slate-500 hover:text-slate-300 transition-colors whitespace-nowrap"
                  >
                    {t.diagIgnore}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
