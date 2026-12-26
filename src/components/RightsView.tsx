import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, FileText, Loader2, Plus, Printer, ShieldCheck, Trash2, Wand2 } from 'lucide-react';
import { Track } from '../types';
import { HUMAN_CONTRIBUTION_OPTIONS, LICENSE_TIERS } from '../data/defaultCatalog';
import {
  buildCommercialLicenseDoc,
  buildUscoStatement,
  calcHumanAuthorshipSummary,
  downloadBlob,
  slugify,
} from '../utils/rightsDocs';

interface RightsViewProps {
  activeTrack: Track;
  hasAudioFile: boolean;
  isHashing: boolean;
  onComputeHash: () => Promise<void>;
  onUpdateTrack: (updater: (track: Track) => Track, logNote?: string, logCategory?: 'Rights') => void;
}

export const RightsView: React.FC<RightsViewProps> = ({
  activeTrack,
  hasAudioFile,
  isHashing,
  onComputeHash,
  onUpdateTrack,
}) => {
  const [polishedStatement, setPolishedStatement] = useState<string | null>(null);
  const [polishing, setPolishing] = useState(false);
  const [polishError, setPolishError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const summary = useMemo(
    () => calcHumanAuthorshipSummary(activeTrack, hasAudioFile),
    [activeTrack, hasAudioFile]
  );

  const baseUscoStatement = useMemo(
    () => buildUscoStatement(activeTrack, hasAudioFile),
    [activeTrack, hasAudioFile]
  );

  const displayUsco = polishedStatement || baseUscoStatement;
  const licenseDoc = useMemo(() => buildCommercialLicenseDoc(activeTrack), [activeTrack]);
  const splitTotal = activeTrack.splits.reduce((acc, s) => acc + Number(s.pct || 0), 0);
  const splitValid = Math.abs(splitTotal - 100) < 0.01;

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // clipboard blocked
    }
  };

  const handlePolishStatement = async () => {
    setPolishing(true);
    setPolishError(null);
    try {
      const res = await fetch('/api/studio/usco-statement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ track: activeTrack }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not draft USCO statement.');
      setPolishedStatement(data.statement);
      onUpdateTrack((t) => t, 'Drafted polished USCO Form SR/PA disclosure narrative', 'Rights');
    } catch (err) {
      setPolishError(err instanceof Error ? err.message : 'Unable to reach server.');
    } finally {
      setPolishing(false);
    }
  };

  const handleDownloadCert = () => {
    const cert = {
      label: activeTrack.labelName,
      title: activeTrack.title,
      isrc: activeTrack.isrc,
      upc: activeTrack.upc,
      pro: activeTrack.proAffiliation,
      sha256: activeTrack.sha256,
      authorshipSummary: summary,
      humanContributions: activeTrack.contributions,
      auditLog: activeTrack.edits,
      splits: activeTrack.splits,
      uscoStatement: displayUsco,
      generatedAt: new Date().toISOString(),
    };
    downloadBlob(
      new Blob([JSON.stringify(cert, null, 2)], { type: 'application/json' }),
      `${activeTrack.isrc || slugify(activeTrack.title)}-rights-certificate.json`
    );
  };

  const toggleContribution = (opt: string) => {
    onUpdateTrack(
      (t) => {
        const exists = t.contributions.includes(opt);
        return {
          ...t,
          contributions: exists ? t.contributions.filter((c) => c !== opt) : [...t.contributions, opt],
        };
      },
      'Updated USCO human authorship contribution declarations',
      'Rights'
    );
  };

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2 items-start">
      {/* LEFT: USCO Copyright & Authorship Builder */}
      <section className="space-y-6 rounded-xl border border-[#262b35] bg-[#14171d] p-6">
        <div className="space-y-2 border-b border-[#232833] pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="flex items-center gap-2 text-lg font-semibold text-[#f2f1ed]">
              <ShieldCheck className="h-5 w-5 text-[#e59a2b]" />
              Copyright &amp; human authorship
            </h1>
            <span className="text-xs font-mono tabular-nums text-[#34b368]">
              Documentation {summary.readiness}% complete
            </span>
          </div>
          <p className="text-xs leading-relaxed text-[#9aa3b2]">
            Under U.S. Copyright Office guidance, purely prompt-generated output is not copyrightable, while human-authored lyrics, recordings, arrangement choices, and manual DAW edits are. Every edit you make in New Dawn Studio is logged below.
          </p>
        </div>

        {/* Metadata fields */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="meta-isrc" className="mb-1.5 block text-xs font-medium text-[#c5ccd6]">
              ISRC code
            </label>
            <input
              id="meta-isrc"
              type="text"
              value={activeTrack.isrc}
              onChange={(e) => onUpdateTrack((t) => ({ ...t, isrc: e.target.value }))}
              className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 font-mono text-sm text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="meta-upc" className="mb-1.5 block text-xs font-medium text-[#c5ccd6]">
              UPC / Release ID
            </label>
            <input
              id="meta-upc"
              type="text"
              value={activeTrack.upc}
              onChange={(e) => onUpdateTrack((t) => ({ ...t, upc: e.target.value }))}
              className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 font-mono text-sm text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="meta-label" className="mb-1.5 block text-xs font-medium text-[#c5ccd6]">
              Record label / publisher
            </label>
            <input
              id="meta-label"
              type="text"
              value={activeTrack.labelName}
              onChange={(e) => onUpdateTrack((t) => ({ ...t, labelName: e.target.value }))}
              className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-sm text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="meta-pro" className="mb-1.5 block text-xs font-medium text-[#c5ccd6]">
              PRO affiliation
            </label>
            <select
              id="meta-pro"
              value={activeTrack.proAffiliation}
              onChange={(e) => onUpdateTrack((t) => ({ ...t, proAffiliation: e.target.value }))}
              className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-sm text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
            >
              <option value="BMI">BMI</option>
              <option value="ASCAP">ASCAP</option>
              <option value="SESAC">SESAC</option>
              <option value="GMR">GMR</option>
              <option value="Pending Registration">Pending Registration</option>
            </select>
          </div>
        </div>

        {/* Human Contributions Checklist */}
        <div className="space-y-2.5">
          <h2 className="text-sm font-semibold text-[#f2f1ed]">Declared contributions for Form SR / PA</h2>
          <div className="divide-y divide-[#20252f] rounded-lg border border-[#232833] bg-[#0d0f12]/70 px-3">
            {HUMAN_CONTRIBUTION_OPTIONS.map((opt) => {
              const checked = activeTrack.contributions.includes(opt);
              return (
                <label key={opt} className="flex cursor-pointer items-start gap-3 py-2.5 text-xs text-[#d5dbe6]">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleContribution(opt)}
                    className="mt-0.5 h-4 w-4 accent-[#e59a2b]"
                  />
                  <span className="leading-relaxed">{opt}</span>
                </label>
              );
            })}
          </div>
        </div>

        {/* Audit Log */}
        <div className="space-y-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#f2f1ed]">Timestamped edit audit log</h2>
            <span className="text-xs text-[#8d96a6] font-mono tabular-nums">
              {summary.humanEdits} human · {summary.hybridEdits} hybrid · {summary.aiEdits} AI
            </span>
          </div>
          <div className="max-h-52 overflow-y-auto divide-y divide-[#20252f] rounded-lg border border-[#232833] bg-[#0d0f12] px-3">
            {activeTrack.edits.map((entry) => (
              <div key={entry.id} className="py-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-2 text-[#8d96a6]">
                  <span
                    className={`font-semibold ${
                      entry.actor === 'Human'
                        ? 'text-[#34b368]'
                        : entry.actor === 'Hybrid'
                        ? 'text-[#e59a2b]'
                        : 'text-[#6aa8d4]'
                    }`}
                  >
                    {entry.actor}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{entry.category}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{entry.ts}</span>
                </div>
                <p className="mt-0.5 text-[#d5dbe6]">{entry.note}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Hash & Certificate actions */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[#9aa3b2]">Master SHA-256 fingerprint</span>
            <span className="truncate max-w-[300px] font-mono text-[#c5ccd6]" title={activeTrack.sha256}>
              {activeTrack.sha256}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={isHashing}
              onClick={() => void onComputeHash()}
              className="flex items-center gap-2 rounded-lg bg-[#e59a2b] px-4 py-2 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#f0ab42] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {isHashing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {isHashing ? 'Computing hash...' : 'Compute SHA-256 proof'}
            </button>
            <button
              type="button"
              onClick={handleDownloadCert}
              className="flex items-center gap-2 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-3.5 py-2 text-xs font-medium text-[#f2f1ed] transition-colors hover:border-[#4b5567] whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Download certificate JSON
            </button>
          </div>
        </div>

        {/* USCO Statement Box */}
        <div className="space-y-2.5 border-t border-[#232833] pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#f2f1ed]">USCO eCO registration statement</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={polishing}
                onClick={() => void handlePolishStatement()}
                className="flex items-center gap-1.5 text-xs font-medium text-[#e59a2b] hover:text-[#f0ab42] disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {polishing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                Polish statement
              </button>
              <button
                type="button"
                onClick={() => void copyText('usco', displayUsco)}
                className="flex items-center gap-1 text-xs text-[#9aa3b2] hover:text-[#f2f1ed] cursor-pointer whitespace-nowrap"
              >
                {copiedId === 'usco' ? <Check className="h-3.5 w-3.5 text-[#34b368]" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedId === 'usco' ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
          {polishError && <p className="text-xs text-[#fca5a5]">{polishError}</p>}
          <pre className="print-doc max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[#232833] bg-[#0b0d11] p-4 font-mono text-xs leading-relaxed text-[#d5e0ee]">
            {displayUsco}
          </pre>
        </div>
      </section>

      {/* RIGHT: Commercial License & Split-Sheet Forge */}
      <section className="space-y-6 rounded-xl border border-[#262b35] bg-[#14171d] p-6">
        <div className="space-y-2 border-b border-[#232833] pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-[#f2f1ed]">
              <FileText className="h-5 w-5 text-[#6aa8d4]" />
              Commercial licensing &amp; splits
            </h2>
            <span className="text-xs text-[#8d96a6]">{activeTrack.labelName}</span>
          </div>
          <p className="text-xs leading-relaxed text-[#9aa3b2]">
            Generate sync, lease, or exclusive buyout agreements paired with validated songwriter and producer publishing splits.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="lic-tier" className="mb-1.5 block text-xs font-medium text-[#c5ccd6]">
              License tier
            </label>
            <select
              id="lic-tier"
              value={activeTrack.license.tier}
              onChange={(e) =>
                onUpdateTrack((t) => ({ ...t, license: { ...t.license, tier: e.target.value } }))
              }
              className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-sm text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
            >
              {LICENSE_TIERS.map((tier) => (
                <option key={tier} value={tier}>
                  {tier}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="lic-fee" className="mb-1.5 block text-xs font-medium text-[#c5ccd6]">
              License fee (USD)
            </label>
            <input
              id="lic-fee"
              type="number"
              min={0}
              value={activeTrack.license.fee}
              onChange={(e) =>
                onUpdateTrack((t) => ({
                  ...t,
                  license: { ...t.license, fee: Math.max(0, Number(e.target.value)) },
                }))
              }
              className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 font-mono text-sm tabular-nums text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="lic-client" className="mb-1.5 block text-xs font-medium text-[#c5ccd6]">
              Licensee / client
            </label>
            <input
              id="lic-client"
              type="text"
              value={activeTrack.license.client}
              onChange={(e) =>
                onUpdateTrack((t) => ({ ...t, license: { ...t.license, client: e.target.value } }))
              }
              className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-sm text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="lic-territory" className="mb-1.5 block text-xs font-medium text-[#c5ccd6]">
              Territory
            </label>
            <input
              id="lic-territory"
              type="text"
              value={activeTrack.license.territory}
              onChange={(e) =>
                onUpdateTrack((t) => ({ ...t, license: { ...t.license, territory: e.target.value } }))
              }
              className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-sm text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="lic-term" className="mb-1.5 block text-xs font-medium text-[#c5ccd6]">
              Term
            </label>
            <input
              id="lic-term"
              type="text"
              value={activeTrack.license.term}
              onChange={(e) =>
                onUpdateTrack((t) => ({ ...t, license: { ...t.license, term: e.target.value } }))
              }
              className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-sm text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="lic-notes" className="mb-1.5 block text-xs font-medium text-[#c5ccd6]">
              Usage scope &amp; notes
            </label>
            <input
              id="lic-notes"
              type="text"
              value={activeTrack.license.usageNotes}
              onChange={(e) =>
                onUpdateTrack((t) => ({ ...t, license: { ...t.license, usageNotes: e.target.value } }))
              }
              className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-sm text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
            />
          </div>
        </div>

        {/* Splits Editor */}
        <div className="space-y-3 border-t border-[#232833] pt-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#f2f1ed]">Writer &amp; producer splits</h3>
            <span
              className={`text-xs font-mono tabular-nums font-medium ${
                splitValid ? 'text-[#34b368]' : 'text-[#e59a2b]'
              }`}
            >
              Total {splitTotal}% {splitValid ? '(balanced)' : '(must equal 100%)'}
            </span>
          </div>

          <div className="space-y-2">
            {activeTrack.splits.map((s, idx) => (
              <div key={s.id} className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_72px_68px_32px] items-center gap-2">
                <input
                  type="text"
                  aria-label="Collaborator name"
                  value={s.name}
                  placeholder="Name / entity"
                  onChange={(e) =>
                    onUpdateTrack((t) => ({
                      ...t,
                      splits: t.splits.map((item, i) => (i === idx ? { ...item, name: e.target.value } : item)),
                    }))
                  }
                  className="rounded-md border border-[#262b35] bg-[#0d0f12] px-2.5 py-1.5 text-xs text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
                />
                <input
                  type="text"
                  aria-label="Collaborator role"
                  value={s.role}
                  placeholder="Role"
                  onChange={(e) =>
                    onUpdateTrack((t) => ({
                      ...t,
                      splits: t.splits.map((item, i) => (i === idx ? { ...item, role: e.target.value } : item)),
                    }))
                  }
                  className="rounded-md border border-[#262b35] bg-[#0d0f12] px-2.5 py-1.5 text-xs text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
                />
                <input
                  type="text"
                  aria-label="Collaborator PRO"
                  value={s.pro}
                  placeholder="PRO"
                  onChange={(e) =>
                    onUpdateTrack((t) => ({
                      ...t,
                      splits: t.splits.map((item, i) => (i === idx ? { ...item, pro: e.target.value } : item)),
                    }))
                  }
                  className="rounded-md border border-[#262b35] bg-[#0d0f12] px-2 py-1.5 text-xs text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
                />
                <input
                  type="number"
                  aria-label="Split percentage"
                  min={0}
                  max={100}
                  value={s.pct}
                  onChange={(e) =>
                    onUpdateTrack((t) => ({
                      ...t,
                      splits: t.splits.map((item, i) =>
                        i === idx ? { ...item, pct: Number(e.target.value) } : item
                      ),
                    }))
                  }
                  className="rounded-md border border-[#262b35] bg-[#0d0f12] px-2 py-1.5 text-right font-mono text-xs tabular-nums text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={activeTrack.splits.length <= 1}
                  aria-label="Remove collaborator"
                  onClick={() =>
                    onUpdateTrack((t) => ({
                      ...t,
                      splits: t.splits.filter((_, i) => i !== idx),
                    }))
                  }
                  className="flex h-8 w-8 items-center justify-center rounded-md text-[#7f8899] hover:bg-[#d9534f]/15 hover:text-[#f87171] disabled:opacity-30 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              onUpdateTrack(
                (t) => ({
                  ...t,
                  splits: [
                    ...t.splits,
                    {
                      id: `sp-${Date.now()}`,
                      name: 'Collaborator',
                      role: 'Co-Writer',
                      pro: 'ASCAP',
                      ipi: '',
                      pct: 0,
                    },
                  ],
                }),
                'Added collaborator row to split sheet',
                'Rights'
              )
            }
            className="flex items-center gap-1.5 text-xs font-medium text-[#e59a2b] hover:text-[#f0ab42] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Add collaborator
          </button>
        </div>

        {/* Live Agreement Preview */}
        <div className="space-y-2.5 border-t border-[#232833] pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#f2f1ed]">Commercial agreement preview</h3>
            <button
              type="button"
              onClick={() => void copyText('lic', licenseDoc)}
              className="flex items-center gap-1 text-xs text-[#9aa3b2] hover:text-[#f2f1ed] cursor-pointer"
            >
              {copiedId === 'lic' ? <Check className="h-3.5 w-3.5 text-[#34b368]" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedId === 'lic' ? 'Copied' : 'Copy'}
            </button>
          </div>

          <pre className="print-doc max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[#232833] bg-[#0b0d11] p-4 font-mono text-xs leading-relaxed text-[#d5e0ee]">
            {licenseDoc}
          </pre>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() =>
                downloadBlob(
                  new Blob([licenseDoc], { type: 'text/plain;charset=utf-8' }),
                  `${activeTrack.isrc || slugify(activeTrack.title)}-commercial-license.txt`
                )
              }
              className="flex items-center gap-2 rounded-lg bg-[#e59a2b] px-4 py-2 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#f0ab42] whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Download agreement TXT
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-2 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-3.5 py-2 text-xs font-medium text-[#f2f1ed] transition-colors hover:border-[#4b5567] whitespace-nowrap cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              Print / save PDF
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
