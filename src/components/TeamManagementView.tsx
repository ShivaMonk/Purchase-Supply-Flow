import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  KeyRound,
  MailPlus,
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
import type { Supplier, TeamRole, UserProfile } from '../lib/types';

interface TeamManagementViewProps {
  profiles: UserProfile[];
  suppliers: Supplier[];
  currentUserId: string;
  canApproveLoginEmails: boolean;
  onInviteUserByEmail: (payload: {
    name: string;
    email: string;
    side: 'importer' | 'supplier';
    team_role: TeamRole;
    supplier_id?: string | null;
    country?: string;
    timezone?: string;
  }) => { ok: true } | { ok: false; error: string };
  onReviewAccountApproval: (
    userId: string,
    decision: 'approved' | 'rejected',
    teamRole?: TeamRole,
    supplierId?: string | null,
  ) => { ok: true } | { ok: false; error: string };
  onRemoveUser: (userId: string) => void;
  onUpdateUserRole: (userId: string, teamRole: TeamRole) => void;
}

export const TeamManagementView: React.FC<TeamManagementViewProps> = ({
  profiles,
  suppliers,
  currentUserId,
  canApproveLoginEmails,
  onInviteUserByEmail,
  onReviewAccountApproval,
  onRemoveUser,
  onUpdateUserRole,
}) => {
  const seatUsage = useMemo(() => getUserSeatUsage(profiles), [profiles]);
  const pendingApprovals = useMemo(
    () => profiles.filter((p) => p.approval_status === 'pending_approval'),
    [profiles],
  );
  const directoryUsers = useMemo(
    () => profiles.filter((p) => p.approval_status !== 'pending_approval'),
    [profiles],
  );

  const [side, setSide] = useState<'importer' | 'supplier'>('importer');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [teamRole, setTeamRole] = useState<TeamRole>('purchasing');
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id || '');
  const [country, setCountry] = useState('New Zealand');
  const [error, setError] = useState('');
  const [approvalError, setApprovalError] = useState('');

  const handleSideChange = (nextSide: 'importer' | 'supplier') => {
    setSide(nextSide);
    setTeamRole(nextSide === 'importer' ? 'purchasing' : 'sales');
    if (nextSide === 'importer') {
      setCountry('New Zealand');
    } else {
      const supCountry = suppliers.find((s) => s.id === supplierId)?.country || 'China (Yiwu)';
      setCountry(supCountry);
    }
    setError('');
  };

  const sideAtLimit =
    (side === 'importer' && seatUsage.importerRemaining === 0) ||
    (side === 'supplier' && seatUsage.supplierRemaining === 0);

  const handleCreateUser = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const check = validateUserSeatLimit(profiles, side, email);
    if (!check.ok) {
      setError(check.error);
      return;
    }

    if (side === 'supplier' && !supplierId) {
      setError('Select the exporter / supplier company for this user.');
      return;
    }

    const res = onInviteUserByEmail({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      side,
      team_role: teamRole,
      supplier_id: side === 'supplier' ? supplierId : null,
      country,
      timezone: timezoneForCountry(country, side === 'supplier' ? 'supplier' : 'employee'),
    });

    if (!res.ok) {
      setError(res.error);
      return;
    }

    setName('');
    setEmail('');
  };

  const supplierName = (id?: string | null) =>
    suppliers.find((s) => s.id === id)?.name || 'Importer (Global Waves)';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#1C242B]">Team, Email Approvals &amp; Seat Limits</h1>
        <p className="text-sm text-[#5C584F]">
          Account login email approval authority remains strictly with Importer Administration. Users create their own password by email, up to 5 importer users and 5 exporter / supplier users.
        </p>
      </div>

      {/* Seat Quota Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[#D5CEBE] bg-white p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1C242B]">
              <Users className="h-4 w-4 text-[#1B365D]" />
              Importer Side Users (Global Waves)
            </span>
            <span
              className={`rounded-md px-2.5 py-0.5 text-xs font-bold font-mono-tabular ${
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

        <div className="rounded-xl border border-[#D5CEBE] bg-white p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1C242B]">
              <Users className="h-4 w-4 text-emerald-700" />
              Exporter / Supplier Side Users
            </span>
            <span
              className={`rounded-md px-2.5 py-0.5 text-xs font-bold font-mono-tabular ${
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

      {/* Importer Administration Login Email Approval Queue */}
      <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-amber-800" />
            <h2 className="text-base font-semibold text-[#1C242B]">
              Pending Account Login Email Approvals ({pendingApprovals.length})
            </h2>
          </div>
          <span className="text-xs font-medium text-amber-900">
            Importer Administration authority required before login access is granted
          </span>
        </div>

        {approvalError && <p className="text-xs font-medium text-red-600">{approvalError}</p>}

        {pendingApprovals.length === 0 ? (
          <p className="text-xs text-[#5C584F]">
            No pending email registrations awaiting Importer Administration approval.
          </p>
        ) : (
          <div className="space-y-2.5">
            {pendingApprovals.map((req) => (
              <div
                key={req.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-white p-3.5 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[#1C242B]">{req.name}</span>
                    <span className="font-mono-tabular text-[#5C584F]">{req.email}</span>
                    <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 font-medium text-amber-900">
                      <Clock className="h-3 w-3" /> Pending Admin Approval
                    </span>
                  </div>
                  <div className="text-[#5C584F]">
                    Requested Side: <strong>{req.role === 'supplier' ? 'Exporter / Supplier Side' : 'Importer Side'}</strong> ·{' '}
                    {req.role === 'supplier' ? supplierName(req.supplier_id) : 'Global Waves Limited'} · Location:{' '}
                    <strong>{resolveUserLocation(req, suppliers).country}</strong> ({resolveUserLocation(req, suppliers).timingName})
                  </div>
                </div>

                {canApproveLoginEmails ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setApprovalError('');
                        const res = onReviewAccountApproval(req.id, 'approved', req.team_role, req.supplier_id);
                        if (!res.ok) setApprovalError(res.error);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Approve Email Login
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setApprovalError('');
                        onReviewAccountApproval(req.id, 'rejected');
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Decline
                    </button>
                  </div>
                ) : (
                  <span className="text-xs italic text-[#6D675C]">Importer Administration approval required</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Create User by Email Form (Pre-Approved by Importer Admin) */}
      <form onSubmit={handleCreateUser} className="rounded-xl border border-[#D5CEBE] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div className="flex items-center gap-2">
            <MailPlus className="h-4 w-4 text-[#1B365D]" />
            <h2 className="text-base font-semibold text-[#1C242B]">Create User by Email (User Sets Own Password)</h2>
          </div>
          <span className="text-xs text-[#6D675C]">Importer Administration pre-approves the email; user sets their own password</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="block text-xs font-medium text-[#36332C]">
            Account Side *
            <select
              value={side}
              onChange={(e) => handleSideChange(e.target.value as 'importer' | 'supplier')}
              className="mt-1 w-full rounded-lg border border-[#B8AE9A] bg-white px-3 py-2 text-xs font-medium"
            >
              <option value="importer">
                Importer Side ({seatUsage.importerCount}/{seatUsage.importerMax})
              </option>
              <option value="supplier">
                Exporter / Supplier Side ({seatUsage.supplierCount}/{seatUsage.supplierMax})
              </option>
            </select>
          </label>

          <label className="block text-xs font-medium text-[#36332C]">
            User Full Name *
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Sarah Patel"
              className="mt-1 w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-xs"
            />
          </label>

          <label className="block text-xs font-medium text-[#36332C]">
            User Email Address *
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={side === 'importer' ? 'user@globalwaves.co.nz' : 'export@supplier.com'}
              className="mt-1 w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-xs"
            />
          </label>

          <label className="block text-xs font-medium text-[#36332C]">
            Assigned Role *
            <select
              value={teamRole}
              onChange={(e) => setTeamRole(e.target.value as TeamRole)}
              className="mt-1 w-full rounded-lg border border-[#B8AE9A] bg-white px-3 py-2 text-xs"
            >
              {side === 'importer' ? (
                <>
                  <option value="purchasing">Purchase Manager</option>
                  <option value="accounts">Accounts &amp; Logistics</option>
                  <option value="admin">Administrator</option>
                </>
              ) : (
                <>
                  <option value="sales">Sales Manager (Exporter)</option>
                  <option value="logistics">Production &amp; Logistics (Exporter)</option>
                </>
              )}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {side === 'supplier' && (
            <label className="block text-xs font-medium text-[#36332C]">
              Exporter / Supplier Company *
              <select
                value={supplierId}
                onChange={(e) => {
                  setSupplierId(e.target.value);
                  const supCountry = suppliers.find((s) => s.id === e.target.value)?.country;
                  if (supCountry) setCountry(supCountry);
                }}
                className="mt-1 w-full rounded-lg border border-[#B8AE9A] bg-white px-3 py-2 text-xs"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.country})
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block text-xs font-medium text-[#36332C]">
            Country Location &amp; Timezone (Activity Log) *
            <select
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#B8AE9A] bg-white px-3 py-2 text-xs"
            >
              {COUNTRY_LOCATIONS.map((loc) => (
                <option key={loc.country} value={loc.country}>
                  {loc.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {error && <p className="text-xs font-medium text-red-600">{error}</p>}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-[#6D675C]">
            After creation, the user activates their email on the Sign-In portal and creates their own personal password.
          </span>
          <button
            type="submit"
            disabled={sideAtLimit}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132744] disabled:opacity-50"
          >
            <MailPlus className="h-3.5 w-3.5" />
            {sideAtLimit
              ? `${side === 'importer' ? 'Importer' : 'Exporter/Supplier'} Limit Reached (5/5)`
              : 'Create & Approve User Email'}
          </button>
        </div>
      </form>

      {/* Registered Users List */}
      <div className="space-y-3">
        {directoryUsers.map((member) => {
          const isPrimaryAdmin =
            member.id === currentUserId ||
            (member.role === 'importer' &&
              member.team_role === 'admin' &&
              profiles.filter((p) => p.role === 'importer').length === 1);
          const passwordReady = member.password_set !== false;
          const isRejected = member.approval_status === 'rejected';
          return (
            <div key={member.id} className="rounded-xl border border-[#D5CEBE] bg-white p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#1C242B]">{member.name}</span>
                    <span className="text-xs font-mono-tabular text-[#5C584F]">{member.email}</span>
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium border ${
                        member.role === 'supplier'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-[#F2F5FA] text-[#1B365D] border-[#C4D0E2]'
                      }`}
                    >
                      {member.role === 'supplier' ? 'Exporter / Supplier Side' : 'Importer Side'} ·{' '}
                      {supplierName(member.supplier_id)}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium border ${
                        isRejected
                          ? 'bg-red-50 text-red-700 border-red-200'
                          : passwordReady
                          ? 'bg-[#FAF8F4] text-[#36332C] border-[#D5CEBE]'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {isRejected ? (
                        <>
                          <XCircle className="h-3 w-3 text-red-600" /> Declined by Importer Admin
                        </>
                      ) : passwordReady ? (
                        <>
                          <UserCheck className="h-3 w-3 text-emerald-600" /> Approved · Password Set by User
                        </>
                      ) : (
                        <>
                          <KeyRound className="h-3 w-3 text-amber-600" /> Approved · Pending User Password
                        </>
                      )}
                    </span>
                    <span className="inline-flex items-center rounded border border-[#D5CEBE] bg-[#FAF8F4] px-2 py-0.5 text-[11px] text-[#36332C]">
                      {resolveUserLocation(member, suppliers).country} · {resolveUserLocation(member, suppliers).timingName}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-mono-tabular text-[#5C584F]">
                    <Shield className="h-3.5 w-3.5 text-[#1B365D]" />
                    {member.role === 'importer' && member.team_role === 'admin' ? (
                      <span>{ROLE_NAMES[member.team_role]}</span>
                    ) : (
                      <select
                        value={member.team_role}
                        onChange={(e) => onUpdateUserRole(member.id, e.target.value as TeamRole)}
                        className="rounded border border-[#B8AE9A] bg-white px-2 py-1 text-xs"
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
                    )}
                  </div>
                  {!isPrimaryAdmin && (
                    <button
                      type="button"
                      onClick={() => onRemoveUser(member.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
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
                    className="inline-flex items-center gap-1 rounded border border-[#D5CEBE] bg-[#FAF8F4] px-2 py-0.5"
                  >
                    <CheckCircle2 className="h-3 w-3 text-emerald-600" /> {PERMISSION_LABELS[cap]}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

