import { Track } from '../types';

export function nowTimestamp(): string {
  return new Date().toISOString().slice(0, 16).replace('T', ' ');
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'new-dawn-track';
}

export function calcHumanAuthorshipSummary(track: Track, hasAudioFile: boolean) {
  const humanEdits = track.edits.filter((e) => e.actor === 'Human').length;
  const hybridEdits = track.edits.filter((e) => e.actor === 'Hybrid').length;
  const aiEdits = track.edits.filter((e) => e.actor === 'AI-Assisted').length;
  const lyricWords = (track.lyrics || '').trim().split(/\s+/).filter(Boolean).length;
  const lyricLines = (track.lyrics || '')
    .split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('[')).length;

  let index = 15;
  index += Math.min(30, humanEdits * 6 + hybridEdits * 3);
  if (lyricWords >= 25) index += 25;
  else if (lyricWords >= 8) index += 12;
  if (hasAudioFile) index += 20;
  if (track.contributions.length >= 3) index += 10;

  return {
    humanEdits,
    hybridEdits,
    aiEdits,
    lyricWords,
    lyricLines,
    readiness: Math.min(100, index),
  };
}

export function buildUscoStatement(track: Track, hasAudioFile: boolean): string {
  const stats = calcHumanAuthorshipSummary(track, hasAudioFile);
  const excerpt = (track.lyrics || '')
    .split('\n')
    .filter((l) => l.trim())
    .slice(0, 5)
    .join('\n');

  return `U.S. COPYRIGHT OFFICE (eCO) SUPPORTING STATEMENT — FORM SR / PA
----------------------------------------------------------------
Work Title:             ${track.title}
Claimant / Label:       ${track.labelName || 'New Dawn Industries'}
ISRC:                   ${track.isrc}
UPC / Release ID:       ${track.upc}
PRO Affiliation:        ${track.proAffiliation}
Master SHA-256 Hash:    ${track.sha256}
Audit Events Logged:    ${stats.humanEdits} Human · ${stats.hybridEdits} Hybrid · ${stats.aiEdits} AI-Assisted

1. AUTHOR CREATED (Human-Authored Expressive Elements Claimed)
${track.contributions.map((c) => `   - ${c}`).join('\n') || '   - (Select applicable human contributions above)'}

2. LIMITATION OF CLAIM / AI-ASSISTED MATERIAL DISCLOSURE
This work was produced in New Dawn Studio using a hybrid creative workflow.
Where AI-assisted ideation or backing arrangement suggestions were used,
human authors exercised creative selection, structural arrangement, lyric
authorship, and manual DSP mixing/mastering adjustments. No copyright is
claimed in purely machine-generated elements standing alone.

3. LYRIC EXCERPT ON DEPOSIT (${stats.lyricWords} words)
${excerpt || '(No lyrics entered yet)'}

Note: Review all authorship disclosures with a qualified music or IP
attorney before submitting your final registration on copyright.gov.`;
}

export function buildCommercialLicenseDoc(track: Track): string {
  const today = new Date().toISOString().slice(0, 10);
  const splitTotal = track.splits.reduce((acc, s) => acc + Number(s.pct || 0), 0);
  const splitsText = track.splits
    .map((s) => `   - ${s.name} | ${s.role} | PRO: ${s.pro || 'Pending'} | IPI: ${s.ipi || 'N/A'} | ${s.pct}%`)
    .join('\n');

  return `COMMERCIAL MUSIC LICENSE & SPLIT-SHEET AGREEMENT
----------------------------------------------------------------
Date Issued:            ${today}
Licensor / Label:       ${track.labelName || 'New Dawn Industries'}
Licensee / Client:      ${track.license.client || 'Licensee'}

WORK IDENTIFICATION
Title:                  "${track.title}"
ISRC:                   ${track.isrc}
UPC:                    ${track.upc}
Tempo / Key:            ${track.bpm} BPM · ${track.key}
Master SHA-256 Proof:   ${track.sha256}

LICENSE GRANT
Tier:                   ${track.license.tier}
License Fee (USD):      $${Number(track.license.fee || 0).toLocaleString()}
Territory:              ${track.license.territory}
Term:                   ${track.license.term}
Usage Notes:            ${track.license.usageNotes || 'Standard commercial clearance.'}

TERMS & CREDIT
1. Upon receipt of full consideration ($${Number(track.license.fee || 0).toLocaleString()} USD),
   Licensor grants Licensee the rights specified under "${track.license.tier}".
2. Unless designated as an Exclusive Master Buyout, ${track.labelName || 'New Dawn Industries'}
   retains underlying copyright and publishing ownership in all human-authored elements.
3. Credit line: "Performed & Produced by ${track.labelName || 'New Dawn Industries'} (${track.isrc})".

WRITER & PUBLISHER SPLIT SHEET (Total: ${splitTotal}%)
${splitsText}

EXECUTION
Licensor Signature: ___________________________   Date: ${today}
                    (${track.labelName || 'New Dawn Industries'})

Licensee Signature: ___________________________   Date: ____________
                    (${track.license.client || 'Licensee'})`;
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function countSyllables(word: string): number {
  const cleaned = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!cleaned) return 0;
  if (cleaned.length <= 3) return 1;
  const trimmed = cleaned.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

export function analyzeLyrics(text: string) {
  const lines = text.split('\n');
  const contentLines = lines.filter((l) => l.trim() && !l.trim().startsWith('['));
  const words = contentLines.join(' ').trim().split(/\s+/).filter(Boolean);
  const syllables = words.reduce((acc, w) => acc + countSyllables(w), 0);
  const sectionCount = lines.filter((l) => /^\[.+\]$/.test(l.trim())).length;
  return {
    words: words.length,
    lines: contentLines.length,
    syllables,
    sections: sectionCount,
  };
}
