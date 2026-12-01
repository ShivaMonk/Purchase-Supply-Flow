import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Archive,
  Bell,
  Boxes,
  ClipboardList,
  Clock,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
  FolderUp,
  LayoutDashboard,
  Layers,
  LogOut,
  MessageSquare,
  Plane,
  Plus,
  Search,
  Send,
  Ship,
  Truck,
  Users,
} from 'lucide-react';
import { CatalogueView } from './components/CatalogueView';
import { ClaimsView } from './components/ClaimsView';
import { ConsolidateFreightModal, type FreightConsolidationPayload } from './components/ConsolidateFreightModal';
import { ConsolidatePOModal } from './components/ConsolidatePOModal';
import { CustomDocsView } from './components/CustomDocsView';
import { DeliverablesView } from './components/DeliverablesView';
import { PaymentsView } from './components/PaymentsView';
import { PODetailModal } from './components/PODetailModal';
import { RFQModal } from './components/RFQModal';
import { ShipmentModal } from './components/ShipmentModal';
import { TeamManagementView } from './components/TeamManagementView';
import {
  calculateFreightConsolidationSummary,
  formatPlainScaled,
  moneyText,
  roundedCents,
  summarizePOLines,
} from './lib/calculations';
import { buildDraftBillOfLadingXlsx } from './lib/excelBL';
import {
  getAirFreightTrackingUrl,
  getMarineTrafficContainerUrl,
  getMarineTrafficVesselUrl,
} from './lib/marineTraffic';
import {
  canAccessRecord,
  canApproveLoginEmails,
  getUserSeatUsage,
  isStaffRole,
  resolvePermissions,
  ROLE_NAMES,
  validateUserSeatLimit,
} from './lib/permissions';
import {
  COUNTRY_LOCATIONS,
  formatDateTimeInTimezone,
  getLiveTimingSummary,
  resolveUserLocation,
  timezoneForCountry,
} from './lib/timezone';
import {
  INITIAL_ACTIVITY,
  INITIAL_ALERTS,
  INITIAL_ALLOCATIONS,
  INITIAL_CUSTOM_DOCS,
  INITIAL_MESSAGES,
  INITIAL_PAYMENT_INSTALLMENTS,
  INITIAL_PRICE_HISTORY,
  INITIAL_PRODUCTS,
  INITIAL_RECORDS,
  INITIAL_SUPPLIERS,
  SANDBOX_PROFILES,
} from './lib/seedData';
import { getSupabaseClient } from './lib/supabaseClient';
import type {
  ActivityEntry,
  AlertItem,
  CatalogueProduct,
  ContainerRecord,
  CurrencyCode,
  CustomDocument,
  FreightMode,
  MediaAttachment,
  MessageItem,
  PaymentInstallment,
  PermissionKey,
  POLine,
  PriceHistoryEntry,
  RFQLine,
  SFRecord,
  ShipmentAllocation,
  Supplier,
  UserProfile,
} from './lib/types';

type NavPage =
  | 'Dashboard'
  | 'Products'
  | 'RFQs'
  | 'Purchase Orders'
  | 'Shipments'
  | 'Custom Docs'
  | 'Suppliers'
  | 'Payments'
  | 'Claims'
  | 'Activity History'
  | 'Team'
  | 'Alerts'
  | 'Deliverables & Zip';

