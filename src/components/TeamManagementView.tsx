import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Save,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import {
  ALL_TEAM_ROLES,
  buildPermissionsMap,
  getAuthorityKeysForRole,
  getDefaultAuthorityKeys,
  getUserSeatUsage,
  PERMISSION_LABELS,
  resolvePermissions,
  ROLE_NAMES,
  validateUserSeatLimit,
} from '../lib/permissions';
import { COUNTRY_LOCATIONS, resolveUserLocation, timezoneForCountry } from '../lib/timezone';
import type { AccessRequest, BaseRole, PermissionKey, Supplier, TeamRole, UserProfile } from '../lib/types';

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
      permissions?: Partial<Record<PermissionKey, boolean>>;
    },
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onDeclineAccessRequest: (uid: string, reviewNote: string) => Promise<void>;
  onRemoveUser: (userId: string) => Promise<void>;
  onUpdateUserAssignment: (
    userId: string,
    patch: {
      role: BaseRole;
      team_role: TeamRole;
      supplier_id: string | null;
      permissions?: Partial<Record<PermissionKey, boolean>>;
    },
  ) => Promise<void>;
}

interface DraftApprovalState {
  role: BaseRole;
  team_role: TeamRole;
  supplier_id: string;
  country: string;
  review_note: string;
  selected_permissions: PermissionKey[];
}

interface MemberAuthorityDraft {
  role: BaseRole;
  team_role: TeamRole;
  supplier_id: string | null;
  selected_permissions: PermissionKey[];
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
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [memberDraft, setMemberDraft] = useState<MemberAuthorityDraft | null>(null);
  const [savingMemberId, setSavingMemberId] = useState<string | null>(null);
  const [memberError, setMemberError] = useState('');
  const [approvalError, setApprovalError] = useState('');
  const [busyUid, setBusyUid] = useState<string | null>(null);

  const getDraft = (req: AccessRequest): DraftApprovalState => {
    if (drafts[req.uid]) return drafts[req.uid];
    const isSup = req.requested_side === 'supplier';
    const role: BaseRole = isSup ? 'supplier' : 'employee';
    const teamRole: TeamRole = isSup ? 'sales' : 'purchasing';
    return {
      role,
      team_role: teamRole,
      supplier_id: isSup ? suppliers[0]?.id || '' : '',
      country: req.country || (isSup ? 'China (Yiwu)' : 'New Zealand'),
      review_note: '',
      selected_permissions: getDefaultAuthorityKeys(role, teamRole),
    };
  };

  const setDraftField = (req: AccessRequest, patch: Partial<DraftApprovalState>) => {
    const current = getDraft(req);
    setDrafts((prev) => ({
      ...prev,
      [req.uid]: { ...current, ...patch },
    }));
  };

  const toggleDraftPermission = (req: AccessRequest, perm: PermissionKey) => {
    const current = getDraft(req);
    const exists = current.selected_permissions.includes(perm);
    const next = exists
      ? current.selected_permissions.filter((k) => k !== perm)
      : [...current.selected_permissions, perm];
    setDraftField(req, { selected_permissions: next });
  };

  const startEditingMember = (member: UserProfile) => {
    setMemberError('');
    setEditingMemberId(member.id);
    setMemberDraft({
      role: member.role,
      team_role: member.team_role,
      supplier_id: member.role === 'supplier' ? member.supplier_id || suppliers[0]?.id || null : null,
      selected_permissions: resolvePermissions(member),
    });
  };

  const cancelEditingMember = () => {
    setMemberError('');
    setEditingMemberId(null);
    setMemberDraft(null);
  };

  const toggleMemberDraftPermission = (perm: PermissionKey) => {
    if (!memberDraft) return;
    const exists = memberDraft.selected_permissions.includes(perm);
    setMemberDraft({
      ...memberDraft,
      selected_permissions: exists
        ? memberDraft.selected_permissions.filter((k) => k !== perm)
        : [...memberDraft.selected_permissions, perm],
    });
  };

