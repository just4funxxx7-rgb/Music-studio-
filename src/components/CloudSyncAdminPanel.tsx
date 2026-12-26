import React, { useState } from 'react';
import { Cloud, Loader2, RefreshCw, ShieldCheck, UploadCloud } from 'lucide-react';
import type { User } from 'firebase/auth';
import { MemberRole, WorkspaceMember } from '../types';

export const DOMAIN_HARDENING_ITEMS: Array<{ id: string; label: string; detail: string }> = [
  {
    id: 'cf-tunnel',
    label: 'Cloudflare Tunnel connected',
    detail: 'Route studio.yourdomain.com to http://new-dawn-studio:3000 with zero open router ports.',
  },
  {
    id: 'cf-ssl',
    label: 'SSL/TLS set to Full (strict)',
    detail: 'Enable Always Use HTTPS and Minimum TLS 1.2+ in Cloudflare SSL/TLS settings.',
  },
  {
    id: 'cf-dnssec',
    label: 'DNSSEC and HSTS enabled',
    detail: 'Turn on DNSSEC under DNS settings and confirm HSTS is served in production.',
  },
  {
    id: 'cf-access',
    label: 'Cloudflare Access email allowlist active',
    detail: 'Restrict access to new.dawn.industries2026@gmail.com and approved label collaborators.',
  },
  {
    id: 'cf-jwt',
    label: 'Server-side Access JWT verification (optional)',
    detail: 'Set CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD in .env for defense-in-depth API checks.',
  },
  {
    id: 'cf-email-dns',
    label: 'Custom domain email (SPF, DKIM, DMARC)',
    detail: 'Configure Cloudflare Email Routing or mail provider with valid SPF, DKIM, and DMARC TXT records.',
  },
  {
    id: 'oauth-domains',
    label: 'Firebase & Google OAuth authorized domains',
    detail: 'Add studio.yourdomain.com to Firebase Authorized Domains and Google Cloud OAuth origins.',
  },
  {
    id: 'env-secrets',
    label: 'Secrets isolated in .env only',
    detail: 'Confirm GEMINI_API_KEY, HF_TOKEN, and TUNNEL_TOKEN stay strictly outside git and client bundles.',
  },
  {
    id: 'github-cicd',
    label: 'GitHub Actions CI/CD secrets configured',
    detail: 'Add DEPLOY_HOST, DEPLOY_USER, and DEPLOY_SSH_KEY to automate pull, build, and health-checked restarts.',
  },
];

interface CloudSyncAdminPanelProps {
  cloudUser: User | null;
  member: WorkspaceMember | null;
  members: WorkspaceMember[];
  cloudSyncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  cloudError: string | null;
  hardeningChecklist: Record<string, boolean>;
  isSigningIn: boolean;
  onSignIn: () => Promise<void>;
  onMigrateLocalCatalog: () => Promise<void>;
  onRefreshFromCloud: () => Promise<void>;
  onUpdateMemberRole: (uid: string, role: MemberRole) => Promise<void>;
  onToggleHardeningItem: (id: string) => void;
}

