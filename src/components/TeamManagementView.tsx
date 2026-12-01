import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import {
  getUserSeatUsage,
  PERMISSION_LABELS,
  resolvePermissions,
  ROLE_NAMES,
  validateUserSeatLimit,
} from '../lib/permissions';
import { COUNTRY_LOCATIONS, resolveUserLocation, timezoneForCountry } from '../lib/timezone';
import type { AccessRequest, BaseRole, Supplier, TeamRole, UserProfile } from '../lib/types';

interface TeamManagementViewProps {
  profiles: UserProfile[];
  accessRequests: AccessRequest[];
  suppliers: Supplier[];
  currentUserId: string;
  canApproveLoginEmails: boolean;
  onApproveAccessRequest: (
    request: AccessRequest,
    assignment: {
      role: BaseRole;
      team_role: TeamRole;
      supplier_id: string | null;
      country: string;
      timezone: string;
    },
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onDeclineAccessRequest: (uid: string, reviewNote: string) => Promise<void>;
  onRemoveUser: (userId: string) => Promise<void>;
  onUpdateUserAssignment: (
    userId: string,
    patch: { role: BaseRole; team_role: TeamRole; supplier_id: string | null },
  ) => Promise<void>;
}

interface DraftApprovalState {
  role: BaseRole;
  team_role: TeamRole;
  supplier_id: string;
  country: string;
  review_note: string;
}

export const TeamManagementView: React.FC<TeamManagementViewProps> = ({
  profiles,
  accessRequests,
  suppliers,
  currentUserId,
  canApproveLoginEmails,
  onApproveAccessRequest,
  onDeclineAccessRequest,
  onRemoveUser,
  onUpdateUserAssignment,
}) => {
  const seatUsage = useMemo(() => getUserSeatUsage(profiles), [profiles]);
  const pendingRequests = useMemo(
    () => accessRequests.filter((r) => r.status === 'pending'),
    [accessRequests],
  );
  const reviewedRequests = useMemo(
    () => accessRequests.filter((r) => r.status === 'rejected'),
    [accessRequests],
  );
  const directoryUsers = useMemo(
    () => profiles.filter((p) => p.approval_status !== 'pending_approval'),
    [profiles],
  );

  const [drafts, setDrafts] = useState<Record<string, DraftApprovalState>>({});
  const [approvalError, setApprovalError] = useState('');
  const [busyUid, setBusyUid] = useState<string | null>(null);

  const getDraft = (req: AccessRequest): DraftApprovalState => {
    if (drafts[req.uid]) return drafts[req.uid];
    const isSup = req.requested_side === 'supplier';
    return {
      role: isSup ? 'supplier' : 'employee',
      team_role: isSup ? 'sales' : 'purchasing',
      supplier_id: isSup ? suppliers[0]?.id || '' : '',
      country: req.country || (isSup ? 'China (Yiwu)' : 'New Zealand'),
      review_note: '',
    };
  };

  const setDraftField = (req: AccessRequest, patch: Partial<DraftApprovalState>) => {
    const current = getDraft(req);
    setDrafts((prev) => ({
      ...prev,
      [req.uid]: { ...current, ...patch },
    }));
  };

  const supplierName = (id?: string | null) =>
    suppliers.find((s) => s.id === id)?.name || 'Importer (Global Waves)';

  const handleApprove = async (req: AccessRequest) => {
    setApprovalError('');
    const d = getDraft(req);
    const side: 'importer' | 'supplier' = d.role === 'supplier' ? 'supplier' : 'importer';
    const check = validateUserSeatLimit(profiles, side, req.email, req.uid);
    if (!check.ok) {
      setApprovalError(check.error);
      return;
    }
    if (d.role === 'supplier' && !d.supplier_id) {
      setApprovalError('Select a supplier company before approving a supplier user.');
      return;
    }
    setBusyUid(req.uid);
    try {
      const res = await onApproveAccessRequest(req, {
        role: d.role,
        team_role: d.team_role,
        supplier_id: d.role === 'supplier' ? d.supplier_id : null,
        country: d.country,
        timezone: timezoneForCountry(d.country, d.role),
      });
      if (!res.ok) setApprovalError(res.error);
    } finally {
      setBusyUid(null);
    }
  };

  const handleDecline = async (req: AccessRequest) => {
    setApprovalError('');
    const d = getDraft(req);
    setBusyUid(req.uid);
    try {
      await onDeclineAccessRequest(req.uid, d.review_note.trim() || 'Declined by Importer Administration');
    } finally {
      setBusyUid(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-[#D5CEBE] pb-4">
        <h1 className="text-[26px] font-bold text-[#1C242B]">Team, Google Access Approvals &amp; Seat Limits</h1>
        <p className="mt-0.5 text-sm text-[#5C584F]">
          Users sign in with Google and submit an access request. Importer Administration assigns every role and supplier ID (max 5 importer seats and 5 supplier seats); users cannot assign themselves a role or supplier ID.
        </p>
      </div>

      {/* Seat Quota Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-[4px] border border-[#D5CEBE] bg-white p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1C242B]">
              <Users className="h-4 w-4 text-[#1B365D]" />
              Importer Side Users (Global Waves)
            </span>
            <span
              className={`rounded-[3px] px-2.5 py-0.5 text-xs font-bold font-mono-tabular ${
                seatUsage.importerRemaining === 0
                  ? 'bg-red-50 text-red-700 border border-red-200'
                  : 'bg-[#F2F5FA] text-[#1B365D] border border-[#C4D0E2]'
              }`}
            >
              {seatUsage.importerCount} / {seatUsage.importerMax} Approved
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-[#EFECE4] overflow-hidden">
            <div
              className={`h-full transition-all ${
                seatUsage.importerRemaining === 0 ? 'bg-red-500' : 'bg-[#1B365D]'
              }`}
              style={{ width: `${Math.min(100, (seatUsage.importerCount / seatUsage.importerMax) * 100)}%` }}
            />
          </div>
          <div className="text-xs text-[#6D675C]">
            {seatUsage.importerRemaining} importer slot{seatUsage.importerRemaining === 1 ? '' : 's'} remaining (hard cap: 5 users)
          </div>
        </div>

        <div className="rounded-[4px] border border-[#D5CEBE] bg-white p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1C242B]">
              <Users className="h-4 w-4 text-emerald-700" />
              Exporter / Supplier Side Users
            </span>
            <span
              className={`rounded-[3px] px-2.5 py-0.5 text-xs font-bold font-mono-tabular ${
                seatUsage.supplierRemaining === 0
                  ? 'bg-red-50 text-red-700 border border-red-200'
                  : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              }`}
            >
              {seatUsage.supplierCount} / {seatUsage.supplierMax} Approved
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-[#EFECE4] overflow-hidden">
            <div
              className={`h-full transition-all ${
                seatUsage.supplierRemaining === 0 ? 'bg-red-500' : 'bg-emerald-600'
              }`}
              style={{ width: `${Math.min(100, (seatUsage.supplierCount / seatUsage.supplierMax) * 100)}%` }}
            />
          </div>
          <div className="text-xs text-[#6D675C]">
            {seatUsage.supplierRemaining} exporter / supplier slot{seatUsage.supplierRemaining === 1 ? '' : 's'} remaining (hard cap: 5 users)
          </div>
        </div>
      </div>

      {/* Importer Administration Google Access Request Approval Queue */}
      <div className="rounded-[4px] border border-[#D4B475] bg-[#FDF9F0] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#8C6D2E]" />
            <h2 className="text-base font-semibold text-[#1C242B]">
              Pending Google Account Access Requests ({pendingRequests.length})
            </h2>
          </div>
          <span className="text-xs font-medium text-[#7C5B1A]">
            Assign role &amp; supplier scope below before granting portal access
          </span>
        </div>

        {approvalError && <p className="text-xs font-medium text-[#991B1B]">{approvalError}</p>}

        {pendingRequests.length === 0 ? (
          <p className="text-xs text-[#5C584F]">
            No pending Google sign-in access requests. New users appear here automatically after signing in with Google and submitting their access request.
          </p>
        ) : (
          <div className="space-y-3">
            {pendingRequests.map((req) => {
              const d = getDraft(req);
              const isBusy = busyUid === req.uid;
              return (
                <div
                  key={req.uid}
                  className="rounded-[4px] border border-[#D5CEBE] bg-white p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFECE4] pb-2.5">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#1C242B]">{req.name}</span>
                        <span className="font-mono-tabular text-[#5C584F]">{req.email}</span>
                        <span className="inline-flex items-center gap-1 rounded-[3px] border border-[#D4B475] bg-[#FDF9F0] px-2 py-0.5 font-medium text-[#7C5B1A]">
                          <Clock className="h-3 w-3" /> Pending Admin Approval
                        </span>
                      </div>
                      <div className="text-[#5C584F]">
                        Requested Side: <strong>{req.requested_side === 'supplier' ? 'Exporter / Supplier' : 'Importer'}</strong>
                        {req.company_note ? ` · Company Note: "${req.company_note}"` : ''} · Country: <strong>{req.country}</strong>
                      </div>
                    </div>
                  </div>

                  {canApproveLoginEmails ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                        <label className="block text-xs font-semibold text-[#36332C]">
                          Assigned Account Role *
                          <select
                            value={d.role}
                            onChange={(e) => {
                              const nextRole = e.target.value as BaseRole;
                              const nextTeamRole: TeamRole =
                                nextRole === 'supplier'
                                  ? 'sales'
                                  : nextRole === 'importer'
                                  ? 'admin'
                                  : 'purchasing';
                              setDraftField(req, {
                                role: nextRole,
                                team_role: nextTeamRole,
                                supplier_id: nextRole === 'supplier' ? d.supplier_id || suppliers[0]?.id || '' : '',
                              });
                            }}
                            className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-2.5 py-1.5 text-xs"
                          >
                            <option value="employee">Employee (Importer Staff)</option>
                            <option value="importer">Importer Administrator</option>
                            <option value="supplier">Supplier (Isolated to Assigned Company)</option>
                          </select>
                        </label>

                        <label className="block text-xs font-semibold text-[#36332C]">
                          Assigned Team Function *
                          <select
                            value={d.team_role}
                            onChange={(e) => {
                              const tr = e.target.value as TeamRole;
                              setDraftField(req, {
                                team_role: tr,
                                role: d.role === 'supplier' ? 'supplier' : tr === 'admin' ? 'importer' : 'employee',
                              });
                            }}
                            className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-2.5 py-1.5 text-xs"
                          >
                            {d.role === 'supplier' ? (
                              <>
                                <option value="sales">Sales Manager</option>
                                <option value="logistics">Production &amp; Logistics</option>
                              </>
                            ) : (
                              <>
                                <option value="purchasing">Purchase Manager</option>
                                <option value="accounts">Accounts &amp; Logistics</option>
                                <option value="admin">Administrator</option>
                              </>
                            )}
                          </select>
                        </label>

                        {d.role === 'supplier' ? (
                          <label className="block text-xs font-semibold text-[#36332C]">
                            Assigned Supplier Company *
                            <select
                              value={d.supplier_id}
                              onChange={(e) => {
                                const supC = suppliers.find((s) => s.id === e.target.value)?.country;
                                setDraftField(req, {
                                  supplier_id: e.target.value,
                                  country: supC || d.country,
                                });
                              }}
                              className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-2.5 py-1.5 text-xs"
                            >
                              <option value="">— Select Supplier —</option>
                              {suppliers.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name} ({s.country})
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : (
                          <label className="block text-xs font-semibold text-[#36332C]">
                            Country &amp; Timezone
                            <select
                              value={d.country}
                              onChange={(e) => setDraftField(req, { country: e.target.value })}
                              className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-2.5 py-1.5 text-xs"
                            >
                              {COUNTRY_LOCATIONS.map((loc) => (
                                <option key={loc.country} value={loc.country}>
                                  {loc.label}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}

                        <label className="block text-xs font-semibold text-[#36332C]">
                          Decline Note (Optional)
                          <input
                            value={d.review_note}
                            onChange={(e) => setDraftField(req, { review_note: e.target.value })}
                            placeholder="Reason if declining..."
                            className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-2.5 py-1.5 text-xs"
                          />
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDecline(req)}
                          className="inline-flex items-center gap-1 rounded-[3px] border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Decline Request
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleApprove(req)}
                          className="inline-flex items-center gap-1 rounded-[3px] bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve &amp; Grant Profile
                        </button>
                      </div>
                    </div>
                  ) : (
                    <span className="text-xs italic text-[#6D675C]">Importer Administration approval required</span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Approved Users Directory */}
      <div className="space-y-3">
        <h2 className="text-base font-semibold text-[#1C242B]">
          Approved Firebase User Profiles ({directoryUsers.length})
        </h2>
        {directoryUsers.map((member) => {
          const isSelf = member.id === currentUserId;
          const isPrimaryAdmin =
            isSelf ||
            (member.role === 'importer' &&
              member.team_role === 'admin' &&
              profiles.filter((p) => p.role === 'importer' && p.team_role === 'admin').length === 1);
          const isRejected = member.approval_status === 'rejected';

          return (
            <div key={member.id} className="rounded-[4px] border border-[#D5CEBE] bg-white p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#1C242B]">{member.name}</span>
                    <span className="text-xs font-mono-tabular text-[#5C584F]">{member.email}</span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-[3px] px-2 py-0.5 text-[11px] font-medium border ${
                        member.role === 'supplier'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-[#F2F5FA] text-[#1B365D] border-[#C4D0E2]'
                      }`}
                    >
                      {member.role === 'supplier' ? 'Supplier' : member.role === 'importer' ? 'Importer Admin' : 'Employee'} ·{' '}
                      {supplierName(member.supplier_id)}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-[3px] px-2 py-0.5 text-[11px] font-medium border ${
                        isRejected
                          ? 'bg-red-50 text-red-700 border-red-200'
                          : 'bg-[#FAF8F4] text-[#36332C] border-[#D5CEBE]'
                      }`}
                    >
                      {isRejected ? (
                        <>
                          <XCircle className="h-3 w-3 text-red-600" /> Access Revoked
                        </>
                      ) : (
                        <>
                          <UserCheck className="h-3 w-3 text-emerald-600" /> Approved Google Account
                        </>
                      )}
                    </span>
                    <span className="inline-flex items-center rounded-[3px] border border-[#D5CEBE] bg-[#FAF8F4] px-2 py-0.5 text-[11px] text-[#36332C]">
                      {resolveUserLocation(member, suppliers).country} · {resolveUserLocation(member, suppliers).timingName}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-mono-tabular text-[#5C584F]">
                    <Shield className="h-3.5 w-3.5 text-[#1B365D]" />
                    {isPrimaryAdmin ? (
                      <span>{ROLE_NAMES[member.team_role]}</span>
                    ) : (
                      <>
                        <select
                          value={member.team_role}
                          onChange={(e) => {
                            const nextRole = e.target.value as TeamRole;
                            void onUpdateUserAssignment(member.id, {
                              role: member.role === 'supplier' ? 'supplier' : nextRole === 'admin' ? 'importer' : 'employee',
                              team_role: nextRole,
                              supplier_id: member.role === 'supplier' ? member.supplier_id || suppliers[0]?.id || null : null,
                            });
                          }}
                          className="rounded-[3px] border border-[#B8AE9A] bg-white px-2 py-1 text-xs"
                        >
                          {member.role === 'supplier' ? (
                            <>
                              <option value="sales">Sales Manager</option>
                              <option value="logistics">Production &amp; Logistics</option>
                            </>
                          ) : (
                            <>
                              <option value="purchasing">Purchase Manager</option>
                              <option value="accounts">Accounts &amp; Logistics</option>
                              <option value="admin">Administrator</option>
                            </>
                          )}
                        </select>

                        {member.role === 'supplier' && (
                          <select
                            value={member.supplier_id || ''}
                            onChange={(e) => {
                              void onUpdateUserAssignment(member.id, {
                                role: 'supplier',
                                team_role: member.team_role,
                                supplier_id: e.target.value,
                              });
                            }}
                            className="rounded-[3px] border border-[#B8AE9A] bg-white px-2 py-1 text-xs"
                          >
                            {suppliers.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </>
                    )}
                  </div>
                  {!isPrimaryAdmin && (
                    <button
                      type="button"
                      onClick={() => void onRemoveUser(member.id)}
                      className="inline-flex items-center gap-1 rounded-[3px] border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
                    >
                      <Trash2 className="h-3 w-3" /> Remove Seat
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 text-[11px] text-[#5C584F]">
                {resolvePermissions(member).map((cap) => (
                  <span
                    key={cap}
                    className="inline-flex items-center gap-1 rounded-[3px] border border-[#D5CEBE] bg-[#FAF8F4] px-2 py-0.5"
                  >
                    <CheckCircle2 className="h-3 w-3 text-emerald-600" /> {PERMISSION_LABELS[cap]}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* Recently Declined Requests */}
      {reviewedRequests.length > 0 && (
        <div className="rounded-[4px] border border-[#D5CEBE] bg-white p-4 space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#5C584F]">
            Declined Access Requests ({reviewedRequests.length})
          </h3>
          <div className="divide-y divide-[#EFECE4] text-xs">
            {reviewedRequests.map((req) => (
              <div key={req.uid} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[#1C242B]">{req.name}</span>{' '}
                  <span className="font-mono-tabular text-[#5C584F]">({req.email})</span>
                  {req.review_note && <span className="ml-2 text-[#991B1B]">— {req.review_note}</span>}
                </div>
                <span className="text-[11px] text-[#6D675C]">Reviewed by {req.reviewed_by || 'Admin'}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