export default function App() {
  const [profiles, setProfiles] = useState<UserProfile[]>(SANDBOX_PROFILES);
  const [signedInUserId, setSignedInUserId] = useState<string | null>(null);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginMode, setLoginMode] = useState<'portal' | 'supabase'>('portal');
  const [authTab, setAuthTab] = useState<'signin' | 'signup'>('signin');
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupConfirm, setSignupConfirm] = useState('');
  const [signupSide, setSignupSide] = useState<'importer' | 'supplier'>('importer');
  const [signupSupplierId, setSignupSupplierId] = useState(INITIAL_SUPPLIERS[0]?.id || '');
  const [signupCountry, setSignupCountry] = useState('New Zealand');
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);

  const [suppliers, setSuppliers] = useState<Supplier[]>(INITIAL_SUPPLIERS);
  const [products, setProducts] = useState<CatalogueProduct[]>(INITIAL_PRODUCTS);
  const [priceHistory, setPriceHistory] = useState<PriceHistoryEntry[]>(INITIAL_PRICE_HISTORY);
  const [records, setRecords] = useState<SFRecord[]>(INITIAL_RECORDS);
  const [allocations, setAllocations] = useState<ShipmentAllocation[]>(INITIAL_ALLOCATIONS);
  const [customDocs, setCustomDocs] = useState<CustomDocument[]>(INITIAL_CUSTOM_DOCS);
  const [paymentInstallments, setPaymentInstallments] = useState<PaymentInstallment[]>(INITIAL_PAYMENT_INSTALLMENTS);
  const [alerts, setAlerts] = useState<AlertItem[]>(INITIAL_ALERTS);
  const [messages, setMessages] = useState<MessageItem[]>(INITIAL_MESSAGES);
  const [activity, setActivity] = useState<ActivityEntry[]>(INITIAL_ACTIVITY);

  const [page, setPage] = useState<NavPage>('Dashboard');
  const [searchQuery, setSearchQuery] = useState('');
  const [toast, setToast] = useState('');
  const [dashMsgRecordId, setDashMsgRecordId] = useState('rec-po-1');
  const [dashMsgBody, setDashMsgBody] = useState('');
  const [clockNow, setClockNow] = useState(() => new Date());

  // Modals
  const [activeRFQ, setActiveRFQ] = useState<SFRecord | null | 'new'>(null);
  const [activePOId, setActivePOId] = useState<string | null>(null);
  const [activeShipmentId, setActiveShipmentId] = useState<string | null>(null);
  const [showConsolidator, setShowConsolidator] = useState(false);
  const [freightConsolidatorConfig, setFreightConsolidatorConfig] = useState<{
    initialPO: SFRecord | null;
    initialLineIds: string[];
  } | null>(null);
  const [shipmentModeFilter, setShipmentModeFilter] = useState<'All' | FreightMode>('All');
  const [showSupplierForm, setShowSupplierForm] = useState<Supplier | null | 'new'>(null);
  const [supForm, setSupForm] = useState({ name: '', country: '', email: '' });

  useEffect(() => {
    const id = setInterval(() => setClockNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  const activeProfile = useMemo(
    () => (signedInUserId ? profiles.find((p) => p.id === signedInUserId) || null : null),
    [profiles, signedInUserId],
  );
  const permissions = useMemo(() => resolvePermissions(activeProfile), [activeProfile]);
  const isStaff = isStaffRole(activeProfile?.role);
  const has = (cap: PermissionKey) => permissions.includes(cap);

  const viewerLocation = useMemo(
    () => resolveUserLocation(activeProfile, suppliers),
    [activeProfile, suppliers],
  );
  const liveTiming = useMemo(
    () => getLiveTimingSummary(activeProfile, suppliers, clockNow),
    [activeProfile, suppliers, clockNow],
  );
  const formatViewerTime = (val: string | undefined | null) =>
    formatDateTimeInTimezone(val, viewerLocation.timezone);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 4500);
  };

  const logActivity = (
    entityType: ActivityEntry['entity_type'],
    entityId: string,
    entityRef: string,
    action: string,
    summary: string,
  ) => {
    if (!activeProfile) return;
    const nowIso = new Date().toISOString();
    const actorLoc = resolveUserLocation(activeProfile, suppliers);
    const localDt = formatDateTimeInTimezone(nowIso, actorLoc.timezone);
    setActivity((prev) => [
      {
        id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        happened_at: nowIso,
        actor_id: activeProfile.id,
        actor_name: activeProfile.name,
        actor_role: ROLE_NAMES[activeProfile.team_role],
        actor_country: actorLoc.country,
        actor_timezone: actorLoc.timezone,
        actor_local_datetime: localDt,
        entity_type: entityType,
        entity_id: entityId,
        entity_ref: entityRef,
        action,
        summary,
      },
      ...prev,
    ]);
  };

  // Strict row-level access filtering mirroring Supabase RLS
  const visibleRecords = useMemo(
    () => (activeProfile ? records.filter((r) => canAccessRecord(activeProfile, r.supplier_id)) : []),
    [records, activeProfile],
  );
  const visibleProducts = useMemo(
    () => (activeProfile ? products.filter((p) => canAccessRecord(activeProfile, p.supplier_id)) : []),
    [products, activeProfile],
  );
  const visibleSuppliers = useMemo(() => {
    if (!activeProfile) return [];
    return isStaff ? suppliers : suppliers.filter((s) => s.id === activeProfile.supplier_id);
  }, [suppliers, isStaff, activeProfile]);
  const visibleRecordIds = useMemo(() => new Set(visibleRecords.map((r) => r.id)), [visibleRecords]);
  const visibleAlerts = useMemo(
    () => alerts.filter((a) => visibleRecordIds.has(a.record_id)),
    [alerts, visibleRecordIds],
  );
  const visibleMessages = useMemo(
    () => messages.filter((m) => visibleRecordIds.has(m.record_id)),
    [messages, visibleRecordIds],
  );
  const visibleCustomDocs = useMemo(
    () => (activeProfile ? customDocs.filter((d) => canAccessRecord(activeProfile, d.supplier_id)) : []),
    [customDocs, activeProfile],
  );
  const visiblePaymentInstallments = useMemo(
    () => (activeProfile ? paymentInstallments.filter((p) => canAccessRecord(activeProfile, p.supplier_id)) : []),
    [paymentInstallments, activeProfile],
  );
  const visibleActivity = useMemo(() => {
    if (!activeProfile) return [];
    if (isStaff) return activity;
    return activity.filter((a) => visibleRecordIds.has(a.entity_id) || a.actor_id === activeProfile.id);
  }, [activity, isStaff, visibleRecordIds, activeProfile]);

  const supplierName = (id: string) => suppliers.find((s) => s.id === id)?.name || 'Unknown';
  const recordById = (id: string) => visibleRecords.find((r) => r.id === id);

  const openRecordFromNotification = (recordId: string) => {
    const rec = recordById(recordId);
    if (!rec) return;
    setAlerts((prev) => prev.map((a) => (a.record_id === recordId ? { ...a, seen: true } : a)));
    if (rec.kind === 'RFQ') setActiveRFQ(rec);
    else if (rec.kind === 'PO') setActivePOId(rec.id);
    else if (rec.kind === 'Shipment') setActiveShipmentId(rec.id);
    else setPage(rec.kind === 'Payment' ? 'Payments' : 'Claims');
  };

  // Login Handler
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    const emailClean = loginEmail.trim().toLowerCase();

    if (loginMode === 'supabase') {
      setLoginBusy(true);
      try {
        const db = getSupabaseClient();
        const { data, error } = await db.auth.signInWithPassword({ email: emailClean, password: loginPassword });
        if (error || !data.user) {
          setLoginError(error?.message || 'Supabase sign-in failed.');
          return;
        }
        const { data: liveProfile } = await db
          .from('profiles')
          .select('*')
          .eq('id', data.user.id)
          .maybeSingle();
        if (!liveProfile) {
          const { data: approvalRow } = await db
            .from('sf22_account_approvals')
            .select('approval_status, review_note')
            .eq('user_id', data.user.id)
            .maybeSingle();
          await db.auth.signOut().catch(() => {});
          if (approvalRow?.approval_status === 'rejected') {
            setLoginError(
              approvalRow.review_note
                ? `Login email declined by Importer Administration: ${approvalRow.review_note}`
                : 'Login email access was declined by Importer Administration.',
            );
          } else {
            setLoginError('Your login email is awaiting approval from Importer Administration.');
          }
          return;
        }
        const matched = profiles.find((p) => p.email?.toLowerCase() === emailClean) || {
          id: liveProfile.id,
          role: liveProfile.role,
          name: liveProfile.name,
          email: emailClean,
          supplier_id: liveProfile.supplier_id,
          team_role: liveProfile.team_role,
          permissions: liveProfile.permissions || {},
          approval_status: 'approved' as const,
        };
        setSignedInUserId(matched.id);
        setPage('Dashboard');
        notify(`Signed in via Supabase as ${data.user.email}`);
      } catch (err) {
        setLoginError(err instanceof Error ? err.message : 'Unable to reach Supabase.');
      } finally {
        setLoginBusy(false);
      }
      return;
    }

    const matched = profiles.find((p) => p.email?.toLowerCase() === emailClean);
    if (!matched) {
      setLoginError('No account matched that email. Create or activate your account by email first.');
      return;
    }
    if (matched.approval_status === 'pending_approval') {
      setLoginError('Your login email is pending approval from Importer Administration.');
      return;
    }
    if (matched.approval_status === 'rejected') {
      setLoginError('Your login email access was declined by Importer Administration.');
      return;
    }
    if (matched.password_set === false) {
      setSignupEmail(matched.email || emailClean);
      setSignupName(matched.name);
      setAuthTab('signup');
      setLoginError('This email was pre-approved by Importer Administration. Please create your own password below to activate it.');
      return;
    }
    if (matched.user_password) {
      if (loginPassword !== matched.user_password) {
        setLoginError('Incorrect password for this account.');
        return;
      }
    } else if (!loginPassword || loginPassword.length < 4) {
      setLoginError('Enter your password (min 4 characters in sandbox mode).');
      return;
    }
    setSignedInUserId(matched.id);
    setPage('Dashboard');
    notify(`Signed in as ${matched.name}`);
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    const emailClean = signupEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailClean)) {
      setLoginError('Enter a valid email address.');
      return;
    }
    if (signupPassword.length < 8) {
      setLoginError('Password must be at least 8 characters long.');
      return;
    }
    if (signupPassword !== signupConfirm) {
      setLoginError('Password and confirmation do not match.');
      return;
    }

    if (loginMode === 'supabase') {
      setLoginBusy(true);
      try {
        const db = getSupabaseClient();
        const { data: counts } = await db.rpc('sf22_user_seat_counts');
        if (counts) {
          if (signupSide === 'importer' && Number(counts.importer_count) >= 5) {
            setLoginError('Maximum 5 importer side users reached.');
            return;
          }
          if (signupSide === 'supplier' && Number(counts.supplier_count) >= 5) {
            setLoginError('Maximum 5 exporter / supplier side users reached.');
            return;
          }
        }
        const { data, error } = await db.auth.signUp({
          email: emailClean,
          password: signupPassword,
          options: {
            data: {
              name: signupName.trim() || emailClean,
              side: signupSide,
              supplier_id: signupSide === 'supplier' ? signupSupplierId : null,
            },
          },
        });
        if (error) {
          setLoginError(error.message);
          return;
        }
        if (data.session) {
          await db.rpc('sf22_register_user_by_email', {
            p_name: signupName.trim() || emailClean,
            p_side: signupSide,
            p_team_role: signupSide === 'importer' ? 'purchasing' : 'sales',
            p_supplier_id: signupSide === 'supplier' ? signupSupplierId : null,
            p_country: signupCountry,
            p_timezone: timezoneForCountry(signupCountry, signupSide === 'supplier' ? 'supplier' : 'employee'),
          });
          await db.auth.signOut().catch(() => {});
          notify(`Account submitted for ${emailClean}. Login email awaits approval from Importer Administration.`);
        } else {
          notify(`Verification email sent to ${emailClean}. After confirming email, Importer Administration will approve your login email.`);
        }
        setAuthTab('signin');
        setLoginEmail(emailClean);
        setSignupPassword('');
        setSignupConfirm('');
      } catch (err) {
        setLoginError(err instanceof Error ? err.message : 'Unable to register account.');
      } finally {
        setLoginBusy(false);
      }
      return;
    }

    const existingAccount = profiles.find((p) => (p.email || '').trim().toLowerCase() === emailClean);
    if (existingAccount) {
      if (existingAccount.approval_status === 'pending_approval') {
        setLoginError('This email is already registered and awaiting approval from Importer Administration.');
        return;
      }
      if (existingAccount.approval_status !== 'rejected') {
        if (existingAccount.password_set !== false) {
          setLoginError('An active account with this email already exists. Please use Sign In.');
          return;
        }
        const now = new Date().toISOString();
        setProfiles((prev) =>
          prev.map((p) =>
            p.id === existingAccount.id
              ? { ...p, password_set: true, user_password: signupPassword, approval_status: 'approved', updated_at: now }
              : p,
          ),
        );
        setSignedInUserId(existingAccount.id);
        setPage('Dashboard');
        setSignupPassword('');
        setSignupConfirm('');
        notify(`Password created! Welcome ${existingAccount.name}.`);
        return;
      }
    }

    const quotaCheck = validateUserSeatLimit(profiles, signupSide, emailClean);
    if (!quotaCheck.ok) {
      setLoginError(quotaCheck.error);
      return;
    }

    if (!signupName.trim()) {
      setLoginError('Enter your full name.');
      return;
    }

    const now = new Date().toISOString();
    const signupTz = timezoneForCountry(signupCountry, signupSide === 'supplier' ? 'supplier' : 'employee');
    const newProfile: UserProfile = {
      id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: signupSide === 'importer' ? 'employee' : 'supplier',
      name: signupName.trim(),
      email: emailClean,
      supplier_id: signupSide === 'supplier' ? signupSupplierId : null,
      team_role: signupSide === 'importer' ? 'purchasing' : 'sales',
      permissions: {},
      password_set: true,
      user_password: signupPassword,
      approval_status: 'pending_approval',
      country: signupCountry,
      timezone: signupTz,
      updated_at: now,
    };
    setProfiles((prev) => [...prev.filter((p) => (p.email || '').trim().toLowerCase() !== emailClean), newProfile]);
    setActivity((prev) => [
      {
        id: `act-${Date.now()}`,
        entity_type: 'Team',
        entity_id: newProfile.id,
        entity_ref: newProfile.email || newProfile.name,
        actor_id: newProfile.id,
        actor_name: newProfile.name,
        actor_role: ROLE_NAMES[newProfile.team_role],
        actor_country: signupCountry,
        actor_timezone: signupTz,
        actor_local_datetime: formatDateTimeInTimezone(now, signupTz),
        action: 'LOGIN_EMAIL_APPROVAL_REQUESTED',
        summary: `${newProfile.email} (${signupSide}) requested login email approval from Importer Administration.`,
        happened_at: now,
      },
      ...prev,
    ]);
    setAuthTab('signin');
    setLoginEmail(emailClean);
    setSignupName('');
    setSignupEmail('');
    setSignupPassword('');
    setSignupConfirm('');
    notify(`Account & password saved for ${newProfile.email}. Awaiting approval from Importer Administration.`);
  };

  const handleInviteUserByEmail = (payload: {
    name: string;
    email: string;
    side: 'importer' | 'supplier';
    team_role: UserProfile['team_role'];
    supplier_id?: string | null;
    country?: string;
    timezone?: string;
  }): { ok: true } | { ok: false; error: string } => {
    if (!canApproveLoginEmails(activeProfile)) {
      return { ok: false, error: 'Only Importer Administration can create and pre-approve login emails.' };
    }
    const check = validateUserSeatLimit(profiles, payload.side, payload.email);
    if (!check.ok) return check;
    const now = new Date().toISOString();
    const resolvedSupId = payload.side === 'supplier' ? payload.supplier_id || suppliers[0]?.id || null : null;
    const defaultCountry =
      payload.country ||
      (payload.side === 'supplier'
        ? suppliers.find((s) => s.id === resolvedSupId)?.country || 'China (Yiwu)'
        : 'New Zealand');
    const resolvedTz =
      payload.timezone || timezoneForCountry(defaultCountry, payload.side === 'supplier' ? 'supplier' : 'employee');
    const newUser: UserProfile = {
      id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: payload.side === 'importer' ? (payload.team_role === 'admin' ? 'importer' : 'employee') : 'supplier',
      name: payload.name,
      email: payload.email.toLowerCase(),
      supplier_id: resolvedSupId,
      team_role: payload.team_role,
      permissions: {},
      password_set: false,
      approval_status: 'approved',
      country: defaultCountry,
      timezone: resolvedTz,
      updated_at: now,
    };
    setProfiles((prev) => [...prev, newUser]);
    logActivity(
      'Team',
      newUser.id,
      newUser.email || newUser.name,
      'USER_INVITED_BY_EMAIL',
      `Importer Administration pre-approved ${payload.side} email ${newUser.email} (${defaultCountry}).`,
    );
    notify(`Pre-approved ${newUser.email}. User can now set their own password on login.`);
    return { ok: true };
  };

  const handleReviewAccountApproval = (
    userId: string,
    decision: 'approved' | 'rejected',
    teamRole?: UserProfile['team_role'],
    supplierId?: string | null,
  ): { ok: true } | { ok: false; error: string } => {
    if (!canApproveLoginEmails(activeProfile)) {
      return { ok: false, error: 'Only Importer Administration holds login email approval authority.' };
    }
    const target = profiles.find((p) => p.id === userId);
    if (!target) {
      return { ok: false, error: 'Requested account not found.' };
    }
    const targetSide: 'importer' | 'supplier' = target.role === 'supplier' ? 'supplier' : 'importer';
    if (decision === 'approved') {
      const check = validateUserSeatLimit(profiles, targetSide, target.email || '', target.id);
      if (!check.ok) return check;
    }
    const now = new Date().toISOString();
    const nextTeamRole = teamRole || target.team_role;
    setProfiles((prev) =>
      prev.map((p) =>
        p.id === userId
          ? {
              ...p,
              approval_status: decision,
              team_role: nextTeamRole,
              role: targetSide === 'supplier' ? 'supplier' : nextTeamRole === 'admin' ? 'importer' : 'employee',
              supplier_id: targetSide === 'supplier' ? (supplierId ?? p.supplier_id) : null,
              updated_at: now,
            }
          : p,
      ),
    );
    logActivity(
      'Team',
      userId,
      target.email || target.name,
      decision === 'approved' ? 'LOGIN_EMAIL_APPROVED' : 'LOGIN_EMAIL_DECLINED',
      `Importer Administration ${decision === 'approved' ? 'approved' : 'declined'} login email ${target.email || target.name}.`,
    );
    notify(
      decision === 'approved'
        ? `Approved login email access for ${target.email || target.name}.`
        : `Declined login email request for ${target.email || target.name}.`,
    );
    return { ok: true };
  };

  const handleRemoveUser = (userId: string) => {
    const target = profiles.find((p) => p.id === userId);
    if (!target || userId === signedInUserId) return;
    setProfiles((prev) => prev.filter((p) => p.id !== userId));
    logActivity('Team', userId, target.email || target.name, 'USER_REMOVED', `Removed user seat for ${target.email || target.name}.`);
    notify(`Removed user ${target.name}.`);
  };

  const handleUpdateUserRole = (userId: string, nextRole: UserProfile['team_role']) => {
    const target = profiles.find((p) => p.id === userId);
    if (!target) return;
    setProfiles((prev) =>
      prev.map((p) =>
        p.id === userId
          ? {
              ...p,
              role: p.role === 'supplier' ? 'supplier' : nextRole === 'admin' ? 'importer' : 'employee',
              team_role: nextRole,
              updated_at: new Date().toISOString(),
            }
          : p,
      ),
    );
    logActivity(
      'Team',
      userId,
      target.email || target.name,
      'USER_ROLE_UPDATED',
      `Updated role for ${target.name} to ${ROLE_NAMES[nextRole]}.`,
    );
    notify(`Updated role for ${target.name} to ${ROLE_NAMES[nextRole]}.`);
  };

  const signInAsUser = (userId: string) => {
    const target = profiles.find((p) => p.id === userId);
    if (!target) return;
    if (target.approval_status === 'pending_approval') {
      setLoginError(`"${target.name}" (${target.email}) is awaiting login email approval from Importer Administration.`);
      return;
    }
    if (target.approval_status === 'rejected') {
      setLoginError(`"${target.name}" (${target.email}) was declined by Importer Administration.`);
      return;
    }
    if (target.password_set === false) {
      setSignupEmail(target.email || '');
      setSignupName(target.name);
      setAuthTab('signup');
      setLoginError(`"${target.name}" was pre-approved by Importer Administration and must create their own password first.`);
      return;
    }
    setSignedInUserId(userId);
    setActiveRFQ(null);
    setActivePOId(null);
    setActiveShipmentId(null);
    setPage('Dashboard');
    notify(`Signed in as ${target.name} (${ROLE_NAMES[target.team_role]})`);
  };

  const handleLogout = async () => {
    if (loginMode === 'supabase') {
      await getSupabaseClient().auth.signOut().catch(() => {});
    }
    setSignedInUserId(null);
    setActiveRFQ(null);
    setActivePOId(null);
    setActiveShipmentId(null);
    setPage('Dashboard');
    setLoginPassword('');
  };

  // Handlers
  const handleBulkImportProducts = (items: Omit<CatalogueProduct, 'id' | 'created_at' | 'updated_at'>[]) => {
    const now = new Date().toISOString();
    const newHist: PriceHistoryEntry[] = [];
    setProducts((prev) => {
      const map = new Map(prev.map((p) => [p.internal_sku.toLowerCase(), p]));
      for (const item of items) {
        const key = item.internal_sku.toLowerCase();
        const existing = map.get(key);
        const id = existing?.id || `prod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        map.set(key, {
          ...item,
          id,
          created_at: existing?.created_at || now,
          updated_at: now,
        });
        if (Number(item.last_unit_price) > 0) {
          newHist.push({
            id: `ph-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            product_id: id,
            internal_sku: item.internal_sku,
            supplier_sku: item.supplier_sku,
            supplier_id: item.supplier_id,
            currency: item.default_currency,
            unit_price: item.last_unit_price,
            source_type: 'Catalogue',
            source_ref: 'CSV Import',
            recorded_at: now,
          });
        }
      }
      return [...map.values()];
    });
    if (newHist.length) setPriceHistory((prev) => [...newHist, ...prev]);
    logActivity('Catalogue', 'MASTER', 'CATALOGUE', 'BULK_CSV_IMPORT', `Imported/updated ${items.length} products via CSV.`);
    notify(`Imported ${items.length} catalogue products.`);
  };

  const handleAddSingleProduct = (item: Omit<CatalogueProduct, 'id' | 'created_at' | 'updated_at'>) => {
    const now = new Date().toISOString();
    const id = `prod-${Date.now()}`;
    setProducts((prev) => [{ ...item, id, created_at: now, updated_at: now }, ...prev]);
    if (Number(item.last_unit_price) > 0) {
      setPriceHistory((prev) => [
        {
          id: `ph-${Date.now()}`,
          product_id: id,
          internal_sku: item.internal_sku,
          supplier_sku: item.supplier_sku,
          supplier_id: item.supplier_id,
          currency: item.default_currency,
          unit_price: item.last_unit_price,
          source_type: 'Catalogue',
          source_ref: 'Manual Entry',
          recorded_at: now,
        },
        ...prev,
      ]);
    }
    logActivity('Catalogue', id, item.internal_sku, 'PRODUCT_CREATED', `Added ${item.internal_sku} (${item.name}) to Master Catalogue.`);
    notify(`Added ${item.internal_sku} to Master Catalogue.`);
  };

  const handleSaveRFQ = (data: {
    id?: string;
    reference: string;
    title: string;
    supplier_id: string;
    currency: CurrencyCode;
    due: string;
    details: string;
    status: string;
    lines: RFQLine[];
  }) => {
    const now = new Date().toISOString();
    let totalCents = 0n;
    for (const l of data.lines) {
      totalCents += roundedCents(l.quantity, l.price || l.target || '0') ?? 0n;
    }
    const amountStr = formatPlainScaled(totalCents, 2);

    if (data.id) {
      setRecords((prev) =>
        prev.map((r) =>
          r.id === data.id
            ? {
                ...r,
                reference: data.reference,
                title: data.title,
                currency: data.currency,
                due: data.due,
                details: data.details,
                status: data.status,
                amount: amountStr,
                updated_at: now,
                rfq_lines: data.lines,
              }
            : r,
        ),
      );
      if (!isStaff) {
        setAlerts((prev) => [
          {
            id: `al-${Date.now()}`,
            record_id: data.id!,
            user_id: 'usr-admin-1',
            body: `${activeProfile?.name} submitted unit price quotation on ${data.reference}`,
            seen: false,
            created_at: now,
          },
          ...prev,
        ]);
      }
      logActivity(
        'RFQ',
        data.id,
        data.reference,
        isStaff ? 'RFQ_UPDATED' : 'SUPPLIER_QUOTED',
        isStaff ? `Updated ${data.reference} (${data.lines.length} lines).` : `Supplier submitted quotation on ${data.reference}.`,
      );
      notify(`Saved ${data.reference}.`);
    } else {
      const id = `rec-rfq-${Date.now()}`;
      setRecords((prev) => [
        {
          id,
          kind: 'RFQ',
          reference: data.reference,
          title: data.title,
          supplier_id: data.supplier_id,
          status: 'Open',
          currency: data.currency,
          progress: 25,
          amount: amountStr,
          due: data.due,
          details: data.details,
          created_at: now,
          updated_at: now,
          rfq_lines: data.lines,
        },
        ...prev,
      ]);
      logActivity('RFQ', id, data.reference, 'RFQ_CREATED', `Created ${data.reference} with ${data.lines.length} product line(s).`);
      notify(`Created ${data.reference}.`);
    }
    setActiveRFQ(null);
  };

  const handleApproveRFQLines = (
    rfqId: string,
    lineIds: string[],
    decision: 'Approved' | 'Rejected' | 'Negotiate',
    negotiationNote?: string,
  ) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const targetRfq = records.find((r) => r.id === rfqId);
    setRecords((prev) =>
      prev.map((r) =>
        r.id === rfqId
          ? {
              ...r,
              updated_at: now,
              rfq_lines: (r.rfq_lines || []).map((l) =>
                lineIds.includes(l.id)
                  ? {
                      ...l,
                      approval_status: decision,
                      approved_qty: decision === 'Approved' ? l.approved_qty || l.quantity : undefined,
                      approved_by: activeProfile.name,
                      approved_at: now,
                      negotiation_note:
                        decision === 'Negotiate'
                          ? negotiationNote?.trim() || l.negotiation_note || 'Counter-offer requested by importer'
                          : l.negotiation_note,
                    }
                  : l,
              ),
            }
          : r,
      ),
    );
    if (decision === 'Negotiate') {
      setAlerts((prev) => [
        {
          id: `al-neg-${Date.now()}`,
          record_id: rfqId,
          user_id: 'usr-sup-a',
          body: `${targetRfq?.reference || 'RFQ'}: Importer marked ${lineIds.length} line(s) for Negotiation${negotiationNote ? ` (${negotiationNote})` : ''}`,
          seen: false,
          created_at: now,
        },
        ...prev,
      ]);
    }
    logActivity(
      'RFQ',
      rfqId,
      targetRfq?.reference || rfqId,
      `RFQ_LINES_${decision.toUpperCase()}`,
      `${decision} ${lineIds.length} product line(s) on ${targetRfq?.reference || rfqId}.`,
    );
    notify(`${decision} ${lineIds.length} RFQ line(s).`);
  };

  const handleCreateConsolidatedPO = (payload: {
    supplier_id: string;
    reference: string;
    title: string;
    currency: CurrencyCode;
    incoterms: string;
    pol: string;
    pod: string;
    lines: Omit<POLine, 'po_id'>[];
  }) => {
    const now = new Date().toISOString();
    const poId = `rec-po-${Date.now()}`;
    const poLines: POLine[] = payload.lines.map((l) => ({ ...l, po_id: poId }));
    const summary = summarizePOLines(poLines);
    const usedRfqLineIds = new Set(poLines.map((l) => l.source_rfq_line_id).filter(Boolean));
    const sourceRefs = [...new Set(poLines.map((l) => l.source_rfq_ref).filter(Boolean))];

    setRecords((prev) => [
      {
        id: poId,
        kind: 'PO',
        reference: payload.reference,
        title: payload.title,
        supplier_id: payload.supplier_id,
        status: 'Draft',
        currency: payload.currency,
        progress: 10,
        amount: formatPlainScaled(summary.totalAmountCents, 2),
        incoterms: payload.incoterms,
        pol: payload.pol,
        pod: payload.pod,
        sf21_source: 'rfq-multi',
        details: `Consolidated from ${sourceRefs.join(', ') || 'approved RFQs'}.`,
        created_at: now,
        updated_at: now,
        po_lines: poLines,
      },
      ...prev.map((r) =>
        r.kind === 'RFQ'
          ? {
              ...r,
              rfq_lines: (r.rfq_lines || []).map((l) =>
                usedRfqLineIds.has(l.id) ? { ...l, consolidated_po_id: poId } : l,
              ),
            }
          : r,
      ),
    ]);

    const newPrices: PriceHistoryEntry[] = poLines.map((l, i) => ({
      id: `ph-po-${Date.now()}-${i}`,
      product_id: l.product_id,
      internal_sku: l.internal_sku,
      supplier_sku: l.supplier_sku,
      supplier_id: payload.supplier_id,
      currency: payload.currency,
      unit_price: l.unit_price,
      source_type: 'PO',
      source_ref: payload.reference,
      recorded_at: now,
    }));
    setPriceHistory((prev) => [...newPrices, ...prev]);

    logActivity(
      'PO',
      poId,
      payload.reference,
      'MULTI_RFQ_CONSOLIDATED',
      `Created ${payload.reference} (${poLines.length} lines from ${sourceRefs.join(', ')}) totaling ${moneyText(summary.totalAmountCents, payload.currency)}.`,
    );
    setShowConsolidator(false);
    setActivePOId(poId);
    notify(`Created ${payload.reference} from ${sourceRefs.length} RFQ(s).`);
  };

  const handleUpdatePOLines = (poId: string, updatedLines: POLine[], summaryDesc: string) => {
    const now = new Date().toISOString();
    const summary = summarizePOLines(updatedLines);
    const po = records.find((r) => r.id === poId);
    setRecords((prev) =>
      prev.map((r) =>
        r.id === poId
          ? {
              ...r,
              amount: formatPlainScaled(summary.totalAmountCents, 2),
              updated_at: now,
              po_lines: updatedLines,
            }
          : r,
      ),
    );
    logActivity('PO', poId, po?.reference || poId, 'PO_LINES_UPDATED', summaryDesc);
  };

  const handleConfirmPOLines = (poId: string, lineIds: string[], party: 'supplier' | 'importer', confirmed: boolean) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const po = records.find((r) => r.id === poId);
    setRecords((prev) =>
      prev.map((r) =>
        r.id === poId
          ? {
              ...r,
              updated_at: now,
              po_lines: (r.po_lines || []).map((l) => {
                if (!lineIds.includes(l.id)) return l;
                return party === 'supplier'
                  ? {
                      ...l,
                      supplier_confirmed: confirmed,
                      supplier_confirmed_by: confirmed ? activeProfile.name : undefined,
                      supplier_confirmed_at: confirmed ? now : undefined,
                    }
                  : {
                      ...l,
                      importer_confirmed: confirmed,
                      importer_confirmed_by: confirmed ? activeProfile.name : undefined,
                      importer_confirmed_at: confirmed ? now : undefined,
                    };
              }),
            }
          : r,
      ),
    );
    logActivity(
      'PO',
      poId,
      po?.reference || poId,
      `${party.toUpperCase()}_LINE_CONFIRM`,
      `${confirmed ? 'Confirmed' : 'Unconfirmed'} ${lineIds.length} ${party} line(s) on ${po?.reference || poId}.`,
    );
    notify(`${confirmed ? 'Confirmed' : 'Updated'} ${lineIds.length} line(s).`);
  };

  const handleAddAllocation = (alloc: Omit<ShipmentAllocation, 'id' | 'created_at' | 'created_by'>) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const id = `alloc-${Date.now()}`;
    const shp = records.find((r) => r.id === alloc.shipment_id);
    setAllocations((prev) => [
      ...prev,
      { ...alloc, id, created_by: activeProfile.name, created_at: now },
    ]);
    logActivity(
      'Shipment',
      alloc.shipment_id,
      shp?.reference || alloc.shipment_id,
      alloc.freight_mode === 'Air Freight' ? 'AIR_FREIGHT_ALLOCATED' : 'CONTAINER_ALLOCATED',
      `Allocated ${alloc.allocated_qty} units (${alloc.cartons} ctns, ${alloc.cbm} CBM, ${alloc.gross_kg} kg) to ${alloc.freight_mode || 'Container'}.`,
    );
    notify('Partial shipment freight allocation saved.');
  };

  const handleAddContainer = (container: Omit<ContainerRecord, 'id'>) => {
    const id = `cnt-${Date.now()}`;
    setRecords((prev) =>
      prev.map((r) =>
        r.id === container.shipment_id
          ? { ...r, containers: [...(r.containers || []), { ...container, id }] }
          : r,
      ),
    );
    notify(`Added container ${container.container_no}.`);
  };

  const handleUpdateShipmentMeta = (
    shipmentId: string,
    patch: {
      freight_mode: FreightMode;
      vessel: string;
      vessel_imo?: string;
      vessel_mmsi?: string;
      carrier_name: string;
      tracking_number: string;
      flight_number: string;
      pol: string;
      pod: string;
      eta: string;
      status: string;
    },
  ) => {
    const now = new Date().toISOString();
    const shp = records.find((r) => r.id === shipmentId);
    setRecords((prev) =>
      prev.map((r) =>
        r.id === shipmentId
          ? {
              ...r,
              freight_mode: patch.freight_mode,
              vessel: patch.vessel,
              vessel_imo: patch.vessel_imo || '',
              vessel_mmsi: patch.vessel_mmsi || '',
              carrier_name: patch.carrier_name,
              tracking_number: patch.tracking_number,
              flight_number: patch.flight_number,
              pol: patch.pol,
              pod: patch.pod,
              eta: patch.eta,
              status: patch.status,
              updated_at: now,
            }
          : r,
      ),
    );
    logActivity(
      'Shipment',
      shipmentId,
      shp?.reference || shipmentId,
      patch.freight_mode === 'Air Freight' ? 'AIR_TRACKING_UPDATED' : 'VESSEL_ETA_UPDATED',
      patch.freight_mode === 'Air Freight'
        ? `Updated Air Freight ${shp?.reference}: Carrier ${patch.carrier_name || 'TBD'}, Tracking/AWB ${patch.tracking_number || 'TBD'}, Flight ${patch.flight_number || '—'}, ETA ${patch.eta || 'TBD'}, Status ${patch.status}.`
        : `Updated Sea Shipment ${shp?.reference}: Vessel ${patch.vessel || 'TBD'}, ETA ${patch.eta || 'TBD'}, Status ${patch.status}.`,
    );
    notify(patch.freight_mode === 'Air Freight' ? 'Updated Air Freight carrier & tracking details.' : 'Updated Sea Container vessel, IMO/MMSI & ETA.');
  };

  const handleConsolidatePOItemsToFreight = (payload: FreightConsolidationPayload) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const isAir = payload.freight_mode === 'Air Freight';

    // Compute exact cargo totals using PO line specs + quantities
    const allPOLinesMap = new Map<string, POLine>();
    for (const r of records) {
      if (r.kind === 'PO') {
        for (const l of r.po_lines || []) allPOLinesMap.set(l.id, l);
      }
    }
    const cargoSummary = calculateFreightConsolidationSummary(
      payload.items
        .map((it) => {
          const line = allPOLinesMap.get(it.po_line_id);
          return line ? { ...line, quantity: it.quantity } : null;
        })
        .filter((x): x is POLine & { quantity: string } => Boolean(x)),
    );

    let targetShipmentId = payload.existing_shipment_id || '';
    let targetContainerId: string | null = payload.existing_container_id || null;
    let targetRef = '';

    if (payload.target_mode === 'new' && payload.new_shipment) {
      targetShipmentId = `rec-shp-${Date.now()}`;
      targetRef = payload.new_shipment.reference;
      const newContainerId = !isAir ? `cnt-${Date.now()}` : null;
      targetContainerId = newContainerId;

      const newContainers: ContainerRecord[] = !isAir
        ? [
            {
              id: newContainerId!,
              shipment_id: targetShipmentId,
              container_no: payload.new_shipment.container_no || 'TBD-CNT-001',
              size: payload.new_shipment.container_size || '40HQ',
              max_cbm: 67.5,
              max_kg: 26500,
            },
          ]
        : [];

      const firstPoId = payload.items[0]?.po_id || null;
      const newShipmentRecord: SFRecord = {
        id: targetShipmentId,
        kind: 'Shipment',
        reference: targetRef,
        title: payload.new_shipment.title,
        supplier_id: payload.supplier_id,
        status: 'Booked',
        currency: 'USD',
        progress: 25,
        amount: '0.00',
        eta: payload.new_shipment.eta || undefined,
        freight_mode: payload.freight_mode,
        vessel: !isAir ? payload.new_shipment.vessel || 'Vessel TBD' : undefined,
        carrier_name: isAir ? payload.new_shipment.carrier_name || 'Air Cargo Carrier' : undefined,
        tracking_number: isAir ? payload.new_shipment.tracking_number || '' : undefined,
        flight_number: isAir ? payload.new_shipment.flight_number || '' : undefined,
        pol: payload.new_shipment.pol,
        pod: payload.new_shipment.pod,
        consignee: 'Global Waves Limited',
        notify_party: 'Global Waves Limited — Import Logistics',
        sf21_purchase_order: firstPoId,
        containers: newContainers,
        details: `Consolidated ${payload.items.length} PO line(s) via ${payload.freight_mode}: ${cargoSummary.totalUnits} units, ${cargoSummary.totalCartons} cartons, ${cargoSummary.grossKgText} kg GW, ${cargoSummary.cbmText} CBM.`,
        created_at: now,
        updated_at: now,
      };
      setRecords((prev) => [newShipmentRecord, ...prev]);
    } else {
      const existing = records.find((r) => r.id === targetShipmentId);
      targetRef = existing?.reference || targetShipmentId;
      if (isAir) targetContainerId = null;
    }

    const createdAllocs: ShipmentAllocation[] = payload.items.map((item, idx) => ({
      id: `alloc-${Date.now()}-${idx}`,
      shipment_id: targetShipmentId,
      freight_mode: payload.freight_mode,
      container_id: isAir ? null : targetContainerId,
      po_id: item.po_id,
      po_line_id: item.po_line_id,
      allocated_qty: item.quantity,
      cartons: item.cartons,
      cbm: item.cbm,
      gross_kg: item.gross_kg,
      net_kg: item.net_kg,
      created_by: activeProfile.name,
      created_at: now,
    }));

    setAllocations((prev) => [...prev, ...createdAllocs]);

    logActivity(
      'Shipment',
      targetShipmentId,
      targetRef,
      isAir ? 'PO_CONSOLIDATED_TO_AIR_FREIGHT' : 'PO_CONSOLIDATED_TO_CONTAINER',
      `Moved ${payload.items.length} PO line(s) to ${payload.freight_mode} ${targetRef} (${cargoSummary.totalUnits} units, ${cargoSummary.totalCartons} ctns, ${cargoSummary.grossKgText} kg GW / ${cargoSummary.netKgText} kg NW, ${cargoSummary.cbmText} CBM${isAir ? `, Chargeable ${cargoSummary.chargeableKgText} kg` : ''}).`,
    );

    setFreightConsolidatorConfig(null);
    setActivePOId(null);
    setPage('Shipments');
    setActiveShipmentId(targetShipmentId);
    notify(
      `Consolidated ${payload.items.length} PO item(s) into ${payload.freight_mode} ${targetRef}: ${cargoSummary.totalUnits} units · ${cargoSummary.totalCartons} ctns · ${cargoSummary.grossKgText} kg · ${cargoSummary.cbmText} CBM.`,
    );
  };

  const registerDraftBLForShipment = async (shipment: SFRecord) => {
    if (!activeProfile) return;
    const supplier = suppliers.find((s) => s.id === shipment.supplier_id);
    const supplierPOs = records.filter((r) => r.kind === 'PO' && r.supplier_id === shipment.supplier_id);
    const poLines = supplierPOs.flatMap((p) => p.po_lines || []);
    const shpAllocs = allocations.filter((a) => a.shipment_id === shipment.id);
    const result = await buildDraftBillOfLadingXlsx({
      shipment,
      supplier,
      containers: shipment.containers || [],
      allocations: shpAllocs,
      poLines,
      purchaseOrders: supplierPOs,
    });
    const now = new Date().toISOString();
    setRecords((prev) =>
      prev.map((r) =>
        r.id === shipment.id
          ? { ...r, draft_bl_number: result.blNumber, draft_bl_generated_at: now }
          : r,
      ),
    );
    setCustomDocs((prev) => {
      const filtered = prev.filter(
        (d) => !(d.record_id === shipment.id && d.doc_category === 'Draft Bill of Lading' && d.auto_generated),
      );
      return [
        {
          id: `doc-bl-${Date.now()}`,
          record_id: shipment.id,
          supplier_id: shipment.supplier_id,
          doc_category: 'Draft Bill of Lading',
          doc_title: `${result.blNumber} (Both-Party Confirmed)`,
          filename: result.filename,
          mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          size_bytes: result.bytes.byteLength,
          data_url: result.dataUrl,
          uploaded_by: activeProfile.name,
          uploaded_role: ROLE_NAMES[activeProfile.team_role],
          uploaded_at: now,
          review_status: 'Approved',
          auto_generated: true,
        },
        ...filtered,
      ];
    });
    logActivity(
      'Document',
      shipment.id,
      shipment.reference,
      'DRAFT_EXCEL_BL_GENERATED',
      `Auto-generated Draft Excel Bill of Lading (${result.filename}) after both-party container confirmation.`,
    );
    return result;
  };

  const handleConfirmContainerDetails = async (
    shipmentId: string,
    party: 'importer' | 'supplier',
    confirmed: boolean,
  ) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    let updatedTarget: SFRecord | null = null;
    setRecords((prev) =>
      prev.map((r) => {
        if (r.id !== shipmentId) return r;
        const next: SFRecord =
          party === 'importer'
            ? {
                ...r,
                importer_confirmed: confirmed,
                importer_confirmed_by: confirmed ? activeProfile.name : undefined,
                importer_confirmed_at: confirmed ? now : undefined,
                updated_at: now,
              }
            : {
                ...r,
                supplier_confirmed: confirmed,
                supplier_confirmed_by: confirmed ? activeProfile.name : undefined,
                supplier_confirmed_at: confirmed ? now : undefined,
                updated_at: now,
              };
        updatedTarget = next;
        return next;
      }),
    );

    const shp = updatedTarget || records.find((r) => r.id === shipmentId);
    if (shp) {
      logActivity(
        'Shipment',
        shipmentId,
        shp.reference,
        `${party.toUpperCase()}_CONTAINER_CONFIRM`,
        `${confirmed ? 'Confirmed' : 'Revoked'} ${party} container details on ${shp.reference}.`,
      );
      if (shp.importer_confirmed && shp.supplier_confirmed) {
        await registerDraftBLForShipment(shp);
        setAlerts((prev) => [
          {
            id: `al-bl-${Date.now()}`,
            record_id: shipmentId,
            user_id: isStaff ? 'usr-sup-a' : 'usr-admin-1',
            body: `Both parties confirmed ${shp.reference} — Draft Excel Bill of Lading (.xlsx) generated in Custom Docs`,
            seen: false,
            created_at: now,
          },
          ...prev,
        ]);
        notify(`Both parties confirmed ${shp.reference}. Draft Excel B/L generated in Custom Docs!`);
      } else {
        notify(`${party === 'importer' ? 'Importer' : 'Supplier'} container confirmation updated.`);
      }
    }
  };

  const handleUploadCustomDoc = (
    doc: Omit<CustomDocument, 'id' | 'uploaded_by' | 'uploaded_role' | 'uploaded_at' | 'review_status'>,
  ) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const rec = records.find((r) => r.id === doc.record_id);
    const entry: CustomDocument = {
      ...doc,
      id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      uploaded_by: activeProfile.name,
      uploaded_role: ROLE_NAMES[activeProfile.team_role],
      uploaded_at: now,
      review_status: 'Uploaded',
    };
    setCustomDocs((prev) => [entry, ...prev]);
    setAlerts((prev) => [
      {
        id: `al-doc-${Date.now()}`,
        record_id: doc.record_id,
        user_id: isStaff ? 'usr-sup-a' : 'usr-admin-1',
        body: `${activeProfile.name} uploaded ${doc.doc_category} (${doc.filename}) for ${rec?.reference || doc.record_id}`,
        seen: false,
        created_at: now,
      },
      ...prev,
    ]);
    logActivity(
      'Document',
      doc.record_id,
      rec?.reference || doc.record_id,
      'CUSTOM_DOC_UPLOADED',
      `Uploaded ${doc.doc_category} (${doc.filename}).`,
    );
    notify(`Uploaded ${doc.doc_category}.`);
  };

  const handleReviewCustomDoc = (docId: string, status: CustomDocument['review_status'], notes?: string) => {
    const doc = customDocs.find((d) => d.id === docId);
    const cleanedNote = notes?.trim() || '';
    setCustomDocs((prev) =>
      prev.map((d) =>
        d.id === docId
          ? {
              ...d,
              review_status: status,
              review_notes: status === 'Corrections Requested' ? cleanedNote : status === 'Approved' ? '' : d.review_notes,
            }
          : d,
      ),
    );
    if (doc) {
      const detailText =
        status === 'Corrections Requested' && cleanedNote
          ? `Requested correction on ${doc.filename}: ${cleanedNote}`
          : `Marked ${doc.filename} as ${status}.`;
      logActivity('Document', doc.record_id, doc.filename, 'CUSTOM_DOC_REVIEWED', detailText);
      if (status === 'Corrections Requested' && cleanedNote) {
        setAlerts((prev) => [
          {
            id: `al-docfix-${Date.now()}`,
            record_id: doc.record_id,
            user_id: 'usr-sup-a',
            body: `Correction needed on ${doc.doc_category} (${doc.filename}): ${cleanedNote}`,
            seen: false,
            created_at: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
      notify(detailText);
    }
  };

  const handleRaiseClaimTicket = (payload: {
    reference: string;
    title: string;
    supplier_id: string;
    linked_record_id?: string;
    claim_category: string;
    priority: 'Low' | 'Medium' | 'High' | 'Critical';
    currency: CurrencyCode;
    amount: string;
    details: string;
    attachments: MediaAttachment[];
  }) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const id = `rec-clm-${Date.now()}`;
    setRecords((prev) => [
      {
        id,
        kind: 'Claim',
        reference: payload.reference,
        title: payload.title,
        supplier_id: payload.supplier_id,
        status: 'Open',
        currency: payload.currency,
        progress: 15,
        amount: payload.amount,
        sf21_purchase_order: payload.linked_record_id || null,
        claim_category: payload.claim_category,
        priority: payload.priority,
        claim_attachments: payload.attachments,
        details: payload.details,
        created_at: now,
        updated_at: now,
      },
      ...prev,
    ]);
    setAlerts((prev) => [
      {
        id: `al-clm-${Date.now()}`,
        record_id: id,
        user_id: isStaff ? 'usr-sup-a' : 'usr-admin-1',
        body: `New Claim Ticket ${payload.reference} (${payload.priority}): ${payload.title}`,
        seen: false,
        created_at: now,
      },
      ...prev,
    ]);
    logActivity(
      'Claim',
      id,
      payload.reference,
      'CLAIM_TICKET_RAISED',
      `Raised claim ticket ${payload.reference} (${payload.claim_category}) with ${payload.attachments.length} attachment(s).`,
    );
    notify(`Raised claim ticket ${payload.reference}.`);
  };

  const handleSendClaimMessage = (claimId: string, body: string, attachments: MediaAttachment[]) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const rec = records.find((r) => r.id === claimId);
    setMessages((prev) => [
      ...prev,
      {
        id: `msg-${Date.now()}`,
        record_id: claimId,
        author_id: activeProfile.id,
        author_name: activeProfile.name,
        body,
        attachments,
        created_at: now,
      },
    ]);
    setAlerts((prev) => [
      {
        id: `al-clm-msg-${Date.now()}`,
        record_id: claimId,
        user_id: isStaff ? 'usr-sup-a' : 'usr-admin-1',
        body: `Claim ${rec?.reference || ''} reply from ${activeProfile.name}: "${body.slice(0, 50)}"`,
        seen: false,
        created_at: now,
      },
      ...prev,
    ]);
    logActivity(
      'Claim',
      claimId,
      rec?.reference || claimId,
      'CLAIM_MESSAGE_SENT',
      `Posted claim message with ${attachments.length} image/video attachment(s).`,
    );
    notify('Claim reply posted.');
  };

  const handleUpdateClaimStatus = (claimId: string, status: string) => {
    const now = new Date().toISOString();
    const rec = records.find((r) => r.id === claimId);
    setRecords((prev) =>
      prev.map((r) =>
        r.id === claimId
          ? { ...r, status, progress: status === 'Resolved' || status === 'Closed' ? 100 : r.progress, updated_at: now }
          : r,
      ),
    );
    logActivity('Claim', claimId, rec?.reference || claimId, 'CLAIM_STATUS_UPDATED', `Updated claim status to ${status}.`);
    notify(
      status === 'Closed' || status === 'Resolved'
        ? `Claim ${rec?.reference || ''} ${status.toLowerCase()} and moved to Closed Cases.`
        : `Claim status updated to ${status}.`,
    );
  };

  const handleRecordPayment = (payload: {
    payment_record_id?: string;
    create_new_record?: boolean;
    new_reference?: string;
    new_title?: string;
    po_id?: string;
    supplier_id: string;
    total_due_amount?: string;
    payment_ref: string;
    paid_on: string;
    method: string;
    currency: CurrencyCode;
    amount: string;
    notes: string;
    confirmation_images: MediaAttachment[];
  }) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    let targetRecordId = payload.payment_record_id;
    let targetRef = records.find((r) => r.id === targetRecordId)?.reference || payload.new_reference || 'Payment';

    if (payload.create_new_record || !targetRecordId) {
      targetRecordId = `rec-pay-${Date.now()}`;
      targetRef = payload.new_reference || `PAY-2026-${Math.floor(70 + Math.random() * 25)}`;
      const totalAmt = Number(payload.total_due_amount || payload.amount || 0);
      const paidAmt = Number(payload.amount || 0);
      const status = paidAmt >= totalAmt && totalAmt > 0 ? 'Paid' : paidAmt > 0 ? 'Part Paid' : 'Due';
      setRecords((prev) => [
        {
          id: targetRecordId!,
          kind: 'Payment',
          reference: targetRef,
          title: payload.new_title || 'Supplier Payment',
          supplier_id: payload.supplier_id,
          status,
          currency: payload.currency,
          progress: totalAmt > 0 ? Math.min(100, Math.round((paidAmt / totalAmt) * 100)) : 100,
          amount: totalAmt.toFixed(2),
          due: payload.paid_on,
          sf21_purchase_order: payload.po_id || null,
          details: payload.notes,
          created_at: now,
          updated_at: now,
        },
        ...prev,
      ]);
    } else {
      const parent = records.find((r) => r.id === targetRecordId);
      const existingSum = paymentInstallments
        .filter((i) => i.payment_record_id === targetRecordId)
        .reduce((s, i) => s + Number(i.amount || 0), 0);
      const newSum = existingSum + Number(payload.amount || 0);
      const total = Number(parent?.amount || newSum);
      const nextStatus = newSum >= total ? 'Paid' : 'Part Paid';
      const nextProg = total > 0 ? Math.min(100, Math.round((newSum / total) * 100)) : 100;
      setRecords((prev) =>
        prev.map((r) =>
          r.id === targetRecordId ? { ...r, status: nextStatus, progress: nextProg, updated_at: now } : r,
        ),
      );
    }

    const inst: PaymentInstallment = {
      id: `payi-${Date.now()}`,
      payment_record_id: targetRecordId,
      po_id: payload.po_id,
      supplier_id: payload.supplier_id,
      payment_ref: payload.payment_ref,
      paid_on: payload.paid_on,
      method: payload.method,
      currency: payload.currency,
      amount: Number(payload.amount || 0).toFixed(2),
      notes: payload.notes,
      confirmation_images: payload.confirmation_images,
      recorded_by: activeProfile.name,
      recorded_at: now,
      supplier_confirmed: false,
    };
    setPaymentInstallments((prev) => [inst, ...prev]);
    setAlerts((prev) => [
      {
        id: `al-pay-${Date.now()}`,
        record_id: targetRecordId!,
        user_id: 'usr-sup-a',
        body: `Payment ${payload.payment_ref} (${payload.currency} ${payload.amount}) recorded on ${targetRef} with confirmation image`,
        seen: false,
        created_at: now,
      },
      ...prev,
    ]);
    logActivity(
      'Payment',
      targetRecordId,
      targetRef,
      'PAYMENT_RECORDED',
      `Recorded ${payload.currency} ${payload.amount} (${payload.payment_ref}) with ${payload.confirmation_images.length} confirmation attachment(s).`,
    );
    notify(`Recorded payment ${payload.payment_ref}.`);
  };

  const handleConfirmPaymentReceipt = (installmentId: string) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const target = paymentInstallments.find((i) => i.id === installmentId);
    setPaymentInstallments((prev) =>
      prev.map((i) =>
        i.id === installmentId
          ? {
              ...i,
              supplier_confirmed: true,
              supplier_confirmed_by: activeProfile.name,
              supplier_confirmed_at: now,
            }
          : i,
      ),
    );
    if (target) {
      logActivity(
        'Payment',
        target.payment_record_id,
        target.payment_ref,
        'PAYMENT_RECEIPT_CONFIRMED',
        `Supplier confirmed receipt of ${target.currency} ${target.amount} (${target.payment_ref}).`,
      );
      notify(`Confirmed receipt of ${target.payment_ref}.`);
    }
  };

  const handleSendMessage = (recordId: string, body: string) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const rec = records.find((r) => r.id === recordId);
    setMessages((prev) => [
      ...prev,
      {
        id: `msg-${Date.now()}`,
        record_id: recordId,
        author_id: activeProfile.id,
        author_name: activeProfile.name,
        body,
        created_at: now,
      },
    ]);
    setAlerts((prev) => [
      {
        id: `al-msg-${Date.now()}`,
        record_id: recordId,
        user_id: isStaff ? 'usr-sup-a' : 'usr-admin-1',
        body: `New message on ${rec?.reference || 'Record'} from ${activeProfile.name}: "${body.slice(0, 60)}"`,
        seen: false,
        created_at: now,
      },
      ...prev,
    ]);
    logActivity('PO', recordId, rec?.reference || recordId, 'MESSAGE_SENT', `Sent message on ${rec?.reference || recordId}.`);
    notify('Message sent and notification created.');
  };

  // =========================================================================
  // DEDICATED PER-USER LOGIN & EMAIL PASSWORD SETUP SCREEN (WHEN NOT SIGNED IN)
  // =========================================================================
  if (!activeProfile) {
    const seatUsage = getUserSeatUsage(profiles);
    const invitedMatch = profiles.find((p) => (p.email || '').trim().toLowerCase() === signupEmail.trim().toLowerCase() && p.password_set === false);

    return (
      <div className="classic-shell min-h-screen bg-[#F4F1EA] text-[#1C242B] flex items-center justify-center p-6">
        <div className="w-full max-w-5xl grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          <div className="rounded-[4px] border border-[#B8AE9A] border-t-4 border-t-[#1B365D] bg-white p-8 space-y-5">
            <div className="border-b border-[#D5CEBE] pb-4">
              <div className="text-[11px] font-semibold tracking-[0.14em] text-[#8C6D2E] uppercase">Global Waves Limited</div>
              <h1 className="mt-1.5 text-2xl font-bold text-[#1C242B]">SupplyFlow V2.2 Portal</h1>
              <p className="mt-1.5 text-sm text-[#5C584F]">
                Every user creates their account by email with their own personal password (max 5 importer users &amp; 5 exporter / supplier users).
              </p>
            </div>

            <div className="flex rounded-[3px] border border-[#D5CEBE] bg-[#F4F1EA] p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => {
                  setAuthTab('signin');
                  setLoginError('');
                }}
                className={`flex-1 rounded-[2px] py-1.5 transition-colors whitespace-nowrap ${
                  authTab === 'signin' ? 'bg-white text-[#1B365D] font-semibold border border-[#D5CEBE]' : 'text-[#5C584F] hover:text-[#1C242B]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthTab('signup');
                  setLoginError('');
                }}
                className={`flex-1 rounded-[2px] py-1.5 transition-colors whitespace-nowrap ${
                  authTab === 'signup' ? 'bg-white text-[#1B365D] font-semibold border border-[#D5CEBE]' : 'text-[#5C584F] hover:text-[#1C242B]'
                }`}
              >
                Create / Set Password by Email
              </button>
            </div>

            <div className="flex rounded-[3px] border border-[#D5CEBE] bg-[#F9F7F2] p-1 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => {
                  setLoginMode('portal');
                  setLoginError('');
                }}
                className={`flex-1 rounded-[2px] py-1 transition-colors whitespace-nowrap ${
                  loginMode === 'portal' ? 'bg-white text-[#1C242B] font-semibold border border-[#D5CEBE]' : 'text-[#5C584F]'
                }`}
              >
                Sandbox Portal
              </button>
              <button
                type="button"
                onClick={() => {
                  setLoginMode('supabase');
                  setLoginError('');
                }}
                className={`flex-1 rounded-[2px] py-1 transition-colors whitespace-nowrap ${
                  loginMode === 'supabase' ? 'bg-white text-[#1C242B] font-semibold border border-[#D5CEBE]' : 'text-[#5C584F]'
                }`}
              >
                Live Supabase Auth
              </button>
            </div>

            {authTab === 'signin' ? (
              <form onSubmit={handleLoginSubmit} className="space-y-3.5">
                <label className="block text-xs font-semibold text-[#36332C]">
                  Email Address
                  <input
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="name@company.com"
                    className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-3 py-2 text-sm text-[#1C242B]"
                  />
                </label>
                <label className="block text-xs font-semibold text-[#36332C]">
                  Password
                  <input
                    type="password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-3 py-2 text-sm text-[#1C242B]"
                  />
                </label>
                {loginError && <p className="text-xs font-medium text-[#991B1B]">{loginError}</p>}
                <button
                  type="submit"
                  disabled={loginBusy}
                  className="w-full rounded-[3px] bg-[#1B365D] py-2.5 text-sm font-semibold text-white hover:bg-[#132744] disabled:opacity-50 transition-colors"
                >
                  {loginBusy ? 'Signing in...' : 'Sign In'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleSignupSubmit} className="space-y-3">
                <div className="grid grid-cols-2 gap-2 text-[11px] font-mono-tabular">
                  <div className="rounded-[3px] border border-[#D5CEBE] bg-[#F9F7F2] px-2.5 py-1.5 text-[#36332C]">
                    Importer Seats: <strong>{seatUsage.importerCount}/{seatUsage.importerMax}</strong>
                  </div>
                  <div className="rounded-[3px] border border-[#D5CEBE] bg-[#F9F7F2] px-2.5 py-1.5 text-[#36332C]">
                    Exporter/Supplier: <strong>{seatUsage.supplierCount}/{seatUsage.supplierMax}</strong>
                  </div>
                </div>

                <label className="block text-xs font-semibold text-[#36332C]">
                  Email Address *
                  <input
                    type="email"
                    required
                    value={signupEmail}
                    onChange={(e) => setSignupEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-3 py-2 text-sm"
                  />
                </label>

                {invitedMatch ? (
                  <div className="rounded-[3px] border border-[#B7D4C0] bg-[#F2F8F4] px-3 py-2 text-xs text-[#166534]">
                    Invited account detected: <strong>{invitedMatch.name}</strong> ({ROLE_NAMES[invitedMatch.team_role]}). Enter your own password below to activate.
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label className="block text-xs font-semibold text-[#36332C]">
                        Account Side *
                        <select
                          value={signupSide}
                          onChange={(e) => {
                            const next = e.target.value as 'importer' | 'supplier';
                            setSignupSide(next);
                            if (next === 'importer') {
                              setSignupCountry('New Zealand');
                            } else {
                              const supC = suppliers.find((s) => s.id === signupSupplierId)?.country || 'China (Yiwu)';
                              setSignupCountry(supC);
                            }
                          }}
                          className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-2.5 py-2 text-xs"
                        >
                          <option value="importer">
                            Importer Side ({seatUsage.importerCount}/{seatUsage.importerMax})
                          </option>
                          <option value="supplier">
                            Exporter / Supplier ({seatUsage.supplierCount}/{seatUsage.supplierMax})
                          </option>
                        </select>
                      </label>
                      <label className="block text-xs font-semibold text-[#36332C]">
                        Full Name *
                        <input
                          required
                          value={signupName}
                          onChange={(e) => setSignupName(e.target.value)}
                          placeholder="Your name"
                          className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-2.5 py-2 text-xs"
                        />
                      </label>
                    </div>
                    {signupSide === 'supplier' && (
                      <label className="block text-xs font-semibold text-[#36332C]">
                        Exporter / Supplier Company *
                        <select
                          value={signupSupplierId}
                          onChange={(e) => {
                            setSignupSupplierId(e.target.value);
                            const supC = suppliers.find((s) => s.id === e.target.value)?.country;
                            if (supC) setSignupCountry(supC);
                          }}
                          className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-2.5 py-2 text-xs"
                        >
                          {suppliers.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} ({s.country})
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="block text-xs font-semibold text-[#36332C]">
                      Your Country Location &amp; Timezone *
                      <select
                        value={signupCountry}
                        onChange={(e) => setSignupCountry(e.target.value)}
                        className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-2.5 py-2 text-xs"
                      >
                        {COUNTRY_LOCATIONS.map((loc) => (
                          <option key={loc.country} value={loc.country}>
                            {loc.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="block text-xs font-semibold text-[#36332C]">
                    Create Your Password *
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={signupPassword}
                      onChange={(e) => setSignupPassword(e.target.value)}
                      placeholder="Min 8 chars"
                      className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-2.5 py-2 text-xs"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-[#36332C]">
                    Confirm Password *
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={signupConfirm}
                      onChange={(e) => setSignupConfirm(e.target.value)}
                      placeholder="Re-enter password"
                      className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-2.5 py-2 text-xs"
                    />
                  </label>
                </div>

                {loginError && <p className="text-xs font-medium text-[#991B1B]">{loginError}</p>}
                <button
                  type="submit"
                  disabled={loginBusy}
                  className="w-full rounded-[3px] bg-[#1B365D] py-2.5 text-sm font-semibold text-white hover:bg-[#132744] disabled:opacity-50 transition-colors"
                >
                  {loginBusy
                    ? 'Creating Account...'
                    : invitedMatch
                    ? 'Set Password & Activate Account'
                    : 'Create Account with My Password'}
                </button>
              </form>
            )}
          </div>

          <div className="rounded-[4px] border border-[#B8AE9A] border-t-4 border-t-[#1B2A41] bg-white p-8 space-y-4">
            <div className="border-b border-[#D5CEBE] pb-4">
              <h2 className="text-lg font-bold text-[#1C242B]">Registered Accounts</h2>
              <p className="text-xs text-[#5C584F] mt-1">
                Importer ({seatUsage.importerCount}/5) · Exporter / Supplier ({seatUsage.supplierCount}/5) · Login emails require Importer Administration approval
              </p>
            </div>
            <div className="space-y-2 max-h-[430px] overflow-y-auto pr-1">
              {profiles.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => signInAsUser(u.id)}
                  className="w-full flex items-center justify-between rounded-[3px] border border-[#D5CEBE] bg-[#FAF8F4] px-4 py-2.5 text-left hover:border-[#1B365D] hover:bg-[#F2EFE7] transition-colors"
                >
                  <div>
                    <div className="text-sm font-semibold text-[#1C242B]">{u.name}</div>
                    <div className="text-xs text-[#5C584F] font-mono-tabular">
                      {u.email} · {ROLE_NAMES[u.team_role]}
                    </div>
                  </div>
                  <span
                    className={`text-xs font-semibold whitespace-nowrap ${
                      u.approval_status === 'pending_approval'
                        ? 'text-[#92400E]'
                        : u.approval_status === 'rejected'
                        ? 'text-[#991B1B]'
                        : 'text-[#1B365D]'
                    }`}
                  >
                    {u.approval_status === 'pending_approval'
                      ? 'Pending Admin Approval'
                      : u.approval_status === 'rejected'
                      ? 'Declined'
                      : u.password_set === false
                      ? 'Set Password →'
                      : u.role === 'supplier'
                      ? 'Supplier UI →'
                      : 'Staff UI →'}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const activePO = visibleRecords.find((r) => r.id === activePOId) || null;
  const activeShipment = visibleRecords.find((r) => r.id === activeShipmentId) || null;

  // Tailored per-user Navigation Interface
  const navItems: Array<{ id: NavPage; label: string; icon: React.ReactNode; show: boolean }> = [
    { id: 'Dashboard', label: 'Dashboard', icon: <LayoutDashboard className="h-4 w-4" />, show: true },
    {
      id: 'Products',
      label: isStaff ? 'Products' : 'My Products',
      icon: <Boxes className="h-4 w-4" />,
      show: true,
    },
    {
      id: 'RFQs',
      label: isStaff ? 'RFQs' : 'RFQs to Quote',
      icon: <ClipboardList className="h-4 w-4" />,
      show: isStaff || has('quote'),
    },
    {
      id: 'Purchase Orders',
      label: 'Purchase Orders',
      icon: <FileSpreadsheet className="h-4 w-4" />,
      show: isStaff ? has('orders') || has('production') || has('confirm') || has('shipping') : true,
    },
    {
      id: 'Shipments',
      label: 'Shipments',
      icon: <Ship className="h-4 w-4" />,
      show: isStaff ? has('shipping') || activeProfile.team_role === 'admin' : true,
    },
    {
      id: 'Custom Docs',
      label: 'Custom Docs',
      icon: <FolderUp className="h-4 w-4" />,
      show: isStaff ? has('customs') || has('shipping') || activeProfile.team_role === 'admin' : has('customs') || true,
    },
    {
      id: 'Suppliers',
      label: 'Suppliers',
      icon: <Truck className="h-4 w-4" />,
      show: isStaff && has('suppliers'),
    },
    {
      id: 'Payments',
      label: 'Payments',
      icon: <FileCheck2 className="h-4 w-4" />,
      show: isStaff ? has('payment_view') || has('payment_write') : has('payment_confirm') || true,
    },
    {
      id: 'Claims',
      label: 'Claims',
      icon: <Layers className="h-4 w-4" />,
      show: has('claims') || activeProfile.team_role === 'admin' || true,
    },
    { id: 'Activity History', label: 'Activity History', icon: <Activity className="h-4 w-4" />, show: true },
    { id: 'Team', label: 'Team & Roles', icon: <Users className="h-4 w-4" />, show: has('team') },
    {
      id: 'Deliverables & Zip',
      label: 'Deliverables & Zip',
      icon: <Archive className="h-4 w-4" />,
      show: activeProfile.role === 'importer',
    },
  ];

  // Role-specific Dashboard Metrics
  const metrics = isStaff
    ? [
        {
          label: 'Open Purchase Orders',
          count: visibleRecords.filter((r) => r.kind === 'PO' && !['Completed', 'Cancelled', 'Received'].includes(r.status)).length,
          target: 'Purchase Orders' as NavPage,
        },
        {
          label: 'Active RFQs',
          count: visibleRecords.filter((r) => r.kind === 'RFQ' && r.status !== 'Closed').length,
          target: 'RFQs' as NavPage,
        },
        {
          label: 'Shipments Booked / Transit',
          count: visibleRecords.filter((r) => r.kind === 'Shipment' && ['Booked', 'In Transit'].includes(r.status)).length,
          target: 'Shipments' as NavPage,
        },
        {
          label: 'Catalogue SKUs',
          count: visibleProducts.length,
          target: 'Products' as NavPage,
        },
      ]
    : [
        {
          label: 'My Assigned Purchase Orders',
          count: visibleRecords.filter((r) => r.kind === 'PO').length,
          target: 'Purchase Orders' as NavPage,
        },
        {
          label: 'RFQs Awaiting My Quote',
          count: visibleRecords.filter((r) => r.kind === 'RFQ' && r.status !== 'Closed').length,
          target: 'RFQs' as NavPage,
        },
        {
          label: 'My Shipments & Containers',
          count: visibleRecords.filter((r) => r.kind === 'Shipment').length,
          target: 'Shipments' as NavPage,
        },
        {
          label: 'Unread Notifications',
          count: visibleAlerts.filter((a) => !a.seen).length,
          target: 'Alerts' as NavPage,
        },
      ];

  const filteredTableRecords = (kind: SFRecord['kind']) => {
    const q = searchQuery.toLowerCase().trim();
    return visibleRecords
      .filter((r) => r.kind === kind)
      .filter((r) => {
        if (kind !== 'Shipment' || shipmentModeFilter === 'All') return true;
        return (r.freight_mode || 'Container') === shipmentModeFilter;
      })
      .filter(
        (r) =>
          !q ||
          [
            r.reference,
            r.title,
            r.status,
            r.freight_mode,
            r.vessel,
            r.vessel_imo,
            r.vessel_mmsi,
            r.carrier_name,
            r.tracking_number,
            r.flight_number,
            r.pol,
            r.pod,
            r.eta,
            supplierName(r.supplier_id),
            ...(r.containers || []).map((c) => `${c.container_no} ${c.size}`),
          ].some((v) => String(v || '').toLowerCase().includes(q)),
      );
  };

  const unreadAlerts = visibleAlerts.filter((a) => !a.seen);

  return (
    <div className="classic-shell min-h-screen flex flex-col md:flex-row bg-[#F4F1EA] text-[#1C242B]">
      {/* Persistent Classic Maritime Oxford Navy Sidebar */}
      <aside className="w-full md:w-64 shrink-0 bg-[#1B2A41] text-[#F4F1EA] border-r border-[#132033] flex flex-col justify-between p-5">
        <div>
          <div className="px-2 pb-4 border-b border-[#C5A059]/35">
            <div className="font-classic-serif text-xl font-bold tracking-tight text-white">SupplyFlow V2.2</div>
            <div className="mt-1 text-[11px] font-medium tracking-[0.06em] text-[#C9BFAE] uppercase">
              {isStaff ? 'Global Waves Limited' : supplierName(activeProfile.supplier_id || '')}
            </div>
          </div>
          <nav className="mt-4 flex md:flex-col gap-0.5 overflow-x-auto">
            {navItems
              .filter((n) => n.show)
              .map((item) => (
                <button
                  key={item.id}
                  onClick={() => {
                    setPage(item.id);
                    setSearchQuery('');
                  }}
                  className={`flex items-center gap-2.5 rounded-[3px] px-3 py-2 text-[13px] transition-colors whitespace-nowrap shrink-0 ${
                    page === item.id
                      ? 'bg-[#273C5A] text-white font-semibold border-b border-[#C5A059]/70'
                      : 'text-[#D6DDE6] font-medium hover:bg-white/8 hover:text-white'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
          </nav>
        </div>

        <div className="hidden md:block pt-4 border-t border-[#C5A059]/30 px-2 text-xs text-[#C9BFAE]">
          <div className="font-semibold text-white">{activeProfile.name}</div>
          <div className="mt-0.5 text-[#C9BFAE]">{ROLE_NAMES[activeProfile.team_role]}</div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-[#D5CEBE] bg-white px-7 py-3.5">
          <div className="flex items-center gap-2.5 text-sm">
            <span className="font-classic-serif font-bold text-[#1C242B]">{activeProfile.name}</span>
            <span aria-hidden="true" className="text-[#B8AE9A]">
              ·
            </span>
            <span className="text-[#5C584F]">
              {ROLE_NAMES[activeProfile.team_role]}
              {activeProfile.supplier_id ? ` · ${supplierName(activeProfile.supplier_id)}` : ' · Global Waves Limited'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              className="inline-flex items-center gap-1.5 text-xs text-[#5C584F] pr-2 border-r border-[#D5CEBE] whitespace-nowrap"
              title={`Active display timing: ${liveTiming.timingName}`}
            >
              <Clock className="h-3.5 w-3.5 shrink-0 text-[#1B365D]" />
              <span className="font-semibold text-[#1B365D]">{isStaff ? 'NZ Timing:' : 'China Yiwu Timing:'}</span>
              <span className="font-mono-tabular text-[#1C242B]">{liveTiming.formattedNow}</span>
            </div>
            <button
              onClick={() => setPage('Alerts')}
              className="inline-flex items-center gap-1.5 rounded-[3px] border border-[#B8AE9A] bg-[#FAF8F4] px-3 py-1.5 text-xs font-medium text-[#1C242B] hover:bg-[#EEE9DE] whitespace-nowrap"
            >
              <Bell className="h-3.5 w-3.5 text-[#1B365D]" /> Alerts ({unreadAlerts.length})
            </button>
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-[3px] border border-[#B8AE9A] bg-[#FAF8F4] px-3 py-1.5 text-xs font-medium text-[#1C242B] hover:bg-[#EEE9DE] whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5 text-[#5C584F]" /> Sign out
            </button>
          </div>
        </header>

        <main className="flex-1 p-7 max-w-[1560px] w-full mx-auto space-y-6">
          {page === 'Dashboard' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#D5CEBE] pb-4">
                <div>
                  <h1 className="text-[26px] font-bold text-[#1C242B]">
                    {isStaff ? 'Operations Overview' : `${supplierName(activeProfile.supplier_id || '')} Portal`}
                  </h1>
                  <p className="mt-0.5 text-sm text-[#5C584F]">
                    {isStaff
                      ? 'Purchasing, master catalogue SKUs, multi-RFQ consolidation, and partial container shipments.'
                      : 'Review assigned RFQs, confirm Purchase Order lines, monitor container ETAs, and message Global Waves Limited.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isStaff && has('orders') && (
                    <button
                      onClick={() => setActiveRFQ('new')}
                      className="inline-flex items-center gap-1.5 rounded-[3px] border border-[#B8AE9A] bg-[#FAF8F4] px-3.5 py-2 text-xs font-semibold text-[#1C242B] hover:bg-[#EEE9DE] whitespace-nowrap"
                    >
                      + New RFQ
                    </button>
                  )}
                  {isStaff && has('approve') && (
                    <button
                      onClick={() => setShowConsolidator(true)}
                      className="inline-flex items-center gap-1.5 rounded-[3px] bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132744] whitespace-nowrap"
                    >
                      Consolidate Approved RFQs
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {metrics.map((m) => (
                  <button
                    key={m.label}
                    onClick={() => setPage(m.target)}
                    className="rounded-[4px] border border-[#D5CEBE] border-t-[3px] border-t-[#1B365D] bg-white p-5 text-left hover:border-[#B8AE9A] hover:bg-[#FAF8F4] transition-colors"
                  >
                    <div className="text-xs font-semibold text-[#5C584F]">{m.label}</div>
                    <div className="mt-2 text-3xl font-bold font-mono-tabular text-[#1C242B]">{m.count}</div>
                    <div className="mt-1.5 text-xs font-semibold text-[#1B365D]">Open register →</div>
                  </button>
                ))}
              </div>

              {/* Needs Attention Notifications & Messages Panel on Dashboard */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="rounded-[4px] border border-[#D5CEBE] bg-white p-5 space-y-3">
                  <div className="flex items-center justify-between border-b border-[#E6E0D4] pb-2.5">
                    <div className="flex items-center gap-2">
                      <Bell className="h-4 w-4 text-[#1B365D]" />
                      <h2 className="text-base font-bold text-[#1C242B]">
                        Needs Attention ({unreadAlerts.length})
                      </h2>
                    </div>
                    {unreadAlerts.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setAlerts((prev) =>
                            prev.map((a) => (visibleRecordIds.has(a.record_id) ? { ...a, seen: true } : a)),
                          )
                        }
                        className="text-xs font-semibold text-[#1B365D] hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="space-y-2 max-h-60 overflow-y-auto">
                    {unreadAlerts.map((a) => (
                      <div
                        key={a.id}
                        className="flex items-center justify-between gap-3 rounded-[3px] border border-[#E6E0D4] bg-[#FAF8F4] px-3 py-2.5 text-xs"
                      >
                        <div>
                          <div className="font-medium text-[#1C242B]">{a.body}</div>
                          <div className="mt-0.5 font-mono-tabular text-[11px] text-[#5C584F]">
                            {formatViewerTime(a.created_at)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => openRecordFromNotification(a.record_id)}
                          className="rounded-[3px] border border-[#B8AE9A] bg-white px-2.5 py-1 text-xs font-medium text-[#1C242B] hover:bg-[#EEE9DE] whitespace-nowrap"
                        >
                          Open
                        </button>
                      </div>
                    ))}
                    {unreadAlerts.length === 0 && (
                      <p className="text-xs text-[#5C584F] py-3">All notifications reviewed. Nothing requires immediate action.</p>
                    )}
                  </div>
                </div>

                <div className="rounded-[4px] border border-[#D5CEBE] bg-white p-5 space-y-3">
                  <div className="flex items-center justify-between border-b border-[#E6E0D4] pb-2.5">
                    <div className="flex items-center gap-2">
                      <MessageSquare className="h-4 w-4 text-[#1B365D]" />
                      <h2 className="text-base font-bold text-[#1C242B]">
                        Recent Messages ({visibleMessages.length})
                      </h2>
                    </div>
                  </div>
                  <div className="space-y-2 max-h-44 overflow-y-auto">
                    {visibleMessages
                      .slice()
                      .reverse()
                      .slice(0, 6)
                      .map((m) => {
                        const rec = recordById(m.record_id);
                        return (
                          <div
                            key={m.id}
                            className="flex items-start justify-between gap-3 rounded-[3px] border border-[#E6E0D4] bg-[#FAF8F4] px-3 py-2 text-xs"
                          >
                            <div>
                              <div className="font-semibold text-[#1C242B]">
                                {m.author_name}{' '}
                                <span className="font-mono-tabular font-normal text-[#1B365D]">
                                  · {rec?.reference || m.record_id}
                                </span>
                              </div>
                              <p className="mt-0.5 text-[#36332C]">{m.body}</p>
                              <div className="mt-0.5 font-mono-tabular text-[11px] text-[#5C584F]">
                                {formatViewerTime(m.created_at)}
                              </div>
                            </div>
                            {rec && (
                              <button
                                type="button"
                                onClick={() => openRecordFromNotification(rec.id)}
                                className="rounded-[3px] border border-[#B8AE9A] bg-white px-2.5 py-1 text-xs font-medium text-[#1C242B] hover:bg-[#EEE9DE] whitespace-nowrap shrink-0"
                              >
                                Open
                              </button>
                            )}
                          </div>
                        );
                      })}
                    {visibleMessages.length === 0 && (
                      <p className="text-xs text-[#5C584F] py-2">No messages on your records yet.</p>
                    )}
                  </div>

                  {has('chat') && visibleRecords.length > 0 && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!dashMsgBody.trim()) return;
                        const targetId = visibleRecordIds.has(dashMsgRecordId)
                          ? dashMsgRecordId
                          : visibleRecords[0].id;
                        handleSendMessage(targetId, dashMsgBody.trim());
                        setDashMsgBody('');
                      }}
                      className="flex flex-wrap gap-2 pt-2 border-t border-[#E6E0D4]"
                    >
                      <select
                        value={visibleRecordIds.has(dashMsgRecordId) ? dashMsgRecordId : visibleRecords[0]?.id || ''}
                        onChange={(e) => setDashMsgRecordId(e.target.value)}
                        className="rounded-[3px] border border-[#B8AE9A] bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                      >
                        {visibleRecords.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.reference} ({r.kind})
                          </option>
                        ))}
                      </select>
                      <input
                        value={dashMsgBody}
                        onChange={(e) => setDashMsgBody(e.target.value)}
                        placeholder="Send quick message..."
                        className="flex-1 min-w-[160px] rounded-[3px] border border-[#B8AE9A] bg-white px-3 py-1.5 text-xs"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1 rounded-[3px] bg-[#1B365D] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#132744]"
                      >
                        <Send className="h-3 w-3" /> Send
                      </button>
                    </form>
                  )}
                </div>
              </div>

              {/* Recent Purchase Orders */}
              <div className="rounded-[4px] border border-[#D5CEBE] bg-white overflow-hidden">
                <div className="flex items-center justify-between border-b border-[#D5CEBE] bg-[#FAF8F4] px-5 py-3.5">
                  <h2 className="text-base font-bold text-[#1C242B]">Purchase Orders</h2>
                  <button
                    onClick={() => setPage('Purchase Orders')}
                    className="text-xs font-semibold text-[#1B365D] hover:underline"
                  >
                    View full ledger
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[13px]">
                    <thead className="bg-[#ECE7DC] text-[11.5px] font-bold text-[#3D3932] border-b-2 border-[#B8AE9A]">
                      <tr>
                        <th className="px-4 py-2.5">Reference</th>
                        <th className="px-4 py-2.5">Title</th>
                        <th className="px-4 py-2.5">Supplier</th>
                        <th className="px-4 py-2.5 text-right">Lines</th>
                        <th className="px-4 py-2.5 text-right">Amount</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6E0D4]">
                      {visibleRecords
                        .filter((r) => r.kind === 'PO')
                        .map((po) => (
                          <tr key={po.id} className="hover:bg-[#FAF8F3]">
                            <td className="px-4 py-2.5 font-mono-tabular font-semibold text-[#1C242B]">{po.reference}</td>
                            <td className="px-4 py-2.5">{po.title}</td>
                            <td className="px-4 py-2.5 text-[#5C584F]">{supplierName(po.supplier_id)}</td>
                            <td className="px-4 py-2.5 text-right font-mono-tabular">{po.po_lines?.length || 0}</td>
                            <td className="px-4 py-2.5 text-right font-mono-tabular font-medium">
                              {po.currency} {Number(po.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </td>
                            <td className="px-4 py-2.5 text-[#36332C]">{po.status}</td>
                            <td className="px-4 py-2.5 text-right">
                              <button
                                onClick={() => setActivePOId(po.id)}
                                className="rounded-[3px] border border-[#B8AE9A] bg-[#FAF8F4] px-3 py-1 text-xs font-medium text-[#1C242B] hover:bg-[#EEE9DE]"
                              >
                                Open
                              </button>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {page === 'Products' && (
            <CatalogueView
              products={visibleProducts}
              suppliers={visibleSuppliers}
              isStaff={isStaff}
              canEdit={has('orders') || has('suppliers')}
              onBulkImport={handleBulkImportProducts}
              onAddProduct={handleAddSingleProduct}
            />
          )}

          {page === 'RFQs' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#D5CEBE] pb-4">
                <div>
                  <h1 className="text-[26px] font-bold text-[#1C242B]">Requests for Quotation (RFQs)</h1>
                  <p className="mt-0.5 text-sm text-[#5C584F]">
                    SKU auto-search, historical price detection, and individual or bulk line approvals.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {isStaff && has('approve') && (
                    <button
                      onClick={() => setShowConsolidator(true)}
                      className="rounded-[3px] border border-[#B8AE9A] bg-[#FAF8F4] px-3.5 py-2 text-xs font-semibold text-[#1C242B] hover:bg-[#EEE9DE] whitespace-nowrap"
                    >
                      Consolidate Approved RFQs
                    </button>
                  )}
                  {isStaff && has('orders') && (
                    <button
                      onClick={() => setActiveRFQ('new')}
                      className="inline-flex items-center gap-1.5 rounded-[3px] bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132744] whitespace-nowrap"
                    >
                      + New RFQ
                    </button>
                  )}
                </div>
              </div>

              <div className="relative max-w-md">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#5C584F]" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search RFQs..."
                  className="w-full rounded-[3px] border border-[#B8AE9A] bg-white pl-9 pr-3 py-2 text-sm"
                />
              </div>

              <div className="overflow-x-auto rounded-[4px] border border-[#D5CEBE] bg-white">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="bg-[#ECE7DC] text-[11.5px] font-bold text-[#3D3932] border-b-2 border-[#B8AE9A]">
                    <tr>
                      <th className="px-4 py-2.5">Reference</th>
                      <th className="px-4 py-2.5">Title</th>
                      <th className="px-4 py-2.5">Supplier</th>
                      <th className="px-4 py-2.5 text-right">Approved / Total Lines</th>
                      <th className="px-4 py-2.5 text-right">Quoted Total</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6E0D4]">
                    {filteredTableRecords('RFQ').map((rfq) => {
                      const lines = rfq.rfq_lines || [];
                      const appCount = lines.filter((l) => l.approval_status === 'Approved').length;
                      return (
                        <tr key={rfq.id} className="hover:bg-[#FAF8F3]">
                          <td className="px-4 py-2.5 font-mono-tabular font-semibold text-[#1C242B]">{rfq.reference}</td>
                          <td className="px-4 py-2.5">{rfq.title}</td>
                          <td className="px-4 py-2.5 text-[#5C584F]">{supplierName(rfq.supplier_id)}</td>
                          <td className="px-4 py-2.5 text-right font-mono-tabular">
                            {appCount} / {lines.length}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono-tabular">
                            {rfq.currency} {Number(rfq.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </td>
                          <td className="px-4 py-2.5">{rfq.status}</td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              onClick={() => setActiveRFQ(rfq)}
                              className="rounded-[3px] border border-[#B8AE9A] bg-[#FAF8F4] px-3 py-1 text-xs font-medium text-[#1C242B] hover:bg-[#EEE9DE]"
                            >
                              {isStaff ? 'Open' : 'Quote / View'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {page === 'Purchase Orders' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#D5CEBE] pb-4">
                <div>
                  <h1 className="text-[26px] font-bold text-[#1C242B]">Purchase Orders</h1>
                  <p className="mt-0.5 text-sm text-[#5C584F]">
                    Supports 100+ product lines, dual confirmations, Container / Air Freight consolidation with automatic cargo totals, PDFs &amp; CSV exports.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(has('shipping') || has('orders')) && (
                    <button
                      onClick={() => setFreightConsolidatorConfig({ initialPO: null, initialLineIds: [] })}
                      className="inline-flex items-center gap-1.5 rounded-[3px] border border-[#B8AE9A] bg-[#FAF8F4] px-3.5 py-2 text-xs font-semibold text-[#1C242B] hover:bg-[#EEE9DE] whitespace-nowrap"
                    >
                      <Ship className="h-3.5 w-3.5 text-[#1B365D]" /> Consolidate to Container / Air Freight
                    </button>
                  )}
                  {isStaff && has('approve') && (
                    <button
                      onClick={() => setShowConsolidator(true)}
                      className="rounded-[3px] bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132744] whitespace-nowrap"
                    >
                      Consolidate Approved RFQs into PO
                    </button>
                  )}
                </div>
              </div>

              <div className="relative max-w-md">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#5C584F]" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Purchase Orders..."
                  className="w-full rounded-[3px] border border-[#B8AE9A] bg-white pl-9 pr-3 py-2 text-sm"
                />
              </div>

              <div className="overflow-x-auto rounded-[4px] border border-[#D5CEBE] bg-white">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="bg-[#ECE7DC] text-[11.5px] font-bold text-[#3D3932] border-b-2 border-[#B8AE9A]">
                    <tr>
                      <th className="px-4 py-2.5">Reference</th>
                      <th className="px-4 py-2.5">Title</th>
                      <th className="px-4 py-2.5">Supplier</th>
                      <th className="px-4 py-2.5 text-right">Lines</th>
                      <th className="px-4 py-2.5 text-right">Amount</th>
                      <th className="px-4 py-2.5">ETA</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6E0D4]">
                    {filteredTableRecords('PO').map((po) => (
                      <tr key={po.id} className="hover:bg-[#FAF8F3]">
                        <td className="px-4 py-2.5 font-mono-tabular font-semibold text-[#1C242B]">{po.reference}</td>
                        <td className="px-4 py-2.5">{po.title}</td>
                        <td className="px-4 py-2.5 text-[#5C584F]">{supplierName(po.supplier_id)}</td>
                        <td className="px-4 py-2.5 text-right font-mono-tabular">{po.po_lines?.length || 0}</td>
                        <td className="px-4 py-2.5 text-right font-mono-tabular font-medium">
                          {po.currency} {Number(po.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-4 py-2.5 font-mono-tabular text-[#5C584F]">{po.eta || po.due || '—'}</td>
                        <td className="px-4 py-2.5">{po.status}</td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {(has('shipping') || has('orders')) && (po.po_lines?.length || 0) > 0 && (
                              <button
                                onClick={() => setFreightConsolidatorConfig({ initialPO: po, initialLineIds: [] })}
                                className="rounded-[3px] border border-[#1B365D]/40 bg-[#F4F6FA] px-2.5 py-1 text-xs font-semibold text-[#1B365D] hover:bg-[#E7EDF6] whitespace-nowrap"
                              >
                                Move to Container / Air
                              </button>
                            )}
                            <button
                              onClick={() => setActivePOId(po.id)}
                              className="rounded-[3px] border border-[#B8AE9A] bg-[#FAF8F4] px-3 py-1 text-xs font-medium text-[#1C242B] hover:bg-[#EEE9DE] whitespace-nowrap"
                            >
                              Open PO Grid
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {page === 'Shipments' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#D5CEBE] pb-4">
                <div>
                  <h1 className="text-[26px] font-bold text-[#1C242B]">Shipments — Sea Containers &amp; Air Freight</h1>
                  <p className="mt-0.5 text-sm text-[#5C584F]">
                    Automatic cargo weight, unit, carton &amp; CBM totals, Air Freight carrier &amp; AWB tracking, and live MarineTraffic AIS vessel/container tracking.
                  </p>
                </div>
                {(has('shipping') || has('orders')) && (
                  <button
                    onClick={() => setFreightConsolidatorConfig({ initialPO: null, initialLineIds: [] })}
                    className="inline-flex items-center gap-1.5 rounded-[3px] bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132744] whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" /> Consolidate PO Items to Container / Air
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[260px] max-w-md">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#5C584F]" />
                  <input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search shipment ref, container no, vessel, carrier or AWB..."
                    className="w-full rounded-[3px] border border-[#B8AE9A] bg-white pl-9 pr-3 py-2 text-sm"
                  />
                </div>
                <div className="flex rounded-[3px] border border-[#B8AE9A] bg-white p-1 text-xs font-medium">
                  {(['All', 'Container', 'Air Freight'] as const).map((modeOption) => (
                    <button
                      key={modeOption}
                      type="button"
                      onClick={() => setShipmentModeFilter(modeOption)}
                      className={`inline-flex items-center gap-1.5 rounded-[2px] px-3 py-1.5 transition-colors whitespace-nowrap ${
                        shipmentModeFilter === modeOption
                          ? 'bg-[#1B365D] text-white'
                          : 'text-[#5C584F] hover:bg-[#F4F1EA]'
                      }`}
                    >
                      {modeOption === 'Container' && <Ship className="h-3.5 w-3.5" />}
                      {modeOption === 'Air Freight' && <Plane className="h-3.5 w-3.5" />}
                      <span>{modeOption === 'All' ? 'All Shipments' : modeOption === 'Container' ? 'Sea Containers' : 'Air Freight'}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto rounded-[4px] border border-[#D5CEBE] bg-white">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="bg-[#ECE7DC] text-[11.5px] font-bold text-[#3D3932] border-b-2 border-[#B8AE9A]">
                    <tr>
                      <th className="px-4 py-2.5">Shipment Ref &amp; Mode</th>
                      <th className="px-4 py-2.5">Title &amp; Supplier</th>
                      <th className="px-4 py-2.5">Container / Air Tracking &amp; Carrier</th>
                      <th className="px-4 py-2.5">Vessel / Route</th>
                      <th className="px-4 py-2.5">Auto Cargo Totals</th>
                      <th className="px-4 py-2.5">ETA</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Actions &amp; Live Tracking</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6E0D4]">
                    {filteredTableRecords('Shipment').map((shp) => {
                      const isAir = shp.freight_mode === 'Air Freight';
                      const cnts = shp.containers || [];
                      const shpAllocs = allocations.filter((a) => a.shipment_id === shp.id);
                      const unitsSum = shpAllocs.reduce((s, a) => s + Number(a.allocated_qty || 0), 0);
                      const cartonsSum = shpAllocs.reduce((s, a) => s + (a.cartons || 0), 0);
                      const cbmSum = shpAllocs.reduce((s, a) => s + Number(a.cbm || 0), 0);
                      const gwSum = shpAllocs.reduce((s, a) => s + Number(a.gross_kg || 0), 0);
                      const airTrackUrl = getAirFreightTrackingUrl({
                        carrierName: shp.carrier_name,
                        trackingNumber: shp.tracking_number,
                        flightNumber: shp.flight_number,
                      });
                      const vesselTrackUrl = getMarineTrafficVesselUrl({
                        vessel: shp.vessel,
                        mmsi: shp.vessel_mmsi,
                        imo: shp.vessel_imo,
                      });

                      return (
                        <tr key={shp.id} className="hover:bg-[#FAF8F3]">
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <div className="font-mono-tabular font-semibold text-[#1C242B]">{shp.reference}</div>
                            <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-[#5C584F]">
                              {isAir ? <Plane className="h-3 w-3 text-[#1B365D]" /> : <Ship className="h-3 w-3 text-[#1B365D]" />}
                              <span>{isAir ? 'Air Freight' : 'Sea Container'}</span>
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-[#1C242B]">{shp.title}</div>
                            <div className="text-xs text-[#5C584F]">{supplierName(shp.supplier_id)}</div>
                          </td>
                          <td className="px-4 py-2.5 font-mono-tabular text-xs">
                            {isAir ? (
                              <div className="space-y-0.5">
                                <div className="font-semibold text-[#1C242B]">{shp.carrier_name || 'Carrier TBD'}</div>
                                <div className="text-[#36332C]">
                                  AWB: <span className="font-semibold">{shp.tracking_number || 'Pending'}</span>
                                </div>
                                {shp.flight_number && (
                                  <div className="text-[#5C584F]">Flight: {shp.flight_number}</div>
                                )}
                              </div>
                            ) : cnts.length > 0 ? (
                              <div className="space-y-1">
                                {cnts.map((c) => {
                                  const cntTrack = getMarineTrafficContainerUrl(c.container_no);
                                  return (
                                    <div key={c.id} className="flex items-center gap-1.5 whitespace-nowrap">
                                      <span className="font-semibold text-[#1C242B]">{c.container_no}</span>
                                      <span className="text-[#5C584F]">· {c.size}</span>
                                      {cntTrack && (
                                        <a
                                          href={cntTrack}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-0.5 text-[11px] font-sans font-semibold text-[#1B365D] hover:underline"
                                          title={`Track ${c.container_no} on MarineTraffic`}
                                        >
                                          Track <ExternalLink className="h-2.5 w-2.5" />
                                        </a>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              'No containers'
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-[#1C242B] whitespace-nowrap">
                            <div>{isAir ? shp.carrier_name || 'Air Cargo' : shp.vessel || 'Vessel TBD'}</div>
                            {(shp.pol || shp.pod) && (
                              <div className="text-xs text-[#5C584F]">
                                {shp.pol || 'Origin'} → {shp.pod || 'Destination'}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-mono-tabular text-xs whitespace-nowrap">
                            {shpAllocs.length > 0 ? (
                              <div>
                                <div className="font-semibold text-[#1C242B]">
                                  {unitsSum.toLocaleString()} units · {cartonsSum} ctns
                                </div>
                                <div className="text-[#5C584F]">
                                  {gwSum.toFixed(2)} kg · {cbmSum.toFixed(4)} CBM
                                </div>
                              </div>
                            ) : (
                              <span className="text-[#8C8577]">No cargo yet</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-mono-tabular font-medium text-[#1C242B] whitespace-nowrap">
                            {shp.eta || '—'}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">{shp.status}</td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {!isAir && vesselTrackUrl && (
                                <a
                                  href={vesselTrackUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-[3px] border border-[#1B365D]/40 bg-[#F4F6FA] px-2.5 py-1 text-xs font-semibold text-[#1B365D] hover:bg-[#E7EDF6]"
                                >
                                  MarineTraffic <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                              {isAir && airTrackUrl && (
                                <a
                                  href={airTrackUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-[3px] border border-[#1B365D]/40 bg-[#F4F6FA] px-2.5 py-1 text-xs font-semibold text-[#1B365D] hover:bg-[#E7EDF6]"
                                >
                                  Track AWB <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                              <button
                                onClick={() => setActiveShipmentId(shp.id)}
                                className="rounded-[3px] border border-[#B8AE9A] bg-[#FAF8F4] px-3 py-1 text-xs font-medium text-[#1C242B] hover:bg-[#EEE9DE]"
                              >
                                Open / Track
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredTableRecords('Shipment').length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-sm text-[#5C584F]">
                          No shipments match this filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {page === 'Suppliers' && isStaff && (
            <div className="space-y-4">
              <div className="flex items-end justify-between border-b border-[#D5CEBE] pb-4">
                <div>
                  <h1 className="text-[26px] font-bold text-[#1C242B]">Suppliers</h1>
                  <p className="mt-0.5 text-sm text-[#5C584F]">Preserved V2.1 supplier directory with strict row-level isolation.</p>
                </div>
                {has('suppliers') && (
                  <button
                    onClick={() => {
                      setSupForm({ name: '', country: '', email: '' });
                      setShowSupplierForm('new');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-[3px] bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132744]"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Supplier
                  </button>
                )}
              </div>
              <div className="overflow-x-auto rounded-[4px] border border-[#D5CEBE] bg-white">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="bg-[#ECE7DC] text-[11.5px] font-bold text-[#3D3932] border-b-2 border-[#B8AE9A]">
                    <tr>
                      <th className="px-4 py-2.5">Name</th>
                      <th className="px-4 py-2.5">Country</th>
                      <th className="px-4 py-2.5">Email</th>
                      <th className="px-4 py-2.5">Updated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6E0D4]">
                    {visibleSuppliers.map((s) => (
                      <tr key={s.id} className="hover:bg-[#FAF8F3]">
                        <td className="px-4 py-2.5 font-medium text-[#1C242B]">{s.name}</td>
                        <td className="px-4 py-2.5 text-[#5C584F]">{s.country}</td>
                        <td className="px-4 py-2.5 font-mono-tabular text-[#5C584F]">{s.email}</td>
                        <td className="px-4 py-2.5 font-mono-tabular text-xs text-[#5C584F]">
                          {s.updated_at ? formatViewerTime(s.updated_at) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {page === 'Custom Docs' && (
            <CustomDocsView
              documents={visibleCustomDocs}
              records={visibleRecords}
              suppliers={visibleSuppliers}
              allocations={allocations}
              isStaff={isStaff}
              canUpload={isStaff ? has('customs') || has('shipping') || activeProfile.team_role === 'admin' : has('customs') || true}
              viewerTimezone={viewerLocation.timezone}
              onUploadDoc={handleUploadCustomDoc}
              onReviewDoc={handleReviewCustomDoc}
            />
          )}

          {page === 'Payments' && (
            <PaymentsView
              payments={visibleRecords.filter((r) => r.kind === 'Payment')}
              purchaseOrders={visibleRecords.filter((r) => r.kind === 'PO')}
              suppliers={visibleSuppliers}
              installments={visiblePaymentInstallments}
              isStaff={isStaff}
              canWritePayment={has('payment_write')}
              canConfirmPayment={has('payment_confirm')}
              viewerTimezone={viewerLocation.timezone}
              onRecordPayment={handleRecordPayment}
              onConfirmPaymentReceipt={handleConfirmPaymentReceipt}
            />
          )}

          {page === 'Claims' && (
            <ClaimsView
              claims={visibleRecords.filter((r) => r.kind === 'Claim')}
              ordersAndShipments={visibleRecords.filter((r) => r.kind === 'PO' || r.kind === 'Shipment')}
              suppliers={visibleSuppliers}
              messages={visibleMessages}
              isStaff={isStaff}
              canRaiseClaim={has('claims') || isStaff || activeProfile.role === 'supplier'}
              canChat={has('chat')}
              viewerTimezone={viewerLocation.timezone}
              lockedSupplierId={isStaff ? null : activeProfile.supplier_id}
              onRaiseClaimTicket={handleRaiseClaimTicket}
              onSendClaimMessage={handleSendClaimMessage}
              onUpdateClaimStatus={handleUpdateClaimStatus}
            />
          )}

          {page === 'Activity History' && (
            <div className="space-y-4">
              <div className="border-b border-[#D5CEBE] pb-4">
                <h1 className="text-[26px] font-bold text-[#1C242B]">Automatic User Activity History</h1>
                <p className="mt-0.5 text-sm text-[#5C584F]">
                  Every edit and operation saves the user name, date, time, and respective country location. Currently displaying viewer times in{' '}
                  <strong className="text-[#1C242B]">{viewerLocation.timingName}</strong>.
                </p>
              </div>
              <div className="overflow-x-auto rounded-[4px] border border-[#D5CEBE] bg-white">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="bg-[#ECE7DC] text-[11.5px] font-bold text-[#3D3932] border-b-2 border-[#B8AE9A]">
                    <tr>
                      <th className="px-4 py-2.5">{isStaff ? 'NZ Timing' : 'China Yiwu Timing'}</th>
                      <th className="px-4 py-2.5">User</th>
                      <th className="px-4 py-2.5">Saved Country &amp; Local Time</th>
                      <th className="px-4 py-2.5">Role</th>
                      <th className="px-4 py-2.5">Entity</th>
                      <th className="px-4 py-2.5">Action</th>
                      <th className="px-4 py-2.5">Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6E0D4]">
                    {visibleActivity.map((a) => (
                      <tr key={a.id} className="hover:bg-[#FAF8F3]">
                        <td className="px-4 py-2.5 font-mono-tabular text-xs text-[#5C584F] whitespace-nowrap">
                          {formatViewerTime(a.happened_at)}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-[#1C242B] whitespace-nowrap">{a.actor_name}</td>
                        <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                          <div className="font-medium text-[#1C242B]">{a.actor_country || '—'}</div>
                          <div className="font-mono-tabular text-[11px] text-[#5C584F]">
                            {a.actor_local_datetime ||
                              (a.actor_timezone ? formatDateTimeInTimezone(a.happened_at, a.actor_timezone) : formatViewerTime(a.happened_at))}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-[#5C584F] whitespace-nowrap">{a.actor_role}</td>
                        <td className="px-4 py-2.5 font-mono-tabular text-xs">{a.entity_ref || a.entity_type}</td>
                        <td className="px-4 py-2.5 font-mono-tabular text-xs font-semibold text-[#1B365D]">{a.action}</td>
                        <td className="px-4 py-2.5 text-[#36332C]">{a.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {page === 'Team' && has('team') && (
            <TeamManagementView
              profiles={profiles}
              suppliers={suppliers}
              currentUserId={activeProfile.id}
              canApproveLoginEmails={canApproveLoginEmails(activeProfile)}
              onInviteUserByEmail={handleInviteUserByEmail}
              onReviewAccountApproval={handleReviewAccountApproval}
              onRemoveUser={handleRemoveUser}
              onUpdateUserRole={handleUpdateUserRole}
            />
          )}

          {page === 'Alerts' && (
            <div className="space-y-4">
              <div className="flex items-end justify-between border-b border-[#D5CEBE] pb-4">
                <h1 className="text-[26px] font-bold text-[#1C242B]">Notifications</h1>
                <button
                  onClick={() =>
                    setAlerts((prev) =>
                      prev.map((a) => (visibleRecordIds.has(a.record_id) ? { ...a, seen: true } : a)),
                    )
                  }
                  className="rounded-[3px] border border-[#B8AE9A] bg-[#FAF8F4] px-3 py-1.5 text-xs font-medium text-[#1C242B] hover:bg-[#EEE9DE]"
                >
                  Mark all read
                </button>
              </div>
              <div className="rounded-[4px] border border-[#D5CEBE] bg-white divide-y divide-[#E6E0D4]">
                {visibleAlerts.map((a) => (
                  <div key={a.id} className="flex items-center justify-between px-4 py-3 text-sm">
                    <div>
                      {!a.seen && <span className="font-semibold text-[#1B365D] mr-2">Unread ·</span>}
                      <span className="text-[#1C242B]">{a.body}</span>
                      <span className="ml-2 text-xs text-[#5C584F] font-mono-tabular">
                        {formatViewerTime(a.created_at)}
                      </span>
                    </div>
                    <button
                      onClick={() => openRecordFromNotification(a.record_id)}
                      className="rounded-[3px] border border-[#B8AE9A] bg-[#FAF8F4] px-3 py-1 text-xs font-medium text-[#1C242B] hover:bg-[#EEE9DE]"
                    >
                      Open
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {page === 'Deliverables & Zip' && activeProfile.role === 'importer' && <DeliverablesView />}
        </main>
      </div>

      {/* Modals */}
      {activeRFQ && (
        <RFQModal
          rfq={activeRFQ === 'new' ? null : activeRFQ}
          suppliers={visibleSuppliers}
          catalogue={visibleProducts}
          priceHistory={priceHistory}
          isStaff={isStaff}
          canWrite={has('orders')}
          canApprove={has('approve')}
          canQuote={has('quote')}
          currentUserName={activeProfile.name}
          onClose={() => setActiveRFQ(null)}
          onSaveRFQ={handleSaveRFQ}
          onApproveLines={handleApproveRFQLines}
        />
      )}

      {showConsolidator && (
        <ConsolidatePOModal
          rfqs={visibleRecords.filter((r) => r.kind === 'RFQ')}
          suppliers={visibleSuppliers}
          onClose={() => setShowConsolidator(false)}
          onCreateConsolidatedPO={handleCreateConsolidatedPO}
        />
      )}

      {freightConsolidatorConfig && (
        <ConsolidateFreightModal
          purchaseOrders={visibleRecords.filter((r) => r.kind === 'PO')}
          shipments={visibleRecords.filter((r) => r.kind === 'Shipment')}
          suppliers={visibleSuppliers}
          allocations={allocations}
          initialPO={freightConsolidatorConfig.initialPO}
          initialLineIds={freightConsolidatorConfig.initialLineIds}
          onClose={() => setFreightConsolidatorConfig(null)}
          onSubmitConsolidation={handleConsolidatePOItemsToFreight}
        />
      )}

      {activePO && (
        <PODetailModal
          po={activePO}
          supplier={suppliers.find((s) => s.id === activePO.supplier_id)}
          catalogue={visibleProducts}
          messages={messages.filter((m) => m.record_id === activePO.id)}
          activity={visibleActivity}
          allocations={allocations}
          isStaff={isStaff}
          canWriteOrders={has('orders')}
          canConfirm={has('confirm') || (isStaff && has('orders'))}
          canChat={has('chat')}
          canConsolidateFreight={has('shipping') || has('orders')}
          viewerTimezone={viewerLocation.timezone}
          currentUserName={activeProfile.name}
          onClose={() => setActivePOId(null)}
          onUpdateLines={handleUpdatePOLines}
          onConfirmLines={handleConfirmPOLines}
          onOpenConsolidateFreight={(po, preselectedIds) => {
            setFreightConsolidatorConfig({ initialPO: po, initialLineIds: preselectedIds });
          }}
          onSendMessage={handleSendMessage}
          onLogDocument={(docType, docNum, po) => {
            logActivity('Document', po.id, po.reference, 'DOCUMENT_EXPORTED', `Generated ${docType} (${docNum}) for ${po.reference}.`);
            notify(`Downloaded ${docType} PDF.`);
          }}
        />
      )}

      {activeShipment && (
        <ShipmentModal
          shipment={activeShipment}
          supplier={suppliers.find((s) => s.id === activeShipment.supplier_id)}
          supplierPOs={visibleRecords.filter((r) => r.kind === 'PO' && r.supplier_id === activeShipment.supplier_id)}
          allocations={allocations}
          isStaff={isStaff}
          canShip={has('shipping')}
          canConfirm={has('confirm') || (isStaff && has('shipping'))}
          viewerTimezone={viewerLocation.timezone}
          onClose={() => setActiveShipmentId(null)}
          onAddAllocation={handleAddAllocation}
          onAddContainer={handleAddContainer}
          onUpdateShipmentMeta={handleUpdateShipmentMeta}
          onConfirmContainerDetails={handleConfirmContainerDetails}
          onGenerateDraftBL={async (shp) => {
            await registerDraftBLForShipment(shp);
            notify(`Downloaded Draft Excel B/L for ${shp.reference}.`);
          }}
        />
      )}

      {showSupplierForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B2A41]/55 p-4">
          <div className="w-full max-w-md rounded-[4px] border border-[#B8AE9A] border-t-4 border-t-[#1B365D] bg-white p-6 space-y-4">
            <h2 className="text-lg font-bold text-[#1C242B]">Add Supplier</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const id = `sup-${Date.now()}`;
                setSuppliers((prev) => [...prev, { ...supForm, id, updated_at: new Date().toISOString() }]);
                logActivity('Team', id, supForm.name, 'SUPPLIER_ADDED', `Added supplier ${supForm.name}.`);
                setShowSupplierForm(null);
                notify(`Added supplier ${supForm.name}.`);
              }}
              className="space-y-3"
            >
              <label className="block text-xs font-semibold text-[#36332C]">
                Name *
                <input
                  required
                  value={supForm.name}
                  onChange={(e) => setSupForm({ ...supForm, name: e.target.value })}
                  className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-3 py-2 text-sm"
                />
              </label>
              <label className="block text-xs font-semibold text-[#36332C]">
                Country
                <input
                  value={supForm.country}
                  onChange={(e) => setSupForm({ ...supForm, country: e.target.value })}
                  className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-3 py-2 text-sm"
                />
              </label>
              <label className="block text-xs font-semibold text-[#36332C]">
                Email
                <input
                  type="email"
                  value={supForm.email}
                  onChange={(e) => setSupForm({ ...supForm, email: e.target.value })}
                  className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-3 py-2 text-sm"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowSupplierForm(null)} className="rounded-[3px] border border-[#B8AE9A] bg-[#FAF8F4] px-4 py-2 text-xs font-medium text-[#1C242B] hover:bg-[#EEE9DE]">
                  Cancel
                </button>
                <button type="submit" className="rounded-[3px] bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132744]">
                  Save Supplier
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-[3px] border border-[#C5A059] bg-[#1B2A41] px-4 py-2.5 text-xs font-medium text-[#F4F1EA] shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