export const CloudSyncAdminPanel: React.FC<CloudSyncAdminPanelProps> = ({
  cloudUser,
  member,
  members,
  cloudSyncStatus,
  cloudError,
  hardeningChecklist,
  isSigningIn,
  onSignIn,
  onMigrateLocalCatalog,
  onRefreshFromCloud,
  onUpdateMemberRole,
  onToggleHardeningItem,
}) => {
  const [migrating, setMigrating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [updatingUid, setUpdatingUid] = useState<string | null>(null);

  const isAdmin = member?.role === 'admin';
  const canEditCloud = member?.role === 'admin' || member?.role === 'producer';
  const completedCount = DOMAIN_HARDENING_ITEMS.filter((item) => hardeningChecklist[item.id]).length;

  const syncLabel =
    cloudSyncStatus === 'syncing'
      ? 'Saving changes...'
      : cloudSyncStatus === 'synced'
      ? 'Synced to Cloud Firestore'
      : cloudSyncStatus === 'error'
      ? 'Sync error'
      : cloudUser
      ? 'Connected'
      : 'Local browser storage';

  const syncColor =
    cloudSyncStatus === 'error'
      ? 'text-[#d9534f]'
      : cloudSyncStatus === 'synced'
      ? 'text-[#34b368]'
      : cloudSyncStatus === 'syncing'
      ? 'text-[#e59a2b]'
      : 'text-[#9aa3b2]';

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2 items-start">
      {/* Cloud Database Sync & Label Access */}
      <section className="space-y-5 rounded-xl border border-[#262b35] bg-[#14171d] p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#232833] pb-4">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[#f2f1ed]">
              <Cloud className="h-4 w-4 text-[#6aa8d4]" />
              Cloud catalog sync &amp; team roles
            </h2>
            <p className="text-xs leading-relaxed text-[#8d96a6]">
              Tracks, DSP presets, split sheets, and USCO audit logs sync across devices in Cloud Firestore. Master WAVs and voice datasets remain in Google Drive.
            </p>
          </div>
          <span className={`text-xs font-medium ${syncColor}`}>{syncLabel}</span>
        </div>

        {cloudError && (
          <p className="rounded-lg border border-[#d9534f]/40 bg-[#d9534f]/10 px-3 py-2 text-xs text-[#fecaca]">
            {cloudError}
          </p>
        )}

        {!cloudUser ? (
          <div className="space-y-3">
            <p className="text-xs leading-relaxed text-[#a8b0bf]">
              Sign in with your Google account to unlock real-time cloud sync for New Dawn Industries, manage label collaborator roles, and protect your catalog beyond this browser.
            </p>
            <button
              type="button"
              disabled={isSigningIn}
              onClick={() => void onSignIn()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#e59a2b] px-4 py-2.5 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#f0ab42] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {isSigningIn ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Cloud className="h-3.5 w-3.5" />}
              Sign in with Google
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#9aa3b2]">
              <span className="font-medium text-[#f2f1ed]">{cloudUser.displayName || cloudUser.email}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{cloudUser.email}</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize text-[#e59a2b]">Role: {member?.role || 'viewer'}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {canEditCloud && (
                <button
                  type="button"
                  disabled={migrating}
                  onClick={async () => {
                    setMigrating(true);
                    try {
                      await onMigrateLocalCatalog();
                    } finally {
                      setMigrating(false);
                    }
                  }}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#e59a2b] px-3.5 py-2 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#f0ab42] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  {migrating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UploadCloud className="h-3.5 w-3.5" />}
                  Sync local catalog to cloud
                </button>
              )}
              <button
                type="button"
                disabled={refreshing}
                onClick={async () => {
                  setRefreshing(true);
                  try {
                    await onRefreshFromCloud();
                  } finally {
                    setRefreshing(false);
                  }
                }}
                className="inline-flex items-center gap-2 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-3.5 py-2 text-xs font-medium text-[#f2f1ed] transition-colors hover:border-[#6aa8d4] disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                {refreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                Refresh from cloud
              </button>
            </div>

            {member?.role === 'viewer' && (
              <p className="text-xs text-[#9aa3b2]">
                Your account currently has read-only Viewer access. Ask your label admin (<span className="font-mono text-[#c5ccd6]">new.dawn.industries2026@gmail.com</span>) to upgrade your role to Producer to save cloud edits.
              </p>
            )}

            {isAdmin && (
              <div className="space-y-2.5 border-t border-[#232833] pt-4">
                <div className="flex items-baseline justify-between">
                  <h3 className="text-xs font-semibold text-[#f2f1ed]">Authorized label members</h3>
                  <span className="font-mono text-xs tabular-nums text-[#8d96a6]">{members.length}</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#232833] text-[#8d96a6]">
                        <th className="py-2 font-medium">Member</th>
                        <th className="py-2 font-medium">Email</th>
                        <th className="py-2 text-right font-medium">Role</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#20252f]">
                      {members.map((m) => (
                        <tr key={m.uid}>
                          <td className="py-2 text-[#f2f1ed]">{m.displayName}</td>
                          <td className="py-2 font-mono text-[#9aa3b2]">{m.email}</td>
                          <td className="py-2 text-right">
                            <select
                              aria-label={`Role for ${m.displayName}`}
                              disabled={updatingUid === m.uid || m.uid === cloudUser.uid}
                              value={m.role}
                              onChange={async (e) => {
                                setUpdatingUid(m.uid);
                                try {
                                  await onUpdateMemberRole(m.uid, e.target.value as MemberRole);
                                } finally {
                                  setUpdatingUid(null);
                                }
                              }}
                              className="rounded-md border border-[#262b35] bg-[#0d0f12] px-2 py-1 text-[11px] text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none disabled:opacity-60"
                            >
                              <option value="admin">Admin</option>
                              <option value="producer">Producer</option>
                              <option value="viewer">Viewer</option>
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Cloudflare Domain, Email & SSL Hardening Checklist */}
      <section className="space-y-4 rounded-xl border border-[#262b35] bg-[#14171d] p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#232833] pb-4">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[#f2f1ed]">
              <ShieldCheck className="h-4 w-4 text-[#34b368]" />
              Domain, email &amp; SSL hardening checklist
            </h2>
            <p className="text-xs text-[#8d96a6]">
              Track every Cloudflare, OAuth, email authentication (SPF/DKIM/DMARC), and CI/CD step before opening your self-hosted domain.
            </p>
          </div>
          <span className="font-mono text-xs tabular-nums text-[#e59a2b]">
            {completedCount} / {DOMAIN_HARDENING_ITEMS.length}
          </span>
        </div>

        <div className="divide-y divide-[#20252f]">
          {DOMAIN_HARDENING_ITEMS.map((item) => {
            const done = Boolean(hardeningChecklist[item.id]);
            return (
              <label
                key={item.id}
                className="flex cursor-pointer items-start gap-3 py-2.5 text-xs"
              >
                <input
                  type="checkbox"
                  checked={done}
                  onChange={() => onToggleHardeningItem(item.id)}
                  className="mt-0.5 h-4 w-4 accent-[#34b368]"
                />
                <span className="space-y-0.5">
                  <span className={`block font-medium ${done ? 'text-[#8d96a6] line-through' : 'text-[#f2f1ed]'}`}>
                    {item.label}
                  </span>
                  <span className="block leading-relaxed text-[#7f8899]">{item.detail}</span>
                </span>
              </label>
            );
          })}
        </div>
      </section>
    </div>
  );
};