  const handleSaveMemberAuthorities = async (member: UserProfile) => {
    if (!memberDraft) return;
    setMemberError('');
    if (memberDraft.role === 'supplier' && !memberDraft.supplier_id) {
      setMemberError('Select a supplier company before saving a supplier account.');
      return;
    }
    const targetSide: 'importer' | 'supplier' = memberDraft.role === 'supplier' ? 'supplier' : 'importer';
    const currentSide: 'importer' | 'supplier' = member.role === 'supplier' ? 'supplier' : 'importer';
    if (targetSide !== currentSide) {
      const seatCheck = validateUserSeatLimit(profiles, targetSide, member.email || '', member.id);
      if (!seatCheck.ok) {
        setMemberError(seatCheck.error);
        return;
      }
    }
    setSavingMemberId(member.id);
    try {
      await onUpdateUserAssignment(member.id, {
        role: memberDraft.role,
        team_role: memberDraft.team_role,
        supplier_id: memberDraft.role === 'supplier' ? memberDraft.supplier_id : null,
        permissions: buildPermissionsMap(memberDraft.role, memberDraft.selected_permissions),
      });
      setEditingMemberId(null);
      setMemberDraft(null);
    } catch (err) {
      setMemberError(err instanceof Error ? err.message : 'Failed to save role & authorities.');
    } finally {
      setSavingMemberId(null);
    }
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
        permissions: buildPermissionsMap(d.role, d.selected_permissions),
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
      <div className="border-b border-[#E2E8F0] pb-4">
        <h1 className="text-[26px] font-bold text-[#0F172A]">Team, Google Access Approvals &amp; Seat Limits</h1>
        <p className="mt-0.5 text-sm text-[#475569]">
          Users sign in with Google and submit an access request. All roles and authorities are available for every user — the Administrator decides which role and exact authorities to allocate to each account (max 5 importer seats and 5 supplier seats).
        </p>
      </div>

      {/* Seat Quota Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-[4px] border border-[#E2E8F0] bg-white p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F172A]">
              <Users className="h-4 w-4 text-[#1D5CF0]" />
              Importer Side Users (Global Waves)
            </span>
            <span
              className={`rounded-[3px] px-2.5 py-0.5 text-xs font-bold font-mono-tabular ${
                seatUsage.importerRemaining === 0
                  ? 'bg-red-50 text-red-700 border border-red-200'
                  : 'bg-[#EFF6FF] text-[#1D5CF0] border border-[#BFDBFE]'
              }`}
            >
              {seatUsage.importerCount} / {seatUsage.importerMax} Approved
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-[#F1F5F9] overflow-hidden">
            <div
              className={`h-full transition-all ${
                seatUsage.importerRemaining === 0 ? 'bg-red-500' : 'bg-[#1D5CF0]'
              }`}
              style={{ width: `${Math.min(100, (seatUsage.importerCount / seatUsage.importerMax) * 100)}%` }}
            />
          </div>
          <div className="text-xs text-[#64748B]">
            {seatUsage.importerRemaining} importer slot{seatUsage.importerRemaining === 1 ? '' : 's'} remaining (hard cap: 5 users)
          </div>
        </div>

        <div className="rounded-[4px] border border-[#E2E8F0] bg-white p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F172A]">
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
          <div className="h-2 w-full rounded-full bg-[#F1F5F9] overflow-hidden">
            <div
              className={`h-full transition-all ${
                seatUsage.supplierRemaining === 0 ? 'bg-red-500' : 'bg-emerald-600'
              }`}
              style={{ width: `${Math.min(100, (seatUsage.supplierCount / seatUsage.supplierMax) * 100)}%` }}
            />
          </div>
          <div className="text-xs text-[#64748B]">
            {seatUsage.supplierRemaining} exporter / supplier slot{seatUsage.supplierRemaining === 1 ? '' : 's'} remaining (hard cap: 5 users)
          </div>
        </div>
      </div>

      {/* Importer Administration Google Access Request Approval Queue */}
      <div className="rounded-[4px] border border-[#FDE68A] bg-[#FFFBEB] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#B45309]" />
            <h2 className="text-base font-semibold text-[#0F172A]">
              Pending Google Account Access Requests ({pendingRequests.length})
            </h2>
          </div>
          <span className="text-xs font-medium text-[#B45309]">
            Assign role &amp; supplier scope below before granting portal access
          </span>
        </div>

        {approvalError && <p className="text-xs font-medium text-[#B91C1C]">{approvalError}</p>}

        {pendingRequests.length === 0 ? (
          <p className="text-xs text-[#475569]">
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
                  className="rounded-[4px] border border-[#E2E8F0] bg-white p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F1F5F9] pb-2.5">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#0F172A]">{req.name}</span>
                        <span className="font-mono-tabular text-[#475569]">{req.email}</span>
                        <span className="inline-flex items-center gap-1 rounded-[3px] border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 font-medium text-[#B45309]">
                          <Clock className="h-3 w-3" /> Pending Admin Approval
                        </span>
                      </div>
                      <div className="text-[#475569]">
                        Requested Side: <strong>{req.requested_side === 'supplier' ? 'Exporter / Supplier' : 'Importer'}</strong>
                        {req.company_note ? ` · Company Note: "${req.company_note}"` : ''} · Country: <strong>{req.country}</strong>
                      </div>
                    </div>
                  </div>

                  {canApproveLoginEmails ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                        <label className="block text-xs font-semibold text-[#334155]">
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
                                selected_permissions: getDefaultAuthorityKeys(nextRole, nextTeamRole),
                              });
                            }}
                            className="mt-1 w-full rounded-[3px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                          >
                            <option value="employee">Employee (Importer Staff)</option>
                            <option value="importer">Importer Administrator</option>
                            <option value="supplier">Supplier (Isolated to Assigned Company)</option>
                          </select>
                        </label>

                        <label className="block text-xs font-semibold text-[#334155]">
                          Assigned Team Function *
                          <select
                            value={d.team_role}
                            onChange={(e) => {
                              const tr = e.target.value as TeamRole;
                              setDraftField(req, {
                                team_role: tr,
                              });
                            }}
                            className="mt-1 w-full rounded-[3px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                          >
                            {ALL_TEAM_ROLES.map((tr) => (
                              <option key={tr} value={tr}>
                                {ROLE_NAMES[tr]}
                              </option>
                            ))}
                          </select>
                        </label>

                        {d.role === 'supplier' ? (
                          <label className="block text-xs font-semibold text-[#334155]">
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
                              className="mt-1 w-full rounded-[3px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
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
                          <label className="block text-xs font-semibold text-[#334155]">
                            Country &amp; Timezone
                            <select
                              value={d.country}
                              onChange={(e) => setDraftField(req, { country: e.target.value })}
                              className="mt-1 w-full rounded-[3px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                            >
                              {COUNTRY_LOCATIONS.map((loc) => (
                                <option key={loc.country} value={loc.country}>
                                  {loc.label}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}

                        <label className="block text-xs font-semibold text-[#334155]">
                          Decline Note (Optional)
                          <input
                            value={d.review_note}
                            onChange={(e) => setDraftField(req, { review_note: e.target.value })}
                            placeholder="Reason if declining..."
                            className="mt-1 w-full rounded-[3px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                          />
                        </label>
                      </div>

                      {/* Granular Authorities Selection */}
                      <div className="rounded-[4px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
                            <SlidersHorizontal className="h-3.5 w-3.5 text-[#1D5CF0]" />
                            <span>
                              Select Authorities to Grant ({d.selected_permissions.length} / {getAuthorityKeysForRole(d.role).length})
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setDraftField(req, {
                                  selected_permissions: getAuthorityKeysForRole(d.role),
                                })
                              }
                              className="rounded border border-[#CBD5E1] bg-white px-2 py-0.5 text-[11px] font-medium text-[#334155] hover:bg-[#EFF6FF] hover:text-[#1D5CF0]"
                            >
                              Select All
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDraftField(req, {
                                  selected_permissions: getDefaultAuthorityKeys(d.role, d.team_role),
                                })
                              }
                              className="rounded border border-[#CBD5E1] bg-white px-2 py-0.5 text-[11px] font-medium text-[#334155] hover:bg-[#EFF6FF] hover:text-[#1D5CF0]"
                            >
                              Role Defaults
                            </button>
                            <button
                              type="button"
                              onClick={() => setDraftField(req, { selected_permissions: [] })}
                              className="rounded border border-[#CBD5E1] bg-white px-2 py-0.5 text-[11px] font-medium text-[#64748B] hover:bg-red-50 hover:text-red-700"
                            >
                              Clear
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {getAuthorityKeysForRole(d.role).map((perm) => {
                            const checked = d.selected_permissions.includes(perm);
                            return (
                              <label
                                key={perm}
                                className={`flex cursor-pointer items-center gap-2 rounded-[3px] border px-2.5 py-1.5 text-xs transition-colors ${
                                  checked
                                    ? 'border-[#93C5FD] bg-[#EFF6FF] text-[#0F172A] font-medium'
                                    : 'border-[#E2E8F0] bg-white text-[#64748B] hover:border-[#CBD5E1]'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleDraftPermission(req, perm)}
                                  className="h-3.5 w-3.5 rounded border-[#CBD5E1] text-[#1D5CF0] focus:ring-[#1D5CF0]"
                                />
                                <span>{PERMISSION_LABELS[perm]}</span>
                              </label>
                            );
                          })}
                        </div>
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
                    <span className="text-xs italic text-[#64748B]">Importer Administration approval required</span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Approved Users Directory */}
      <div className="space-y-3">
        <h2 className="text-base font-semibold text-[#0F172A]">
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
            <div key={member.id} className="rounded-[4px] border border-[#E2E8F0] bg-white p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#0F172A]">{member.name}</span>
                    <span className="text-xs font-mono-tabular text-[#475569]">{member.email}</span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-[3px] px-2 py-0.5 text-[11px] font-medium border ${
                        member.role === 'supplier'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-[#EFF6FF] text-[#1D5CF0] border-[#BFDBFE]'
                      }`}
                    >
                      {member.role === 'supplier' ? 'Supplier' : member.role === 'importer' ? 'Importer Admin' : 'Employee'} ·{' '}
                      {supplierName(member.supplier_id)}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-[3px] px-2 py-0.5 text-[11px] font-medium border ${
                        isRejected
                          ? 'bg-red-50 text-red-700 border-red-200'
                          : 'bg-[#F8FAFC] text-[#334155] border-[#E2E8F0]'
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
                    <span className="inline-flex items-center rounded-[3px] border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[11px] text-[#334155]">
                      {resolveUserLocation(member, suppliers).country} · {resolveUserLocation(member, suppliers).timingName}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-mono-tabular text-[#475569]">
                    <Shield className="h-3.5 w-3.5 text-[#1D5CF0]" />
                    {isPrimaryAdmin || !canApproveLoginEmails ? (
                      <span>{ROLE_NAMES[member.team_role]}</span>
                    ) : (
                      <>
                        <select
                          value={editingMemberId === member.id && memberDraft ? memberDraft.team_role : member.team_role}
                          onChange={(e) => {
                            const nextTeamRole = e.target.value as TeamRole;
                            const baseDraft =
                              editingMemberId === member.id && memberDraft
                                ? memberDraft
                                : {
                                    role: member.role,
                                    team_role: member.team_role,
                                    supplier_id:
                                      member.role === 'supplier' ? member.supplier_id || suppliers[0]?.id || null : null,
                                    selected_permissions: resolvePermissions(member),
                                  };
                            setMemberError('');
                            setEditingMemberId(member.id);
                            setMemberDraft({
                              ...baseDraft,
                              team_role: nextTeamRole,
                            });
                          }}
                          className="rounded-[3px] border border-[#CBD5E1] bg-white px-2 py-1 text-xs"
                        >
                          {ALL_TEAM_ROLES.map((tr) => (
                            <option key={tr} value={tr}>
                              {ROLE_NAMES[tr]}
                            </option>
                          ))}
                        </select>

                        {member.role === 'supplier' && (
                          <select
                            value={
                              editingMemberId === member.id && memberDraft
                                ? memberDraft.supplier_id || ''
                                : member.supplier_id || ''
                            }
                            onChange={(e) => {
                              const nextSupplierId = e.target.value;
                              if (editingMemberId === member.id && memberDraft) {
                                setMemberDraft({ ...memberDraft, supplier_id: nextSupplierId });
                              } else {
                                void onUpdateUserAssignment(member.id, {
                                  role: 'supplier',
                                  team_role: member.team_role,
                                  supplier_id: nextSupplierId,
                                });
                              }
                            }}
                            className="rounded-[3px] border border-[#CBD5E1] bg-white px-2 py-1 text-xs"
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
                  {!isPrimaryAdmin && canApproveLoginEmails && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          editingMemberId === member.id ? cancelEditingMember() : startEditingMember(member)
                        }
                        className={`inline-flex items-center gap-1 rounded-[3px] border px-2.5 py-1 text-xs font-medium ${
                          editingMemberId === member.id
                            ? 'border-[#1D5CF0] bg-[#EFF6FF] text-[#1D5CF0]'
                            : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <SlidersHorizontal className="h-3 w-3" />
                        {editingMemberId === member.id ? 'Close Editor' : 'Edit Authorities'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onRemoveUser(member.id)}
                        className="inline-flex items-center gap-1 rounded-[3px] border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
                      >
                        <Trash2 className="h-3 w-3" /> Remove Seat
                      </button>
                    </>
                  )}
                </div>
              </div>

              {editingMemberId === member.id && memberDraft ? (
                <div className="rounded-[4px] border border-[#BFDBFE] bg-[#F8FAFC] p-3.5 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <label className="block text-xs font-semibold text-[#334155]">
                      Portal Account Type
                      <select
                        value={memberDraft.role}
                        onChange={(e) => {
                          const nextRole = e.target.value as BaseRole;
                          setMemberDraft({
                            ...memberDraft,
                            role: nextRole,
                            supplier_id:
                              nextRole === 'supplier' ? memberDraft.supplier_id || suppliers[0]?.id || null : null,
                          });
                        }}
                        className="mt-1 w-full rounded-[3px] border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs font-normal"
                      >
                        <option value="employee">Employee (Importer Staff)</option>
                        <option value="importer">Importer Administrator</option>
                        <option value="supplier">Supplier (Company-Scoped)</option>
                      </select>
                    </label>
                    <label className="block text-xs font-semibold text-[#334155]">
                      Team Role
                      <select
                        value={memberDraft.team_role}
                        onChange={(e) =>
                          setMemberDraft({
                            ...memberDraft,
                            team_role: e.target.value as TeamRole,
                          })
                        }
                        className="mt-1 w-full rounded-[3px] border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs font-normal"
                      >
                        {ALL_TEAM_ROLES.map((tr) => (
                          <option key={tr} value={tr}>
                            {ROLE_NAMES[tr]}
                          </option>
                        ))}
                      </select>
                    </label>
                    {memberDraft.role === 'supplier' && (
                      <label className="block text-xs font-semibold text-[#334155]">
                        Assigned Supplier Company
                        <select
                          value={memberDraft.supplier_id || ''}
                          onChange={(e) =>
                            setMemberDraft({
                              ...memberDraft,
                              supplier_id: e.target.value || null,
                            })
                          }
                          className="mt-1 w-full rounded-[3px] border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs font-normal"
                        >
                          <option value="">— Select Supplier —</option>
                          {suppliers.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
                      <SlidersHorizontal className="h-3.5 w-3.5 text-[#1D5CF0]" />
                      <span>
                        Allocate Authorities for {member.name} ({ROLE_NAMES[memberDraft.team_role]}) —{' '}
                        {memberDraft.selected_permissions.length} / {getAuthorityKeysForRole(memberDraft.role).length} granted
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setMemberDraft({
                            ...memberDraft,
                            selected_permissions: getAuthorityKeysForRole(memberDraft.role),
                          })
                        }
                        className="rounded border border-[#CBD5E1] bg-white px-2 py-0.5 text-[11px] font-medium text-[#334155] hover:bg-[#EFF6FF] hover:text-[#1D5CF0]"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setMemberDraft({
                            ...memberDraft,
                            selected_permissions: getDefaultAuthorityKeys(memberDraft.role, memberDraft.team_role),
                          })
                        }
                        className="rounded border border-[#CBD5E1] bg-white px-2 py-0.5 text-[11px] font-medium text-[#334155] hover:bg-[#EFF6FF] hover:text-[#1D5CF0]"
                      >
                        Role Defaults
                      </button>
                      <button
                        type="button"
                        onClick={() => setMemberDraft({ ...memberDraft, selected_permissions: [] })}
                        className="rounded border border-[#CBD5E1] bg-white px-2 py-0.5 text-[11px] font-medium text-[#64748B] hover:bg-red-50 hover:text-red-700"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {getAuthorityKeysForRole(memberDraft.role).map((perm) => {
                      const checked = memberDraft.selected_permissions.includes(perm);
                      return (
                        <label
                          key={perm}
                          className={`flex cursor-pointer items-center gap-2 rounded-[3px] border px-2.5 py-1.5 text-xs transition-colors ${
                            checked
                              ? 'border-[#93C5FD] bg-[#EFF6FF] text-[#0F172A] font-medium'
                              : 'border-[#E2E8F0] bg-white text-[#64748B] hover:border-[#CBD5E1]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMemberDraftPermission(perm)}
                            className="h-3.5 w-3.5 rounded border-[#CBD5E1] text-[#1D5CF0] focus:ring-[#1D5CF0]"
                          />
                          <span>{PERMISSION_LABELS[perm]}</span>
                        </label>
                      );
                    })}
                  </div>

                  {memberError && (
                    <p className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700">
                      {memberError}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={cancelEditingMember}
                      className="rounded-[3px] border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#475569] hover:bg-[#F1F5F9]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={savingMemberId === member.id}
                      onClick={() => void handleSaveMemberAuthorities(member)}
                      className="inline-flex items-center gap-1.5 rounded-[3px] bg-[#1D5CF0] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingMemberId === member.id ? 'Saving...' : 'Save Role & Authorities'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5 text-[11px] text-[#475569]">
                  {resolvePermissions(member).length > 0 ? (
                    resolvePermissions(member).map((cap) => (
                      <span
                        key={cap}
                        className="inline-flex items-center gap-1 rounded-[3px] border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5"
                      >
                        <CheckCircle2 className="h-3 w-3 text-emerald-600" /> {PERMISSION_LABELS[cap]}
                      </span>
                    ))
                  ) : (
                    <span className="italic text-[#94A3B8]">No authorities assigned (read-only access)</span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Recently Declined Requests */}
      {reviewedRequests.length > 0 && (
        <div className="rounded-[4px] border border-[#E2E8F0] bg-white p-4 space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
            Declined Access Requests ({reviewedRequests.length})
          </h3>
          <div className="divide-y divide-[#F1F5F9] text-xs">
            {reviewedRequests.map((req) => (
              <div key={req.uid} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[#0F172A]">{req.name}</span>{' '}
                  <span className="font-mono-tabular text-[#475569]">({req.email})</span>
                  {req.review_note && <span className="ml-2 text-[#B91C1C]">— {req.review_note}</span>}
                </div>
                <span className="text-[11px] text-[#64748B]">Reviewed by {req.reviewed_by || 'Admin'}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
