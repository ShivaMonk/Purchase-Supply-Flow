import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  Activity,
  Archive,
  BadgeDollarSign,
  Bell,
  Boxes,
  Building2,
  CheckCircle2,
  ChevronsLeft,
  ChevronsRight,
  ClipboardList,
  Clock,
  ExternalLink,
  FileCheck2,
  FolderOpen,
  LayoutDashboard,
  Lock,
  LogOut,
  MessageSquare,
  Package,
  Plane,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Ship,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import { CatalogueView } from './components/CatalogueView';
import { ClaimsView } from './components/ClaimsView';
import { ConsolidateFreightModal, type FreightConsolidationPayload } from './components/ConsolidateFreightModal';
import { ConsolidatePOModal } from './components/ConsolidatePOModal';
import { CustomDocsView } from './components/CustomDocsView';
import { DashboardView } from './components/DashboardView';
import { DeliverablesView } from './components/DeliverablesView';
import { FreightQuotesView, type FreightQuoteSubmitPayload } from './components/FreightQuotesView';
import { PaymentsView } from './components/PaymentsView';
import { PODetailModal } from './components/PODetailModal';
import { RFQModal } from './components/RFQModal';
import { ShipmentModal } from './components/ShipmentModal';
import { SupplierCreditsView } from './components/SupplierCreditsView';
import { TeamManagementView } from './components/TeamManagementView';
import {
  calculateFreightConsolidationSummary,
  formatPlainScaled,
  moneyText,
  roundedCents,
  summarizePOLines,
} from './lib/calculations';
import { buildCustomDocLinkIndex, getCustomDocsForRecord } from './lib/customDocLinks';
import { buildDraftBillOfLadingXlsx } from './lib/excelBL';
import { resolvePOStatusOnLineChange, shouldAutoConfirmDraftPO } from './lib/poStatus';
import {
  computeNextRfqStatusAndProgress,
  getHeldConsolidationLines,
  getTransferredPoRefByRfqLineId,
  getTransferredRfqLineIds,
  isRfqLineHeldForConsolidation,
  isRfqLineTransferred,
  selectTransferableConsolidatedLines,
  type RFQApprovalTransferMode,
} from './lib/rfqConsolidation';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './lib/firebase';
import {
  approveAccessRequestInFirestore,
  bootstrapAdminProfile,
  confirmPaymentInstallmentInFirestore,
  consolidateFreightBatchInFirestore,
  createActivityInFirestore,
  createAlertInFirestore,
  createAllocationInFirestore,
  createCustomDocInFirestore,
  createFreightQuoteInFirestore,
  createMessageInFirestore,
  createPaymentInstallmentInFirestore,
  createPriceHistoryBatch,
  createRecordInFirestore,
  createSupplierInFirestore,
  declineAccessRequestInFirestore,
  deleteAllocationInFirestore,
  deleteCustomDocInFirestore,
  deleteProfileInFirestore,
  markAlertsSeenInFirestore,
  reuploadCustomDocInFirestore,
  saveProductInFirestore,
  seedSampleTestDataToFirestore,
  submitAccessRequest,
  updateCustomDocReviewInFirestore,
  updateFreightQuoteInFirestore,
  updateProfileInFirestore,
  updateRecordInFirestore,
} from './lib/firestoreStore';
import {
  getAirFreightTrackingUrl,
  getMarineTrafficContainerUrl,
  getMarineTrafficVesselUrl,
} from './lib/marineTraffic';
import {
  canAccessRecord,
  canApproveLoginEmails,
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
import type {
  AccessRequest,
  ActivityEntry,
  AlertItem,
  BaseRole,
  CatalogueProduct,
  ClaimOutcome,
  ContainerRecord,
  CurrencyCode,
  CustomDocument,
  FreightMode,
  FreightQuote,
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
  TeamRole,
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
  | 'Supplier Credits'
  | 'Activity History'
  | 'Team'
  | 'Alerts'
  | 'Deliverables & Zip';

function sortDescByIso<T>(items: T[], getKey: (item: T) => string | undefined): T[] {
  return [...items].sort((a, b) => (getKey(b) || '').localeCompare(getKey(a) || ''));
}

function statusTextClass(status: string): string {
  const s = (status || '').toLowerCase();
  if (['approved', 'confirmed', 'completed', 'paid', 'received', 'resolved', 'closed'].includes(s)) {
    return 'text-emerald-700 font-semibold';
  }
  if (['quoted', 'booked', 'in transit', 'delivered'].includes(s)) {
    return 'text-[#1D5CF0] font-semibold';
  }
  if (['pending', 'in production', 'part paid', 'reviewing', 'under review', 'open'].includes(s)) {
    return 'text-amber-700 font-semibold';
  }
  if (['corrections requested', 'rejected', 'cancelled', 'overdue', 'critical', 'high'].includes(s)) {
    return 'text-red-700 font-semibold';
  }
  return 'text-slate-600 font-medium';
}

export default function App() {
  // Firebase Authentication & Admin-Approved Profile Gate State
  const [authUser, setAuthUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [ownProfile, setOwnProfile] = useState<UserProfile | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [ownRequest, setOwnRequest] = useState<AccessRequest | null>(null);
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [fatalError, setFatalError] = useState<Error | null>(null);
  const bootstrapAttemptedRef = useRef<string | null>(null);
  const autoConfirmedPoIdsRef = useRef<Set<string>>(new Set());
  const inFlightRfqLineIdsRef = useRef<Set<string>>(new Set());

  // Pending Access Request Form State (self-submitted — never sets role or supplier_id)
  const [reqName, setReqName] = useState('');
  const [reqSide, setReqSide] = useState<'importer' | 'supplier'>('importer');
  const [reqCompanyNote, setReqCompanyNote] = useState('');
  const [reqCountry, setReqCountry] = useState('New Zealand');
  const [reqSaving, setReqSaving] = useState(false);

  // Live Firestore Collections
  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [accessRequests, setAccessRequests] = useState<AccessRequest[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<CatalogueProduct[]>([]);
  const [priceHistory, setPriceHistory] = useState<PriceHistoryEntry[]>([]);
  const [records, setRecords] = useState<SFRecord[]>([]);
  const [allocations, setAllocations] = useState<ShipmentAllocation[]>([]);
  const [customDocs, setCustomDocs] = useState<CustomDocument[]>([]);
  const [paymentInstallments, setPaymentInstallments] = useState<PaymentInstallment[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [freightQuotes, setFreightQuotes] = useState<FreightQuote[]>([]);
  const [seedingBusy, setSeedingBusy] = useState(false);

  // Navigation & UI State
  const [page, setPage] = useState<NavPage>('Dashboard');
  const [shipmentsTab, setShipmentsTab] = useState<'shipments' | 'quotes'>('shipments');
  const [searchQuery, setSearchQuery] = useState('');
  const [globalSearch, setGlobalSearch] = useState('');
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const globalSearchRef = useRef<HTMLInputElement | null>(null);
  const [toast, setToast] = useState('');
  const [dashMsgRecordId, setDashMsgRecordId] = useState('');
  const [dashMsgBody, setDashMsgBody] = useState('');
  const [clockNow, setClockNow] = useState(() => new Date());

  // Modals
  const [activeRFQ, setActiveRFQ] = useState<SFRecord | null | 'new'>(null);
  const [activePOId, setActivePOId] = useState<string | null>(null);
  const [activeShipmentId, setActiveShipmentId] = useState<string | null>(null);
  const [activeCustomDocId, setActiveCustomDocId] = useState<string | null>(null);
  const [customDocRecordFilterId, setCustomDocRecordFilterId] = useState<string | null>(null);
  const [showConsolidator, setShowConsolidator] = useState(false);
  const [freightConsolidatorConfig, setFreightConsolidatorConfig] = useState<{
    initialPO: SFRecord | null;
    initialLineIds: string[];
    initialShipment?: SFRecord | null;
    prefillFromQuote?: FreightQuote | null;
  } | null>(null);
  const [shipmentModeFilter, setShipmentModeFilter] = useState<'All' | FreightMode>('All');
  const [rfqStatusFilter, setRfqStatusFilter] = useState<'All' | 'Open' | 'Approved'>('All');
  const [poStatusFilter, setPoStatusFilter] = useState<'All' | 'In Production' | 'Confirmed' | 'Completed'>('All');
  const [showSupplierForm, setShowSupplierForm] = useState<Supplier | null | 'new'>(null);
  const [supForm, setSupForm] = useState({ name: '', country: '', email: '' });

  // Surface captured Firestore errors cleanly to React ErrorBoundary
  if (fatalError) {
    throw fatalError;
  }

  const reportSnapshotError = (op: OperationType, path: string) => (error: unknown) => {
    try {
      handleFirestoreError(error, op, path);
    } catch (wrapped) {
      setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
    }
  };

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 4500);
  };

  useEffect(() => {
    const id = setInterval(() => setClockNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        globalSearchRef.current?.focus();
        setGlobalSearchOpen(true);
      } else if (e.key === 'Escape') {
        setGlobalSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // 1. Firebase Auth Listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
      setAuthError('');
      if (!user) {
        setOwnProfile(null);
        setProfileLoaded(false);
        setOwnRequest(null);
        setProfiles([]);
        setAccessRequests([]);
        setSuppliers([]);
        setProducts([]);
        setPriceHistory([]);
        setRecords([]);
        setAllocations([]);
        setCustomDocs([]);
        setPaymentInstallments([]);
        setAlerts([]);
        setMessages([]);
        setActivity([]);
        setFreightQuotes([]);
        bootstrapAttemptedRef.current = null;
      } else {
        setReqName(user.displayName || user.email?.split('@')[0] || '');
      }
    });
    return () => unsub();
  }, []);

  // 2. Listen to Signed-In User's Own Profile & Access Request
  useEffect(() => {
    if (!authReady || !authUser) return;
    setProfileLoaded(false);

    const profilePath = `profiles/${authUser.uid}`;
    const unsubProfile = onSnapshot(
      doc(db, 'profiles', authUser.uid),
      (snap) => {
        if (snap.exists()) {
          setOwnProfile(snap.data() as UserProfile);
        } else {
          setOwnProfile(null);
        }
        setProfileLoaded(true);
      },
      reportSnapshotError(OperationType.GET, profilePath),
    );

    const requestPath = `access_requests/${authUser.uid}`;
    const unsubRequest = onSnapshot(
      doc(db, 'access_requests', authUser.uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as AccessRequest;
          setOwnRequest(data);
          setReqName(data.name || authUser.displayName || '');
          setReqSide(data.requested_side || 'importer');
          setReqCompanyNote(data.company_note || '');
          setReqCountry(data.country || (data.requested_side === 'supplier' ? 'China (Yiwu)' : 'New Zealand'));
        } else {
          setOwnRequest(null);
        }
      },
      reportSnapshotError(OperationType.GET, requestPath),
    );

    return () => {
      unsubProfile();
      unsubRequest();
    };
  }, [authReady, authUser]);

  // 3. Auto-Bootstrap Default Importer Admin Profile for Project Owner
  useEffect(() => {
    if (!authReady || !authUser || !profileLoaded || ownProfile) return;
    if (
      authUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL &&
      authUser.emailVerified &&
      bootstrapAttemptedRef.current !== authUser.uid
    ) {
      bootstrapAttemptedRef.current = authUser.uid;
      void bootstrapAdminProfile(
        authUser.uid,
        authUser.email,
        authUser.displayName || 'Biren Patel',
      ).catch((err) => {
        setFatalError(err instanceof Error ? err : new Error(String(err)));
      });
    }
  }, [authReady, authUser, profileLoaded, ownProfile]);

  const activeProfile = useMemo(
    () => (ownProfile && ownProfile.approval_status === 'approved' ? ownProfile : null),
    [ownProfile],
  );
  const permissions = useMemo(() => resolvePermissions(activeProfile), [activeProfile]);
  const isStaff = isStaffRole(activeProfile?.role);
  const isImporterAdmin =
    activeProfile?.role === 'importer' && activeProfile?.team_role === 'admin';
  const has = (cap: PermissionKey) => permissions.includes(cap);
  const canSupplierShip = !isStaff && (has('shipping') || has('quote') || has('confirm'));
  const canAutoConfirmDraftPO =
    isImporterAdmin || (isStaff ? has('orders') || has('confirm') : has('confirm') || has('production'));

  // 4. Subscribe to Firestore Business Collections ONLY After Admin-Approved Profile Is Verified
  const activeUid = activeProfile?.id || '';
  const activeRole = activeProfile?.role || '';
  const activeTeamRole = activeProfile?.team_role || '';
  const activeSupplierId = activeProfile?.supplier_id || '';
  const canViewPayments = has('payment_view') || has('payment_write') || has('claims');

  useEffect(() => {
    if (!authReady || !authUser || !activeUid || !activeRole) return;
    const isStaffMode = activeRole === 'importer' || activeRole === 'employee';
    const isAdminMode = activeRole === 'importer' && activeTeamRole === 'admin';

    if (!isStaffMode && !activeSupplierId) return;

    const unsubs: Unsubscribe[] = [];

    // Suppliers
    if (isStaffMode) {
      unsubs.push(
        onSnapshot(
          collection(db, 'suppliers'),
          (snap) => {
            const list = snap.docs.map((d) => d.data() as Supplier);
            setSuppliers(list.sort((a, b) => a.name.localeCompare(b.name)));
          },
          reportSnapshotError(OperationType.LIST, 'suppliers'),
        ),
      );
    } else {
      unsubs.push(
        onSnapshot(
          doc(db, 'suppliers', activeSupplierId),
          (snap) => {
            setSuppliers(snap.exists() ? [snap.data() as Supplier] : []);
          },
          reportSnapshotError(OperationType.GET, `suppliers/${activeSupplierId}`),
        ),
      );
    }

    const scopedQuery = (colName: string) =>
      isStaffMode
        ? collection(db, colName)
        : query(collection(db, colName), where('supplier_id', '==', activeSupplierId));

    unsubs.push(
      onSnapshot(
        scopedQuery('products'),
        (snap) => {
          setProducts(sortDescByIso(snap.docs.map((d) => d.data() as CatalogueProduct), (x) => x.updated_at));
        },
        reportSnapshotError(OperationType.LIST, 'products'),
      ),
    );

    unsubs.push(
      onSnapshot(
        scopedQuery('price_history'),
        (snap) => {
          setPriceHistory(sortDescByIso(snap.docs.map((d) => d.data() as PriceHistoryEntry), (x) => x.recorded_at));
        },
        reportSnapshotError(OperationType.LIST, 'price_history'),
      ),
    );

    unsubs.push(
      onSnapshot(
        scopedQuery('records'),
        (snap) => {
          setRecords(sortDescByIso(snap.docs.map((d) => d.data() as SFRecord), (x) => x.updated_at));
        },
        reportSnapshotError(OperationType.LIST, 'records'),
      ),
    );

    unsubs.push(
      onSnapshot(
        scopedQuery('allocations'),
        (snap) => {
          setAllocations(sortDescByIso(snap.docs.map((d) => d.data() as ShipmentAllocation), (x) => x.created_at));
        },
        reportSnapshotError(OperationType.LIST, 'allocations'),
      ),
    );

    unsubs.push(
      onSnapshot(
        scopedQuery('custom_docs'),
        (snap) => {
          setCustomDocs(sortDescByIso(snap.docs.map((d) => d.data() as CustomDocument), (x) => x.uploaded_at));
        },
        reportSnapshotError(OperationType.LIST, 'custom_docs'),
      ),
    );

    if (!isStaffMode || canViewPayments) {
      unsubs.push(
        onSnapshot(
          scopedQuery('payment_installments'),
          (snap) => {
            setPaymentInstallments(
              sortDescByIso(snap.docs.map((d) => d.data() as PaymentInstallment), (x) => x.recorded_at),
            );
          },
          reportSnapshotError(OperationType.LIST, 'payment_installments'),
        ),
      );
    } else {
      setPaymentInstallments([]);
    }

    unsubs.push(
      onSnapshot(
        scopedQuery('alerts'),
        (snap) => {
          setAlerts(sortDescByIso(snap.docs.map((d) => d.data() as AlertItem), (x) => x.created_at));
        },
        reportSnapshotError(OperationType.LIST, 'alerts'),
      ),
    );

    unsubs.push(
      onSnapshot(
        scopedQuery('messages'),
        (snap) => {
          const list = snap.docs.map((d) => d.data() as MessageItem);
          setMessages(list.sort((a, b) => (a.created_at || '').localeCompare(b.created_at || '')));
        },
        reportSnapshotError(OperationType.LIST, 'messages'),
      ),
    );

    unsubs.push(
      onSnapshot(
        scopedQuery('activity'),
        (snap) => {
          setActivity(sortDescByIso(snap.docs.map((d) => d.data() as ActivityEntry), (x) => x.happened_at));
        },
        reportSnapshotError(OperationType.LIST, 'activity'),
      ),
    );

    unsubs.push(
      onSnapshot(
        scopedQuery('freight_quotes'),
        (snap) => {
          setFreightQuotes(sortDescByIso(snap.docs.map((d) => d.data() as FreightQuote), (x) => x.updated_at));
        },
        reportSnapshotError(OperationType.LIST, 'freight_quotes'),
      ),
    );

    // Importer Admin Team & Approval Queue Subscriptions
    if (isAdminMode) {
      unsubs.push(
        onSnapshot(
          collection(db, 'profiles'),
          (snap) => {
            setProfiles(sortDescByIso(snap.docs.map((d) => d.data() as UserProfile), (x) => x.updated_at));
          },
          reportSnapshotError(OperationType.LIST, 'profiles'),
        ),
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'access_requests'),
          (snap) => {
            setAccessRequests(snap.docs.map((d) => d.data() as AccessRequest));
          },
          reportSnapshotError(OperationType.LIST, 'access_requests'),
        ),
      );
    } else {
      setProfiles(activeProfile ? [activeProfile] : []);
      setAccessRequests([]);
    }

    return () => {
      for (const u of unsubs) u();
    };
  }, [authReady, authUser, activeUid, activeRole, activeTeamRole, activeSupplierId, canViewPayments]);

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

  const runAsync = (fn: () => Promise<void>) => {
    void fn().catch((err) => {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    });
  };

  const logActivity = (
    entityType: ActivityEntry['entity_type'],
    entityId: string,
    entityRef: string,
    action: string,
    summary: string,
    explicitSupplierId?: string | null,
  ) => {
    if (!activeProfile) return;
    const nowIso = new Date().toISOString();
    const actorLoc = resolveUserLocation(activeProfile, suppliers);
    const localDt = formatDateTimeInTimezone(nowIso, actorLoc.timezone);
    const derivedSupplierId =
      explicitSupplierId !== undefined
        ? explicitSupplierId || ''
        : records.find((r) => r.id === entityId)?.supplier_id ||
          products.find((p) => p.id === entityId)?.supplier_id ||
          activeProfile.supplier_id ||
          '';

    const entry: ActivityEntry & { supplier_id: string } = {
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      happened_at: nowIso,
      actor_id: activeProfile.id,
      actor_name: activeProfile.name,
      actor_role: ROLE_NAMES[activeProfile.team_role],
      actor_country: actorLoc.country,
      actor_timezone: actorLoc.timezone,
      actor_local_datetime: localDt,
      supplier_id: derivedSupplierId,
      entity_type: entityType,
      entity_id: entityId,
      entity_ref: entityRef,
      action,
      summary,
    };
    runAsync(() => createActivityInFirestore(entry));
  };

  // Defense-in-depth client filtering (mirrors server-enforced Firestore rules)
  const visibleRecords = useMemo(
    () => (activeProfile ? records.filter((r) => canAccessRecord(activeProfile, r.supplier_id)) : []),
    [records, activeProfile],
  );
  const transferredRfqLineIds = useMemo(
    () => getTransferredRfqLineIds(visibleRecords),
    [visibleRecords],
  );
  const transferredPoRefByRfqLineId = useMemo(
    () => getTransferredPoRefByRfqLineId(visibleRecords),
    [visibleRecords],
  );
  const heldConsolidationCount = useMemo(
    () => getHeldConsolidationLines(visibleRecords, { transferredLineIds: transferredRfqLineIds }).length,
    [visibleRecords, transferredRfqLineIds],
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
    () =>
      alerts.filter(
        (a) => visibleRecordIds.has(a.record_id) || (activeProfile && canAccessRecord(activeProfile, a.supplier_id)),
      ),
    [alerts, visibleRecordIds, activeProfile],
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
    return activity.filter(
      (a) =>
        a.supplier_id === activeProfile.supplier_id ||
        visibleRecordIds.has(a.entity_id) ||
        a.actor_id === activeProfile.id,
    );
  }, [activity, isStaff, visibleRecordIds, activeProfile]);
  const visibleFreightQuotes = useMemo(
    () => (activeProfile ? freightQuotes.filter((q) => canAccessRecord(activeProfile, q.supplier_id)) : []),
    [freightQuotes, activeProfile],
  );

  // Backfill existing Draft POs (e.g. PO-2026-287) whose lines are already confirmed by both importer and supplier.
  // Later statuses (In Production, In Transit, Completed, etc.) are never overwritten.
  useEffect(() => {
    if (!activeProfile || !canAutoConfirmDraftPO) return;
    const qualifying = visibleRecords.filter(
      (r) => shouldAutoConfirmDraftPO(r) && !autoConfirmedPoIdsRef.current.has(r.id),
    );
    if (qualifying.length === 0) return;

    for (const po of qualifying) {
      autoConfirmedPoIdsRef.current.add(po.id);
    }

    void (async () => {
      for (const po of qualifying) {
        const now = new Date().toISOString();
        try {
          await updateRecordInFirestore(po.id, { status: 'Confirmed', updated_at: now });
          logActivity(
            'PO',
            po.id,
            po.reference,
            'PO_STATUS_CONFIRMED',
            `Automatically updated ${po.reference} status from Draft to Confirmed after both importer and supplier confirmed all ${po.po_lines?.length || 0} line(s).`,
            po.supplier_id,
          );
        } catch (err) {
          console.warn(`Could not auto-confirm Draft PO ${po.reference}:`, err);
          autoConfirmedPoIdsRef.current.delete(po.id);
        }
      }
    })();
  }, [activeProfile, canAutoConfirmDraftPO, visibleRecords]);

  const supplierName = (id: string) => suppliers.find((s) => s.id === id)?.name || 'Unknown';
  const recordById = (id: string) => visibleRecords.find((r) => r.id === id);

  const openRecordFromNotification = (recordId: string, alertItem?: AlertItem) => {
    const unseenIds = alertItem
      ? visibleAlerts.filter((a) => (a.id === alertItem.id || a.record_id === recordId) && !a.seen).map((a) => a.id)
      : visibleAlerts.filter((a) => a.record_id === recordId && !a.seen).map((a) => a.id);
    if (unseenIds.length) {
      runAsync(() => markAlertsSeenInFirestore(unseenIds));
    }

    const isFreightQuoteAlert = Boolean(
      recordId.startsWith('fq-') ||
        (alertItem && (alertItem.id.startsWith('al-fq-') || /freight quote|container quote/i.test(alertItem.body))),
    );
    if (isFreightQuoteAlert) {
      setShipmentsTab('quotes');
      setPage('Shipments');
      return;
    }

    const isCustomDocAlert = Boolean(
      alertItem &&
        (alertItem.id.startsWith('al-doc') ||
          alertItem.id.startsWith('al-bl-') ||
          /correction needed on|custom doc|bill of lading|corrected .*\(/i.test(alertItem.body)),
    );

    if (isCustomDocAlert) {
      const matchingDocs = visibleCustomDocs.filter((d) => d.record_id === recordId);
      const exactByFilename = alertItem
        ? matchingDocs.find((d) => alertItem.body.toLowerCase().includes(d.filename.toLowerCase()))
        : undefined;
      const correctionDoc = matchingDocs.find((d) => d.review_status === 'Corrections Requested');
      const targetDoc = exactByFilename || correctionDoc || matchingDocs[0];
      if (targetDoc) {
        setActiveCustomDocId(targetDoc.id);
      }
      setPage('Custom Docs');
      return;
    }

    const rec = recordById(recordId);
    if (!rec) return;
    if (rec.kind === 'RFQ') setActiveRFQ(rec);
    else if (rec.kind === 'PO') setActivePOId(rec.id);
    else if (rec.kind === 'Shipment') setActiveShipmentId(rec.id);
    else setPage(rec.kind === 'Payment' ? 'Payments' : 'Claims');
  };

  // =========================================================================
  // GOOGLE SIGN-IN & ACCESS REQUEST HANDLERS
  // =========================================================================

  const handleGoogleSignIn = async () => {
    setAuthError('');
    setAuthBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
      setPage('Dashboard');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    await signOut(auth).catch(() => {});
    setActiveRFQ(null);
    setActivePOId(null);
    setActiveShipmentId(null);
    setPage('Dashboard');
  };

  const handleSubmitAccessRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser || !authUser.email) return;
    if (!reqName.trim()) {
      setAuthError('Please enter your full name.');
      return;
    }
    setAuthError('');
    setReqSaving(true);
    try {
      const tz = timezoneForCountry(reqCountry, reqSide === 'supplier' ? 'supplier' : 'employee');
      await submitAccessRequest(
        authUser.uid,
        authUser.email,
        {
          name: reqName.trim(),
          requested_side: reqSide,
          company_note: reqCompanyNote.trim(),
          country: reqCountry,
          timezone: tz,
        },
        Boolean(ownRequest),
      );
      notify('Access request submitted to Importer Administration.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to submit access request.');
    } finally {
      setReqSaving(false);
    }
  };

  const handleSeedTestData = async () => {
    if (!isImporterAdmin || seedingBusy) return;
    setSeedingBusy(true);
    try {
      const inserted = await seedSampleTestDataToFirestore({
        suppliers: new Set(suppliers.map((s) => s.id)),
        products: new Set(products.map((p) => p.id)),
        priceHistory: new Set(priceHistory.map((p) => p.id)),
        records: new Set(records.map((r) => r.id)),
        allocations: new Set(allocations.map((a) => a.id)),
        customDocs: new Set(customDocs.map((d) => d.id)),
        paymentInstallments: new Set(paymentInstallments.map((p) => p.id)),
        alerts: new Set(alerts.map((a) => a.id)),
        messages: new Set(messages.map((m) => m.id)),
        activity: new Set(activity.map((a) => a.id)),
      });
      try {
        window.localStorage.setItem('sf22_sample_seeded_v2', '1');
      } catch {
        // Ignore storage restrictions inside sandboxed iframes
      }
      if (inserted > 0) {
        notify(`Saved ${inserted} SupplyFlow V2.2 test records to Firestore.`);
      } else {
        notify('All sample test records are already present in Firestore.');
      }
    } catch (err) {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setSeedingBusy(false);
    }
  };

  useEffect(() => {
    if (!authReady || !authUser || !isImporterAdmin || seedingBusy) return;
    let alreadySeeded = false;
    try {
      alreadySeeded = window.localStorage.getItem('sf22_sample_seeded_v2') === '1';
    } catch {
      alreadySeeded = false;
    }
    if (alreadySeeded) return;
    let cancelled = false;
    const runAutoSeed = async () => {
      setSeedingBusy(true);
      try {
        const inserted = await seedSampleTestDataToFirestore();
        if (cancelled) return;
        try {
          window.localStorage.setItem('sf22_sample_seeded_v2', '1');
        } catch {
          // Ignore storage restrictions
        }
        if (inserted > 0) {
          notify(`Loaded ${inserted} SupplyFlow V2.2 sample records into Firestore for review.`);
        }
      } catch (err) {
        if (!cancelled) {
          setFatalError(err instanceof Error ? err : new Error(String(err)));
        }
      } finally {
        if (!cancelled) {
          setSeedingBusy(false);
        }
      }
    };
    void runAutoSeed();
    return () => {
      cancelled = true;
    };
  }, [authReady, authUser, isImporterAdmin]);

  // =========================================================================
  // TEAM & ACCESS REQUEST ADMINISTRATION (FIRESTORE)
  // =========================================================================

  const handleApproveAccessRequest = async (
    request: AccessRequest,
    assignment: {
      role: BaseRole;
      team_role: TeamRole;
      supplier_id: string | null;
      country: string;
      timezone: string;
      permissions?: Partial<Record<PermissionKey, boolean>>;
    },
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!activeProfile || !canApproveLoginEmails(activeProfile)) {
      return { ok: false, error: 'Only Importer Administration holds account approval authority.' };
    }
    const targetSide: 'importer' | 'supplier' = assignment.role === 'supplier' ? 'supplier' : 'importer';
    const check = validateUserSeatLimit(profiles, targetSide, request.email, request.uid);
    if (!check.ok) return check;
    if (assignment.role === 'supplier' && !assignment.supplier_id) {
      return { ok: false, error: 'Select a supplier company for this supplier profile.' };
    }

    const hasExistingProfile = profiles.some((p) => p.id === request.uid);
    await approveAccessRequestInFirestore(activeProfile.name, request, assignment, hasExistingProfile);
    logActivity(
      'Team',
      request.uid,
      request.email,
      'GOOGLE_ACCOUNT_APPROVED',
      `Approved ${request.email} as ${assignment.role} (${ROLE_NAMES[assignment.team_role]})${
        assignment.supplier_id ? ` for ${supplierName(assignment.supplier_id)}` : ''
      }.`,
      assignment.supplier_id || '',
    );
    notify(`Approved profile for ${request.email}.`);
    return { ok: true };
  };

  const handleDeclineAccessRequest = async (uid: string, reviewNote: string) => {
    if (!activeProfile || !canApproveLoginEmails(activeProfile)) return;
    const target = accessRequests.find((r) => r.uid === uid);
    await declineAccessRequestInFirestore(activeProfile.name, uid, reviewNote);
    logActivity(
      'Team',
      uid,
      target?.email || uid,
      'GOOGLE_ACCOUNT_DECLINED',
      `Declined access request for ${target?.email || uid}: ${reviewNote}`,
      '',
    );
    notify(`Declined access request for ${target?.email || uid}.`);
  };

  const handleRemoveUser = async (userId: string) => {
    if (!activeProfile || userId === activeProfile.id) return;
    const target = profiles.find((p) => p.id === userId);
    if (!target) return;
    await deleteProfileInFirestore(userId);
    logActivity(
      'Team',
      userId,
      target.email || target.name,
      'USER_REMOVED',
      `Removed approved seat for ${target.email || target.name}.`,
      target.supplier_id || '',
    );
    notify(`Removed user ${target.name}.`);
  };

  const handleUpdateUserAssignment = async (
    userId: string,
    patch: {
      role: BaseRole;
      team_role: TeamRole;
      supplier_id: string | null;
      permissions?: Partial<Record<PermissionKey, boolean>>;
    },
  ) => {
    const target = profiles.find((p) => p.id === userId);
    if (!target) return;
    await updateProfileInFirestore(userId, patch);
    logActivity(
      'Team',
      userId,
      target.email || target.name,
      'USER_ROLE_UPDATED',
      `Updated ${target.name} to ${patch.role} (${ROLE_NAMES[patch.team_role]})${
        patch.supplier_id ? ` · ${supplierName(patch.supplier_id)}` : ''
      }${patch.permissions ? ' with custom authorities' : ''}.`,
      patch.supplier_id || '',
    );
    notify(`Updated role & authorities for ${target.name}.`);
  };

  // =========================================================================
  // PURCHASING WORKFLOW HANDLERS (PERSISTED TO FIRESTORE)
  // =========================================================================

  const handleBulkImportProducts = (items: Omit<CatalogueProduct, 'id' | 'created_at' | 'updated_at'>[]) => {
    const now = new Date().toISOString();
    const existingBySku = new Map(products.map((p) => [p.internal_sku.toLowerCase(), p]));
    const newHist: PriceHistoryEntry[] = [];

    runAsync(async () => {
      for (const item of items) {
        const key = item.internal_sku.toLowerCase();
        const existing = existingBySku.get(key);
        const id = existing?.id || `prod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const fullProd: CatalogueProduct = {
          ...item,
          id,
          created_at: existing?.created_at || now,
          updated_at: now,
        };
        await saveProductInFirestore(fullProd, Boolean(existing));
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
      if (newHist.length) {
        await createPriceHistoryBatch(newHist);
      }
      logActivity('Catalogue', 'MASTER', 'CATALOGUE', 'BULK_CSV_IMPORT', `Imported/updated ${items.length} products via CSV.`, '');
      notify(`Saved ${items.length} catalogue products to Firestore.`);
    });
  };

  const handleAddSingleProduct = (item: Omit<CatalogueProduct, 'id' | 'created_at' | 'updated_at'>) => {
    const now = new Date().toISOString();
    const id = `prod-${Date.now()}`;
    const fullProd: CatalogueProduct = { ...item, id, created_at: now, updated_at: now };

    runAsync(async () => {
      await saveProductInFirestore(fullProd, false);
      if (Number(item.last_unit_price) > 0) {
        await createPriceHistoryBatch([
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
        ]);
      }
      logActivity(
        'Catalogue',
        id,
        item.internal_sku,
        'PRODUCT_CREATED',
        `Added ${item.internal_sku} (${item.name}) to Master Catalogue.`,
        item.supplier_id || '',
      );
      notify(`Saved ${item.internal_sku} to Master Catalogue.`);
    });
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
      const existingRfq = records.find((r) => r.id === data.id);
      const mergedLines = !isStaff
        ? data.lines.map((l) => {
            const orig = existingRfq?.rfq_lines?.find((o) => o.id === l.id);
            if (!orig) return l;
            // Supplier owns supplier_sku and quoted price; Importer owns internal_sku, specs, and private target
            return {
              ...orig,
              supplier_sku: (l.supplier_sku || '').trim(),
              price: l.price,
              approval_status: orig.consolidated_po_id ? orig.approval_status : l.approval_status,
            };
          })
        : data.lines.map((l) => {
            const orig = existingRfq?.rfq_lines?.find((o) => o.id === l.id);
            if (!orig) return l;
            if (orig.consolidated_po_id) {
              return orig;
            }
            // Importer owns internal_sku & specs; preserve Supplier's supplier_sku unless switched to a different catalogue product
            const switchedCatalogueProduct = Boolean(l.product_id && l.product_id !== orig.product_id);
            return {
              ...l,
              supplier_sku: switchedCatalogueProduct ? l.supplier_sku : orig.supplier_sku || l.supplier_sku,
            };
          });

      const patch = isStaff
        ? {
            reference: data.reference,
            title: data.title,
            currency: data.currency,
            due: data.due,
            details: data.details,
            status: data.status,
            amount: amountStr,
            updated_at: now,
            rfq_lines: mergedLines,
          }
        : {
            status: data.status,
            amount: amountStr,
            details: data.details,
            updated_at: now,
            rfq_lines: mergedLines,
          };

      runAsync(async () => {
        await updateRecordInFirestore(data.id!, patch);
        if (!isStaff && activeProfile) {
          await createAlertInFirestore({
            id: `al-${Date.now()}`,
            record_id: data.id!,
            supplier_id: data.supplier_id,
            user_id: activeProfile.id,
            body: `${activeProfile.name} submitted unit price quotation on ${data.reference}`,
            seen: false,
            created_at: now,
          });
        }
        logActivity(
          'RFQ',
          data.id!,
          data.reference,
          isStaff ? 'RFQ_UPDATED' : 'SUPPLIER_QUOTED',
          isStaff
            ? `Updated ${data.reference} (${data.lines.length} lines).`
            : `Supplier submitted quotation on ${data.reference}.`,
          data.supplier_id,
        );
        notify(`Saved ${data.reference}.`);
      });
    } else {
      const id = `rec-rfq-${Date.now()}`;
      const newRec: SFRecord = {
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
      };
      runAsync(async () => {
        await createRecordInFirestore(newRec);
        logActivity(
          'RFQ',
          id,
          data.reference,
          'RFQ_CREATED',
          `Created ${data.reference} with ${data.lines.length} product line(s).`,
          data.supplier_id,
        );
        notify(`Created ${data.reference}.`);
      });
    }
    setActiveRFQ(null);
  };

  const handleApproveRFQLines = (
    rfqId: string,
    lineIds: string[],
    decision: 'Approved' | 'Rejected' | 'Negotiate',
    negotiationNote?: string,
    transferMode: RFQApprovalTransferMode = 'immediate',
  ) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const targetRfq = records.find((r) => r.id === rfqId);
    if (!targetRfq) return;

    const alreadyTransferredIds = getTransferredRfqLineIds(records);
    const requestedSet = new Set(lineIds);
    const eligibleIds = (targetRfq.rfq_lines || [])
      .filter(
        (l) =>
          requestedSet.has(l.id) &&
          !isRfqLineTransferred(l, alreadyTransferredIds) &&
          !inFlightRfqLineIdsRef.current.has(l.id),
      )
      .map((l) => l.id);

    if (eligibleIds.length === 0) {
      notify('Selected line(s) have already been transferred to a Purchase Order.');
      return;
    }

    const eligibleSet = new Set(eligibleIds);
    const updatedLines = (targetRfq.rfq_lines || []).map((l) =>
      eligibleSet.has(l.id)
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
    );

    runAsync(async () => {
      if (decision === 'Approved' && transferMode === 'hold') {
        const { status: nextRfqStatus, progress: nextRfqProgress } =
          computeNextRfqStatusAndProgress(targetRfq.status, updatedLines, alreadyTransferredIds);

        await updateRecordInFirestore(rfqId, {
          rfq_lines: updatedLines,
          status: nextRfqStatus,
          progress: nextRfqProgress,
          updated_at: now,
        });

        logActivity(
          'RFQ',
          rfqId,
          targetRfq.reference,
          'RFQ_APPROVED_FOR_CONSOLIDATION',
          `Approved ${eligibleIds.length} product line(s) on ${targetRfq.reference} and held for multi-RFQ consolidation.`,
          targetRfq.supplier_id,
        );
        notify(
          `Approved ${eligibleIds.length} item(s) on ${targetRfq.reference} and held for multi-RFQ consolidation. Use "Consolidate to PO" when ready.`,
        );
        return;
      }

      if (decision === 'Approved') {
        const linesToMove = updatedLines.filter(
          (l) =>
            eligibleSet.has(l.id) &&
            l.approval_status === 'Approved' &&
            !isRfqLineTransferred(l, alreadyTransferredIds),
        );

        linesToMove.forEach((l) => inFlightRfqLineIdsRef.current.add(l.id));
        try {
          let movedPoRef = '';
          let finalLines = updatedLines;

          if (linesToMove.length > 0) {
            // Reuse an existing Draft PO already started from this RFQ (same supplier & currency), or create a new PO straight away
            const existingDraftPo = records.find(
              (r) =>
                r.kind === 'PO' &&
                r.status === 'Draft' &&
                r.supplier_id === targetRfq.supplier_id &&
                r.currency === targetRfq.currency &&
                (r.po_lines || []).some((pl) => pl.source_rfq_id === targetRfq.id),
            );

            const targetPoId = existingDraftPo ? existingDraftPo.id : `rec-po-${Date.now()}`;
            const targetPoRef = existingDraftPo
              ? existingDraftPo.reference
              : `PO-2026-${Math.floor(120 + (Date.now() % 850))}`;
            movedPoRef = targetPoRef;

            const startLineNo = existingDraftPo ? (existingDraftPo.po_lines?.length || 0) + 1 : 1;
            const newPoLines: POLine[] = linesToMove.map((l, idx) => ({
              id: `pol-${Date.now()}-${idx + 1}`,
              po_id: targetPoId,
              line_no: startLineNo + idx,
              source_rfq_id: targetRfq.id,
              source_rfq_ref: targetRfq.reference,
              source_rfq_line_id: l.id,
              product_id: l.product_id,
              internal_sku: l.internal_sku,
              supplier_sku: l.supplier_sku,
              name: l.description,
              quantity: l.approved_qty || l.quantity,
              unit: l.unit,
              unit_price: l.price || l.target || '0.00',
              units_per_carton: l.units_per_carton || 1,
              carton_cbm: l.carton_cbm || '0.0000',
              carton_gross_kg: l.carton_gross_kg || '0.00',
              carton_net_kg: l.carton_net_kg || '0.00',
              supplier_confirmed: false,
              importer_confirmed: true,
              importer_confirmed_by: activeProfile.name,
              importer_confirmed_at: now,
            }));

            if (existingDraftPo) {
              const mergedPoLines = [...(existingDraftPo.po_lines || []), ...newPoLines];
              const summary = summarizePOLines(mergedPoLines);
              await updateRecordInFirestore(existingDraftPo.id, {
                po_lines: mergedPoLines,
                amount: formatPlainScaled(summary.totalAmountCents, 2),
                updated_at: now,
              });
            } else {
              const summary = summarizePOLines(newPoLines);
              const newPO: SFRecord = {
                id: targetPoId,
                kind: 'PO',
                reference: targetPoRef,
                title: targetRfq.title,
                supplier_id: targetRfq.supplier_id,
                status: 'Draft',
                currency: targetRfq.currency,
                progress: 10,
                amount: formatPlainScaled(summary.totalAmountCents, 2),
                incoterms: 'FOB',
                sf21_source: 'rfq-auto',
                details: `Automatically created from approved items on ${targetRfq.reference}.`,
                created_at: now,
                updated_at: now,
                po_lines: newPoLines,
              };
              await createRecordInFirestore(newPO);
            }

            const movedIds = new Set(linesToMove.map((l) => l.id));
            finalLines = updatedLines.map((l) =>
              movedIds.has(l.id) ? { ...l, consolidated_po_id: targetPoId } : l,
            );

            const newPrices: PriceHistoryEntry[] = newPoLines.map((l, i) => ({
              id: `ph-po-${Date.now()}-${i}`,
              product_id: l.product_id,
              internal_sku: l.internal_sku,
              supplier_sku: l.supplier_sku,
              supplier_id: targetRfq.supplier_id,
              currency: targetRfq.currency,
              unit_price: l.unit_price,
              source_type: 'PO',
              source_ref: targetPoRef,
              recorded_at: now,
            }));
            await createPriceHistoryBatch(newPrices);

            await createAlertInFirestore({
              id: `al-po-${Date.now()}`,
              record_id: targetPoId,
              supplier_id: targetRfq.supplier_id,
              user_id: activeProfile.id,
              body: `${targetRfq.reference}: ${linesToMove.length} approved item(s) moved straight to ${targetPoRef}`,
              seen: false,
              created_at: now,
            });

            logActivity(
              'PO',
              targetPoId,
              targetPoRef,
              'RFQ_APPROVED_TO_PO',
              `Approved ${linesToMove.length} line(s) from ${targetRfq.reference} and moved straight to ${targetPoRef}.`,
              targetRfq.supplier_id,
            );
          }

          const updatedTransferred = new Set(alreadyTransferredIds);
          linesToMove.forEach((l) => updatedTransferred.add(l.id));
          const { status: nextRfqStatus, progress: nextRfqProgress } =
            computeNextRfqStatusAndProgress(targetRfq.status, finalLines, updatedTransferred);

          await updateRecordInFirestore(rfqId, {
            rfq_lines: finalLines,
            status: nextRfqStatus,
            progress: nextRfqProgress,
            updated_at: now,
          });

          logActivity(
            'RFQ',
            rfqId,
            targetRfq.reference,
            'RFQ_LINES_APPROVED',
            movedPoRef
              ? `Approved ${eligibleIds.length} product line(s) on ${targetRfq.reference} and moved straight to ${movedPoRef}.`
              : `Approved ${eligibleIds.length} product line(s) on ${targetRfq.reference}.`,
            targetRfq.supplier_id,
          );
          notify(
            movedPoRef
              ? `Approved ${eligibleIds.length} item(s) and moved straight to Purchase Order ${movedPoRef}.`
              : `Approved ${eligibleIds.length} RFQ line(s).`,
          );
        } finally {
          linesToMove.forEach((l) => inFlightRfqLineIdsRef.current.delete(l.id));
        }
        return;
      }

      const { status: nextRfqStatus, progress: nextRfqProgress } =
        computeNextRfqStatusAndProgress(targetRfq.status, updatedLines, alreadyTransferredIds);
      await updateRecordInFirestore(rfqId, {
        rfq_lines: updatedLines,
        status: nextRfqStatus,
        progress: nextRfqProgress,
        updated_at: now,
      });
      if (decision === 'Negotiate') {
        await createAlertInFirestore({
          id: `al-neg-${Date.now()}`,
          record_id: rfqId,
          supplier_id: targetRfq.supplier_id,
          user_id: activeProfile.id,
          body: `${targetRfq.reference}: Importer marked ${eligibleIds.length} line(s) for Negotiation${
            negotiationNote ? ` (${negotiationNote})` : ''
          }`,
          seen: false,
          created_at: now,
        });
      }
      logActivity(
        'RFQ',
        rfqId,
        targetRfq.reference,
        `RFQ_LINES_${decision.toUpperCase()}`,
        `${decision} ${eligibleIds.length} product line(s) on ${targetRfq.reference}.`,
        targetRfq.supplier_id,
      );
      notify(`${decision} ${eligibleIds.length} RFQ line(s).`);
    });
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
    const { eligibleLines, skippedCount } = selectTransferableConsolidatedLines(
      records,
      payload,
      inFlightRfqLineIdsRef.current,
    );

    if (eligibleLines.length === 0) {
      notify(
        'No eligible lines could be consolidated — they may have already been transferred or belong to a different supplier/currency.',
      );
      return;
    }

    const now = new Date().toISOString();
    const poId = `rec-po-${Date.now()}`;
    const poLines: POLine[] = eligibleLines.map((l) => ({
      ...l,
      po_id: poId,
      supplier_confirmed: false,
      importer_confirmed: true,
      importer_confirmed_by: l.importer_confirmed_by || activeProfile?.name || 'Importer',
      importer_confirmed_at: l.importer_confirmed_at || now,
    }));
    const summary = summarizePOLines(poLines);
    const usedRfqLineIds = new Set(
      poLines.map((l) => l.source_rfq_line_id).filter((id): id is string => Boolean(id)),
    );
    const sourceRefs = [...new Set(poLines.map((l) => l.source_rfq_ref).filter(Boolean))];

    const newPO: SFRecord = {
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
    };

    const touchedRfqs = records.filter(
      (r) => r.kind === 'RFQ' && (r.rfq_lines || []).some((l) => usedRfqLineIds.has(l.id)),
    );
    const updatedTransferredIds = new Set(getTransferredRfqLineIds(records));
    usedRfqLineIds.forEach((id) => updatedTransferredIds.add(id));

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

    usedRfqLineIds.forEach((id) => inFlightRfqLineIdsRef.current.add(id));
    runAsync(async () => {
      try {
        await createRecordInFirestore(newPO);
        for (const rfq of touchedRfqs) {
          const nextLines = (rfq.rfq_lines || []).map((l) =>
            usedRfqLineIds.has(l.id) ? { ...l, consolidated_po_id: poId } : l,
          );
          const { status: nextStatus, progress: nextProgress } =
            computeNextRfqStatusAndProgress(rfq.status, nextLines, updatedTransferredIds);
          await updateRecordInFirestore(rfq.id, {
            rfq_lines: nextLines,
            status: nextStatus,
            progress: nextProgress,
            updated_at: now,
          });
        }
        await createPriceHistoryBatch(newPrices);
        if (activeProfile) {
          await createAlertInFirestore({
            id: `al-po-${Date.now()}`,
            record_id: poId,
            supplier_id: payload.supplier_id,
            user_id: activeProfile.id,
            body: `Consolidated ${poLines.length} approved line(s) from ${sourceRefs.join(', ')} into ${payload.reference}`,
            seen: false,
            created_at: now,
          });
        }
        logActivity(
          'PO',
          poId,
          payload.reference,
          'MULTI_RFQ_CONSOLIDATED',
          `Created ${payload.reference} (${poLines.length} lines from ${sourceRefs.join(', ')}) totaling ${moneyText(
            summary.totalAmountCents,
            payload.currency,
          )}.`,
          payload.supplier_id,
        );
        setShowConsolidator(false);
        setActivePOId(poId);
        notify(
          skippedCount > 0
            ? `Created ${payload.reference} from ${sourceRefs.length} RFQ(s) (${skippedCount} already-transferred/mismatched line(s) skipped).`
            : `Created ${payload.reference} from ${sourceRefs.length} RFQ(s).`,
        );
      } finally {
        usedRfqLineIds.forEach((id) => inFlightRfqLineIdsRef.current.delete(id));
      }
    });
  };

  const handleUpdatePOLines = (poId: string, updatedLines: POLine[], summaryDesc: string) => {
    const now = new Date().toISOString();
    const summary = summarizePOLines(updatedLines);
    const po = records.find((r) => r.id === poId);
    const nextStatus = po ? resolvePOStatusOnLineChange(po.status, updatedLines) : undefined;
    const promotedToConfirmed = Boolean(po && nextStatus && nextStatus !== po.status && nextStatus === 'Confirmed');
    runAsync(async () => {
      const patch: Record<string, unknown> = {
        amount: formatPlainScaled(summary.totalAmountCents, 2),
        updated_at: now,
        po_lines: updatedLines,
      };
      if (promotedToConfirmed) {
        patch.status = 'Confirmed';
      }
      await updateRecordInFirestore(poId, patch);
      logActivity(
        'PO',
        poId,
        po?.reference || poId,
        promotedToConfirmed ? 'PO_STATUS_CONFIRMED' : 'PO_LINES_UPDATED',
        promotedToConfirmed
          ? `${summaryDesc} — all lines confirmed by both parties; status updated to Confirmed.`
          : summaryDesc,
        po?.supplier_id,
      );
    });
  };

  const handleConfirmPOLines = (poId: string, lineIds: string[], party: 'supplier' | 'importer', confirmed: boolean) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const po = records.find((r) => r.id === poId);
    if (!po) return;
    const nextLines = (po.po_lines || []).map((l) => {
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
    });

    const nextStatus = resolvePOStatusOnLineChange(po.status, nextLines);
    const promotedToConfirmed = nextStatus !== po.status && nextStatus === 'Confirmed';

    runAsync(async () => {
      const patch: Record<string, unknown> = {
        po_lines: nextLines,
        updated_at: now,
      };
      if (promotedToConfirmed) {
        patch.status = 'Confirmed';
      }
      await updateRecordInFirestore(poId, patch);
      if (promotedToConfirmed) {
        await createAlertInFirestore({
          id: `al-po-conf-${Date.now()}`,
          record_id: poId,
          supplier_id: po.supplier_id,
          user_id: activeProfile.id,
          body: `${po.reference} is now Confirmed — both importer and supplier confirmed all ${nextLines.length} line(s).`,
          seen: false,
          created_at: now,
        });
      }
      logActivity(
        'PO',
        poId,
        po.reference,
        promotedToConfirmed ? 'PO_STATUS_CONFIRMED' : `${party.toUpperCase()}_LINE_CONFIRM`,
        promotedToConfirmed
          ? `${confirmed ? 'Confirmed' : 'Unconfirmed'} ${lineIds.length} ${party} line(s) on ${po.reference}. All lines confirmed by both importer and supplier — status saved as Confirmed.`
          : `${confirmed ? 'Confirmed' : 'Unconfirmed'} ${lineIds.length} ${party} line(s) on ${po.reference}.`,
        po.supplier_id,
      );
      notify(
        promotedToConfirmed
          ? `${po.reference} is now Confirmed (both importer and supplier confirmed all lines).`
          : `${confirmed ? 'Confirmed' : 'Updated'} ${lineIds.length} line(s).`,
      );
    });
  };

  const handleAddAllocation = (alloc: Omit<ShipmentAllocation, 'id' | 'created_at' | 'created_by'>) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const id = `alloc-${Date.now()}`;
    const shp = records.find((r) => r.id === alloc.shipment_id);
    const po = records.find((r) => r.id === alloc.po_id);
    const supId = alloc.supplier_id || shp?.supplier_id || po?.supplier_id || activeProfile.supplier_id || '';
    if (!supId) return;

    runAsync(async () => {
      await createAllocationInFirestore({
        ...alloc,
        id,
        supplier_id: supId,
        created_by: activeProfile.name,
        created_at: now,
      });
      logActivity(
        'Shipment',
        alloc.shipment_id,
        shp?.reference || alloc.shipment_id,
        alloc.freight_mode === 'Air Freight' ? 'AIR_FREIGHT_ALLOCATED' : 'CONTAINER_ALLOCATED',
        `Allocated ${alloc.allocated_qty} units (${alloc.cartons} ctns, ${alloc.cbm} CBM, ${alloc.gross_kg} kg) to ${
          alloc.freight_mode || 'Container'
        }.`,
        supId,
      );
      notify('Partial shipment freight allocation saved.');
    });
  };

  const handleDeleteAllocation = (allocationId: string) => {
    if (!activeProfile || !isImporterAdmin) return;
    const alloc = allocations.find((a) => a.id === allocationId);
    if (!alloc) return;
    const shp = records.find((r) => r.id === alloc.shipment_id);
    const po = records.find((r) => r.id === alloc.po_id);
    runAsync(async () => {
      await deleteAllocationInFirestore(allocationId);
      logActivity(
        'Shipment',
        alloc.shipment_id,
        shp?.reference || alloc.shipment_id,
        'ALLOCATION_REMOVED',
        `Removed freight allocation of ${alloc.allocated_qty} unit(s) from ${shp?.reference || alloc.shipment_id} (released back to ${po?.reference || alloc.po_id}).`,
        alloc.supplier_id || shp?.supplier_id || po?.supplier_id,
      );
      notify(`Removed allocation from ${shp?.reference || 'shipment'} — items are now available to consolidate again.`);
    });
  };

  const handleAddContainer = (container: Omit<ContainerRecord, 'id'>) => {
    const id = `cnt-${Date.now()}`;
    const shp = records.find((r) => r.id === container.shipment_id);
    if (!shp) return;
    const nextContainers = [...(shp.containers || []), { ...container, id }];
    runAsync(async () => {
      await updateRecordInFirestore(container.shipment_id, {
        containers: nextContainers,
        updated_at: new Date().toISOString(),
      });
      notify(`Added container ${container.container_no}.`);
    });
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
    runAsync(async () => {
      await updateRecordInFirestore(shipmentId, {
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
      });
      logActivity(
        'Shipment',
        shipmentId,
        shp?.reference || shipmentId,
        patch.freight_mode === 'Air Freight' ? 'AIR_TRACKING_UPDATED' : 'VESSEL_ETA_UPDATED',
        patch.freight_mode === 'Air Freight'
          ? `Updated Air Freight ${shp?.reference}: Carrier ${patch.carrier_name || 'TBD'}, Tracking/AWB ${
              patch.tracking_number || 'TBD'
            }, Flight ${patch.flight_number || '—'}, ETA ${patch.eta || 'TBD'}, Status ${patch.status}.`
          : `Updated Sea Shipment ${shp?.reference}: Vessel ${patch.vessel || 'TBD'}, ETA ${patch.eta || 'TBD'}, Status ${
              patch.status
            }.`,
        shp?.supplier_id,
      );
      notify(
        patch.freight_mode === 'Air Freight'
          ? 'Updated Air Freight carrier & tracking details.'
          : 'Updated Sea Container vessel, IMO/MMSI & ETA.',
      );
    });
  };

  const handleConsolidatePOItemsToFreight = (payload: FreightConsolidationPayload) => {
    if (!activeProfile) return;
    const effectiveSupplierId =
      !isStaff && activeProfile.supplier_id ? activeProfile.supplier_id : payload.supplier_id;
    if (!effectiveSupplierId) {
      notify('Unable to create booking: supplier company is missing.');
      return;
    }
    const now = new Date().toISOString();
    const isAir = payload.freight_mode === 'Air Freight';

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
    let newShipmentRecord: SFRecord | null = null;

    if (payload.target_mode === 'new' && payload.new_shipment) {
      targetShipmentId = `rec-shp-${Date.now()}`;
      targetRef =
        (payload.new_shipment.reference || '').trim() ||
        `SHP-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`;
      const cleanTitle =
        (payload.new_shipment.title || '').trim() ||
        `New ${payload.freight_mode} Booking — ${targetRef}`;
      const newContainerId = !isAir ? `cnt-${Date.now()}` : null;
      targetContainerId = newContainerId;

      const newContainers: ContainerRecord[] = !isAir
        ? [
            {
              id: newContainerId!,
              shipment_id: targetShipmentId,
              container_no: (payload.new_shipment.container_no || '').trim() || 'TBD-CNT-001',
              size: payload.new_shipment.container_size || '40HQ',
              max_cbm: 67.5,
              max_kg: 26500,
            },
          ]
        : [];

      const firstPoId = payload.items[0]?.po_id || null;
      const detailsText =
        payload.items.length > 0
          ? `Booked ${payload.freight_mode} with ${payload.items.length} PO line(s): ${cargoSummary.totalUnits} units, ${cargoSummary.totalCartons} cartons, ${cargoSummary.grossKgText} kg GW, ${cargoSummary.cbmText} CBM.`
          : `New ${payload.freight_mode} booking created by ${activeProfile.name}. Ready for importer PO item consolidation.`;
      newShipmentRecord = {
        id: targetShipmentId,
        kind: 'Shipment',
        reference: targetRef,
        title: cleanTitle,
        supplier_id: effectiveSupplierId,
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
        details: detailsText,
        created_at: now,
        updated_at: now,
      };
    } else {
      const existing = records.find((r) => r.id === targetShipmentId);
      targetRef = existing?.reference || targetShipmentId;
      if (isAir) targetContainerId = null;
    }

    const createdAllocs: Array<ShipmentAllocation & { supplier_id: string }> = payload.items.map((item, idx) => ({
      id: `alloc-${Date.now()}-${idx}`,
      shipment_id: targetShipmentId,
      supplier_id: effectiveSupplierId,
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

    runAsync(async () => {
      await consolidateFreightBatchInFirestore(newShipmentRecord, createdAllocs);
      if (payload.source_quote_id && newShipmentRecord) {
        await updateFreightQuoteInFirestore(payload.source_quote_id, {
          booked_shipment_id: targetShipmentId,
          updated_at: now,
        });
      }
      if (newShipmentRecord) {
        await createAlertInFirestore({
          id: `al-shp-book-${Date.now()}`,
          record_id: targetShipmentId,
          supplier_id: effectiveSupplierId,
          user_id: activeProfile.id,
          body: `New ${payload.freight_mode} booking ${targetRef} created by ${activeProfile.name}${
            payload.items.length === 0 ? ' — ready for importer item consolidation' : ''
          }.`,
          seen: false,
          created_at: now,
        });
      }
      logActivity(
        'Shipment',
        targetShipmentId,
        targetRef,
        newShipmentRecord && payload.items.length === 0
          ? 'SHIPMENT_BOOKING_CREATED'
          : isAir
          ? 'PO_CONSOLIDATED_TO_AIR_FREIGHT'
          : 'PO_CONSOLIDATED_TO_CONTAINER',
        payload.items.length > 0
          ? `Moved ${payload.items.length} PO line(s) to ${payload.freight_mode} ${targetRef} (${cargoSummary.totalUnits} units, ${cargoSummary.totalCartons} ctns, ${cargoSummary.grossKgText} kg GW / ${cargoSummary.netKgText} kg NW, ${cargoSummary.cbmText} CBM${
              isAir ? `, Chargeable ${cargoSummary.chargeableKgText} kg` : ''
            }).`
          : `Created new ${payload.freight_mode} booking ${targetRef} (${payload.new_shipment?.pol || 'Origin'} → ${payload.new_shipment?.pod || 'Destination'}).`,
        effectiveSupplierId,
      );
      setFreightConsolidatorConfig(null);
      setActivePOId(null);
      setShipmentsTab('shipments');
      setPage('Shipments');
      setActiveShipmentId(targetShipmentId);
      notify(
        payload.items.length > 0
          ? `Consolidated ${payload.items.length} PO item(s) into ${payload.freight_mode} ${targetRef}: ${cargoSummary.totalUnits} units · ${cargoSummary.totalCartons} ctns · ${cargoSummary.grossKgText} kg · ${cargoSummary.cbmText} CBM.`
          : `Created new ${payload.freight_mode} booking ${targetRef}. The importer can now consolidate PO items into it.`,
      );
    });
  };

  const handleCreateFreightQuote = (payload: FreightQuoteSubmitPayload) => {
    if (!activeProfile || isStaff || !activeProfile.supplier_id) return;
    const now = new Date().toISOString();
    const id = `fq-${Date.now()}`;
    const newQuote: FreightQuote = {
      id,
      quote_ref: payload.quote_ref,
      supplier_id: activeProfile.supplier_id,
      freight_mode: payload.freight_mode,
      container_size: payload.container_size,
      carrier_name: payload.carrier_name,
      pol: payload.pol,
      pod: payload.pod,
      currency: payload.currency,
      quoted_price: payload.quoted_price,
      sailing_days: payload.sailing_days,
      eta: payload.eta || undefined,
      valid_until: payload.valid_until || undefined,
      linked_po_id: payload.linked_po_id,
      notes: payload.notes || undefined,
      status: 'Quoted',
      quoted_by: activeProfile.name,
      quoted_at: now,
      updated_at: now,
    };

    runAsync(async () => {
      await createFreightQuoteInFirestore(newQuote);
      await createAlertInFirestore({
        id: `al-fq-${Date.now()}`,
        record_id: id,
        supplier_id: newQuote.supplier_id,
        user_id: activeProfile.id,
        body: `New Freight Quote ${newQuote.quote_ref} (${
          newQuote.freight_mode === 'Container' ? newQuote.container_size || 'Container' : 'Air Freight'
        }): ${newQuote.currency} ${newQuote.quoted_price} · ${newQuote.pol} → ${newQuote.pod}`,
        seen: false,
        created_at: now,
      });
      logActivity(
        'Shipment',
        id,
        newQuote.quote_ref,
        'FREIGHT_QUOTE_SUBMITTED',
        `Submitted ${newQuote.freight_mode} booking quote ${newQuote.quote_ref} (${
          newQuote.container_size || newQuote.freight_mode
        }) at ${newQuote.currency} ${newQuote.quoted_price}${
          newQuote.sailing_days !== null && newQuote.sailing_days !== undefined
            ? ` · ${newQuote.sailing_days} days`
            : ''
        }${newQuote.eta ? ` · ETA ${newQuote.eta}` : ''}.`,
        newQuote.supplier_id,
      );
      notify(`Submitted freight quote ${newQuote.quote_ref} to importer.`);
    });
  };

  const handleReviseFreightQuote = (quoteId: string, payload: FreightQuoteSubmitPayload) => {
    if (!activeProfile || isStaff) return;
    const existingQuote = freightQuotes.find((q) => q.id === quoteId);
    if (!existingQuote) return;
    const now = new Date().toISOString();

    runAsync(async () => {
      await updateFreightQuoteInFirestore(quoteId, {
        freight_mode: payload.freight_mode,
        container_size: payload.container_size || null,
        carrier_name: payload.carrier_name.slice(0, 140),
        pol: payload.pol.slice(0, 120),
        pod: payload.pod.slice(0, 120),
        currency: payload.currency,
        quoted_price: payload.quoted_price.slice(0, 32),
        sailing_days: payload.sailing_days,
        eta: payload.eta ? payload.eta.slice(0, 40) : '',
        valid_until: payload.valid_until ? payload.valid_until.slice(0, 40) : '',
        linked_po_id: payload.linked_po_id || null,
        notes: payload.notes ? payload.notes.slice(0, 1500) : '',
        status: 'Quoted',
        quoted_by: activeProfile.name.slice(0, 120),
        quoted_at: now,
        updated_at: now,
      });
      await createAlertInFirestore({
        id: `al-fq-rev-${Date.now()}`,
        record_id: quoteId,
        supplier_id: existingQuote.supplier_id,
        user_id: activeProfile.id,
        body: `Revised Freight Quote ${existingQuote.quote_ref}: ${payload.currency} ${payload.quoted_price} (${
          payload.container_size || payload.freight_mode
        })`,
        seen: false,
        created_at: now,
      });
      logActivity(
        'Shipment',
        quoteId,
        existingQuote.quote_ref,
        'FREIGHT_QUOTE_REVISED',
        `Supplier revised freight quote ${existingQuote.quote_ref} to ${payload.currency} ${payload.quoted_price}.`,
        existingQuote.supplier_id,
      );
      notify(`Revised quote ${existingQuote.quote_ref} sent to importer.`);
    });
  };

  const handleReviewFreightQuote = (
    quoteId: string,
    decision: 'Accepted' | 'Negotiating' | 'Declined',
    options?: { counter_offer_price?: string; negotiation_note?: string },
  ) => {
    if (!activeProfile || !isStaff) return;
    const existingQuote = freightQuotes.find((q) => q.id === quoteId);
    if (!existingQuote) return;
    const now = new Date().toISOString();

    const patch: Record<string, unknown> = {
      status: decision,
      reviewed_by: activeProfile.name.slice(0, 120),
      reviewed_at: now,
      updated_at: now,
    };
    if (options?.counter_offer_price !== undefined) {
      patch.counter_offer_price = options.counter_offer_price.slice(0, 32);
    }
    if (options?.negotiation_note !== undefined) {
      patch.negotiation_note = options.negotiation_note.slice(0, 1000);
    }

    runAsync(async () => {
      await updateFreightQuoteInFirestore(quoteId, patch);
      await createAlertInFirestore({
        id: `al-fq-revw-${Date.now()}`,
        record_id: quoteId,
        supplier_id: existingQuote.supplier_id,
        user_id: activeProfile.id,
        body:
          decision === 'Accepted'
            ? `Freight Quote ${existingQuote.quote_ref} ACCEPTED by ${activeProfile.name}. You may proceed with New Shipment Booking.`
            : decision === 'Negotiating'
            ? `Freight Quote ${existingQuote.quote_ref} Negotiation requested${
                options?.counter_offer_price
                  ? ` (Target: ${existingQuote.currency} ${options.counter_offer_price})`
                  : ''
              }: ${options?.negotiation_note || 'Please revise pricing/schedule.'}`
            : `Freight Quote ${existingQuote.quote_ref} declined by ${activeProfile.name}.`,
        seen: false,
        created_at: now,
      });
      logActivity(
        'Shipment',
        quoteId,
        existingQuote.quote_ref,
        `FREIGHT_QUOTE_${decision.toUpperCase()}`,
        decision === 'Accepted'
          ? `Importer accepted freight quote ${existingQuote.quote_ref} (${existingQuote.currency} ${existingQuote.quoted_price}).`
          : decision === 'Negotiating'
          ? `Importer requested negotiation on freight quote ${existingQuote.quote_ref}${
              options?.counter_offer_price
                ? ` — target ${existingQuote.currency} ${options.counter_offer_price}`
                : ''
            }.`
          : `Importer declined freight quote ${existingQuote.quote_ref}.`,
        existingQuote.supplier_id,
      );
      notify(
        decision === 'Accepted'
          ? `Accepted freight quote ${existingQuote.quote_ref}. Supplier has been notified to book the shipment.`
          : decision === 'Negotiating'
          ? `Sent negotiation request on ${existingQuote.quote_ref} to supplier.`
          : `Declined freight quote ${existingQuote.quote_ref}.`,
      );
    });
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

    await updateRecordInFirestore(shipment.id, {
      draft_bl_number: result.blNumber,
      draft_bl_generated_at: now,
      updated_at: now,
    });

    const oldAutoDocs = customDocs.filter(
      (d) => d.record_id === shipment.id && d.doc_category === 'Draft Bill of Lading' && d.auto_generated,
    );
    for (const oldDoc of oldAutoDocs) {
      await deleteCustomDocInFirestore(oldDoc.id);
    }

    await createCustomDocInFirestore({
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
    });

    logActivity(
      'Document',
      shipment.id,
      shipment.reference,
      'DRAFT_EXCEL_BL_GENERATED',
      `Auto-generated Draft Excel Bill of Lading (${result.filename}) after both-party container confirmation.`,
      shipment.supplier_id,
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
    const existingShp = records.find((r) => r.id === shipmentId);
    if (!existingShp) return;

    const patch =
      party === 'importer'
        ? {
            importer_confirmed: confirmed,
            importer_confirmed_by: confirmed ? activeProfile.name : '',
            importer_confirmed_at: confirmed ? now : '',
            updated_at: now,
          }
        : {
            supplier_confirmed: confirmed,
            supplier_confirmed_by: confirmed ? activeProfile.name : '',
            supplier_confirmed_at: confirmed ? now : '',
            updated_at: now,
          };

    const nextShp: SFRecord = { ...existingShp, ...patch };

    runAsync(async () => {
      await updateRecordInFirestore(shipmentId, patch);
      logActivity(
        'Shipment',
        shipmentId,
        existingShp.reference,
        `${party.toUpperCase()}_CONTAINER_CONFIRM`,
        `${confirmed ? 'Confirmed' : 'Revoked'} ${party} container details on ${existingShp.reference}.`,
        existingShp.supplier_id,
      );
      if (nextShp.importer_confirmed && nextShp.supplier_confirmed) {
        await registerDraftBLForShipment(nextShp);
        await createAlertInFirestore({
          id: `al-bl-${Date.now()}`,
          record_id: shipmentId,
          supplier_id: existingShp.supplier_id,
          user_id: activeProfile.id,
          body: `Both parties confirmed ${existingShp.reference} — Draft Excel Bill of Lading (.xlsx) generated in Custom Docs`,
          seen: false,
          created_at: now,
        });
        notify(`Both parties confirmed ${existingShp.reference}. Draft Excel B/L generated in Custom Docs!`);
      } else {
        notify(`${party === 'importer' ? 'Importer' : 'Supplier'} container confirmation updated.`);
      }
    });
  };

  const handleUploadCustomDoc = (
    docInput: Omit<CustomDocument, 'id' | 'uploaded_by' | 'uploaded_role' | 'uploaded_at' | 'review_status'>,
  ) => {
    if (!activeProfile || isStaff) {
      notify('Custom documents can only be uploaded from the Supplier Portal.');
      return;
    }
    const now = new Date().toISOString();
    const rec = records.find((r) => r.id === docInput.record_id);
    const entry: CustomDocument = {
      ...docInput,
      id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      uploaded_by: activeProfile.name,
      uploaded_role: ROLE_NAMES[activeProfile.team_role],
      uploaded_at: now,
      review_status: 'Uploaded',
    };

    runAsync(async () => {
      await createCustomDocInFirestore(entry);
      await createAlertInFirestore({
        id: `al-doc-${Date.now()}`,
        record_id: docInput.record_id,
        supplier_id: docInput.supplier_id,
        user_id: activeProfile.id,
        body: `${activeProfile.name} uploaded ${docInput.doc_category} (${docInput.filename}) for ${
          rec?.reference || docInput.record_id
        }`,
        seen: false,
        created_at: now,
      });
      logActivity(
        'Document',
        docInput.record_id,
        rec?.reference || docInput.record_id,
        'CUSTOM_DOC_UPLOADED',
        `Uploaded ${docInput.doc_category} (${docInput.filename}).`,
        docInput.supplier_id,
      );
      notify(`Uploaded ${docInput.doc_category}.`);
    });
  };

  const handleReviewCustomDoc = (docId: string, status: CustomDocument['review_status'], notes?: string) => {
    if (!activeProfile) return;
    const targetDoc = customDocs.find((d) => d.id === docId);
    const cleanedNote = notes?.trim() || '';
    const nextNotes =
      status === 'Corrections Requested'
        ? cleanedNote
        : status === 'Approved'
        ? ''
        : targetDoc?.review_notes || '';

    runAsync(async () => {
      await updateCustomDocReviewInFirestore(docId, status, nextNotes);
      if (targetDoc) {
        const detailText =
          status === 'Corrections Requested' && cleanedNote
            ? `Requested correction on ${targetDoc.filename}: ${cleanedNote}`
            : `Marked ${targetDoc.filename} as ${status}.`;
        logActivity(
          'Document',
          targetDoc.record_id,
          targetDoc.filename,
          'CUSTOM_DOC_REVIEWED',
          detailText,
          targetDoc.supplier_id,
        );
        if (status === 'Corrections Requested' && cleanedNote) {
          await createAlertInFirestore({
            id: `al-docfix-${Date.now()}`,
            record_id: targetDoc.record_id,
            supplier_id: targetDoc.supplier_id,
            user_id: activeProfile.id,
            body: `Correction needed on ${targetDoc.doc_category} (${targetDoc.filename}): ${cleanedNote}`,
            seen: false,
            created_at: new Date().toISOString(),
          });
        }
        notify(detailText);
      }
    });
  };

  const handleReuploadCustomDoc = (
    docId: string,
    payload: {
      doc_title: string;
      filename: string;
      mime_type: string;
      size_bytes: number;
      data_url?: string;
      fixNote?: string;
    },
  ) => {
    if (!activeProfile || isStaff) {
      notify('Only the supplier can upload a corrected version of this document.');
      return;
    }
    const targetDoc = customDocs.find((d) => d.id === docId);
    if (!targetDoc) return;
    const now = new Date().toISOString();
    const rec = records.find((r) => r.id === targetDoc.record_id);

    runAsync(async () => {
      await reuploadCustomDocInFirestore(docId, {
        doc_title: payload.doc_title,
        filename: payload.filename,
        mime_type: payload.mime_type,
        size_bytes: payload.size_bytes,
        data_url: payload.data_url,
        uploaded_by: activeProfile.name,
        uploaded_role: ROLE_NAMES[activeProfile.team_role],
        uploaded_at: now,
      });
      await createAlertInFirestore({
        id: `al-docfix-resub-${Date.now()}`,
        record_id: targetDoc.record_id,
        supplier_id: targetDoc.supplier_id,
        user_id: activeProfile.id,
        body: `${activeProfile.name} uploaded corrected ${targetDoc.doc_category} (${payload.filename}) for ${
          rec?.reference || targetDoc.record_id
        }${payload.fixNote ? ` — ${payload.fixNote}` : ''}`,
        seen: false,
        created_at: now,
      });
      logActivity(
        'Document',
        targetDoc.record_id,
        rec?.reference || targetDoc.record_id,
        'CUSTOM_DOC_CORRECTED',
        `Supplier re-uploaded corrected ${targetDoc.doc_category} (${payload.filename})${
          payload.fixNote ? `: ${payload.fixNote}` : '.'
        }`,
        targetDoc.supplier_id,
      );
      notify(`Corrected ${targetDoc.doc_category} uploaded and submitted for importer approval.`);
    });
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
    if (!isImporterAdmin && !has('claims')) {
      notify('Your account does not have the "Manage or respond to claims" permission. Ask the importer administrator to enable it in Team & Roles.');
      return;
    }
    const targetSupplierId = isStaff ? payload.supplier_id : activeProfile.supplier_id || '';
    if (!targetSupplierId) {
      notify('A valid supplier account is required to raise a claim ticket.');
      return;
    }
    const now = new Date().toISOString();
    const id = `rec-clm-${Date.now()}`;
    const newClaim: SFRecord = {
      id,
      kind: 'Claim',
      reference: payload.reference.trim().slice(0, 120),
      title: payload.title.trim().slice(0, 240),
      supplier_id: targetSupplierId,
      status: 'Open',
      currency: payload.currency,
      progress: 15,
      amount: String(payload.amount || '0.00').trim().slice(0, 32) || '0.00',
      sf21_purchase_order: payload.linked_record_id || null,
      claim_category: payload.claim_category.trim().slice(0, 80),
      priority: payload.priority,
      claim_attachments: payload.attachments,
      details: payload.details.trim().slice(0, 4000),
      created_at: now,
      updated_at: now,
    };

    runAsync(async () => {
      await createRecordInFirestore(newClaim);
      await createAlertInFirestore({
        id: `al-clm-${Date.now()}`,
        record_id: id,
        supplier_id: targetSupplierId,
        user_id: activeProfile.id,
        body: `New Claim Ticket ${newClaim.reference} (${payload.priority}): ${newClaim.title}`,
        seen: false,
        created_at: now,
      });
      logActivity(
        'Claim',
        id,
        newClaim.reference,
        'CLAIM_TICKET_RAISED',
        `Raised claim ticket ${newClaim.reference} (${newClaim.claim_category}) with ${payload.attachments.length} attachment(s).`,
        targetSupplierId,
      );
      notify(`Raised claim ticket ${newClaim.reference}.`);
    });
  };

  const handleSendClaimMessage = (claimId: string, body: string, attachments: MediaAttachment[]) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const rec = records.find((r) => r.id === claimId);
    const supId = rec?.supplier_id || activeProfile.supplier_id || '';
    if (!supId) return;

    runAsync(async () => {
      await createMessageInFirestore({
        id: `msg-${Date.now()}`,
        record_id: claimId,
        supplier_id: supId,
        author_id: activeProfile.id,
        author_name: activeProfile.name,
        body,
        attachments,
        created_at: now,
      });
      await createAlertInFirestore({
        id: `al-clm-msg-${Date.now()}`,
        record_id: claimId,
        supplier_id: supId,
        user_id: activeProfile.id,
        body: `Claim ${rec?.reference || ''} reply from ${activeProfile.name}: "${body.slice(0, 50)}"`,
        seen: false,
        created_at: now,
      });
      logActivity(
        'Claim',
        claimId,
        rec?.reference || claimId,
        'CLAIM_MESSAGE_SENT',
        `Posted claim message with ${attachments.length} image/video attachment(s).`,
        supId,
      );
      notify('Claim reply posted.');
    });
  };

  const handleUpdateClaimStatus = (claimId: string, status: string) => {
    const now = new Date().toISOString();
    const rec = records.find((r) => r.id === claimId);
    if (!rec || !activeProfile) return;
    if (!isStaff) {
      if (rec.status === 'Closed' || rec.status === 'Resolved') {
        notify('This claim case is already closed and cannot be modified by the supplier.');
        return;
      }
      if (status === 'Closed' || status === 'Resolved') {
        notify('Only the importer can close or resolve a claim ticket.');
        return;
      }
      if (!has('claims')) {
        notify('Your account does not have permission to update claims.');
        return;
      }
    } else if (!isImporterAdmin && !has('claims')) {
      notify('Your account does not have permission to update claim statuses.');
      return;
    }
    if ((status === 'Closed' || status === 'Resolved') && !rec?.claim_outcome) {
      notify('Cannot close claim yet — waiting for the supplier to record the final outcome (Credit Added, Replacement Issued, or Declined).');
      return;
    }
    const nextProgress = status === 'Resolved' || status === 'Closed' ? 100 : rec?.progress ?? 25;

    runAsync(async () => {
      await updateRecordInFirestore(claimId, { status, progress: nextProgress, updated_at: now });
      logActivity(
        'Claim',
        claimId,
        rec?.reference || claimId,
        'CLAIM_STATUS_UPDATED',
        `Updated claim status to ${status}.`,
        rec?.supplier_id,
      );
      notify(
        status === 'Closed' || status === 'Resolved'
          ? `Claim ${rec?.reference || ''} ${status.toLowerCase()} with outcome "${rec?.claim_outcome}" and moved to Closed Cases.`
          : `Claim status updated to ${status}.`,
      );
    });
  };

  const handleRecordClaimOutcome = (
    claimId: string,
    payload: {
      outcome: ClaimOutcome;
      outcome_amount?: string;
      outcome_ref?: string;
      outcome_notes?: string;
    },
  ) => {
    if (!activeProfile || isStaff) {
      notify('Only the supplier can record the final claim outcome.');
      return;
    }
    if (!has('claims')) {
      notify('Your account does not have the "Manage or respond to claims" permission. Ask the importer administrator to enable it in Team & Roles.');
      return;
    }
    const now = new Date().toISOString();
    const rec = records.find((r) => r.id === claimId);
    if (!rec) return;
    if (rec.supplier_id !== activeProfile.supplier_id) {
      notify('You can only record outcomes on claims assigned to your supplier account.');
      return;
    }
    if (rec.status === 'Closed' || rec.status === 'Resolved') {
      notify('This claim case is already closed and its outcome can no longer be edited.');
      return;
    }

    const cleanedValue =
      payload.outcome === 'Declined'
        ? ''
        : payload.outcome_amount
        ? String(payload.outcome_amount).trim().slice(0, 32)
        : '';

    const outcomeValueLabel =
      payload.outcome === 'Replacement Issued' && cleanedValue
        ? ` (${Number(cleanedValue).toLocaleString()} unit${Number(cleanedValue) === 1 ? '' : 's'})`
        : payload.outcome === 'Credit Added' && cleanedValue
        ? ` (${rec.currency} ${cleanedValue})`
        : '';

    const patch: Record<string, unknown> = {
      status: 'Supplier Responded',
      progress: Math.max(rec.progress ?? 25, 75),
      claim_outcome: payload.outcome,
      claim_outcome_amount: cleanedValue,
      claim_outcome_ref: payload.outcome_ref ? payload.outcome_ref.trim().slice(0, 120) : '',
      claim_outcome_notes: payload.outcome_notes ? payload.outcome_notes.trim().slice(0, 2000) : '',
      claim_outcome_by: activeProfile.name.slice(0, 120),
      claim_outcome_at: now,
      updated_at: now,
    };

    runAsync(async () => {
      await updateRecordInFirestore(claimId, patch);
      await createAlertInFirestore({
        id: `al-clm-out-${Date.now()}`,
        record_id: claimId,
        supplier_id: rec.supplier_id,
        user_id: activeProfile.id,
        body: `Claim ${rec.reference}: Supplier recorded final outcome "${payload.outcome}"${outcomeValueLabel}`,
        seen: false,
        created_at: now,
      });
      logActivity(
        'Claim',
        claimId,
        rec.reference,
        'CLAIM_OUTCOME_RECORDED',
        `Supplier recorded final claim outcome "${payload.outcome}"${outcomeValueLabel}${
          payload.outcome_ref ? ` · Ref: ${payload.outcome_ref}` : ''
        }.`,
        rec.supplier_id,
      );
      notify(`Submitted final outcome "${payload.outcome}"${outcomeValueLabel} on ${rec.reference}.`);
    });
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

    runAsync(async () => {
      if (payload.create_new_record || !targetRecordId) {
        targetRecordId = `rec-pay-${Date.now()}`;
        targetRef = payload.new_reference || `PAY-2026-${Math.floor(70 + Math.random() * 25)}`;
        const totalAmt = Number(payload.total_due_amount || payload.amount || 0);
        const paidAmt = Number(payload.amount || 0);
        const status = paidAmt >= totalAmt && totalAmt > 0 ? 'Paid' : paidAmt > 0 ? 'Part Paid' : 'Due';

        await createRecordInFirestore({
          id: targetRecordId,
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
        });
      } else {
        const parent = records.find((r) => r.id === targetRecordId);
        const existingSum = paymentInstallments
          .filter((i) => i.payment_record_id === targetRecordId)
          .reduce((s, i) => s + Number(i.amount || 0), 0);
        const newSum = existingSum + Number(payload.amount || 0);
        const total = Number(parent?.amount || newSum);
        const nextStatus = newSum >= total ? 'Paid' : 'Part Paid';
        const nextProg = total > 0 ? Math.min(100, Math.round((newSum / total) * 100)) : 100;
        await updateRecordInFirestore(targetRecordId, {
          status: nextStatus,
          progress: nextProg,
          updated_at: now,
        });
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
      await createPaymentInstallmentInFirestore(inst);
      await createAlertInFirestore({
        id: `al-pay-${Date.now()}`,
        record_id: targetRecordId,
        supplier_id: payload.supplier_id,
        user_id: activeProfile.id,
        body: `Payment ${payload.payment_ref} (${payload.currency} ${payload.amount}) recorded on ${targetRef} with confirmation image`,
        seen: false,
        created_at: now,
      });
      logActivity(
        'Payment',
        targetRecordId,
        targetRef,
        'PAYMENT_RECORDED',
        `Recorded ${payload.currency} ${payload.amount} (${payload.payment_ref}) with ${payload.confirmation_images.length} confirmation attachment(s).`,
        payload.supplier_id,
      );
      notify(`Recorded payment ${payload.payment_ref}.`);
    });
  };

  const handleConfirmPaymentReceipt = (installmentId: string) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const target = paymentInstallments.find((i) => i.id === installmentId);
    runAsync(async () => {
      await confirmPaymentInstallmentInFirestore(installmentId, activeProfile.name, now);
      if (target) {
        logActivity(
          'Payment',
          target.payment_record_id,
          target.payment_ref,
          'PAYMENT_RECEIPT_CONFIRMED',
          `Supplier confirmed receipt of ${target.currency} ${target.amount} (${target.payment_ref}).`,
          target.supplier_id,
        );
        notify(`Confirmed receipt of ${target.payment_ref}.`);
      }
    });
  };

  const handleSendMessage = (recordId: string, body: string) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const rec = records.find((r) => r.id === recordId);
    const supId = rec?.supplier_id || activeProfile.supplier_id || '';
    if (!supId) return;

    runAsync(async () => {
      await createMessageInFirestore({
        id: `msg-${Date.now()}`,
        record_id: recordId,
        supplier_id: supId,
        author_id: activeProfile.id,
        author_name: activeProfile.name,
        body,
        created_at: now,
      });
      await createAlertInFirestore({
        id: `al-msg-${Date.now()}`,
        record_id: recordId,
        supplier_id: supId,
        user_id: activeProfile.id,
        body: `New message on ${rec?.reference || 'Record'} from ${activeProfile.name}: "${body.slice(0, 60)}"`,
        seen: false,
        created_at: now,
      });
      logActivity(
        'PO',
        recordId,
        rec?.reference || recordId,
        'MESSAGE_SENT',
        `Sent message on ${rec?.reference || recordId}.`,
        supId,
      );
      notify('Message sent and notification created.');
    });
  };

  // =========================================================================
  // 1. INITIALIZING AUTH / PROFILE LOADING STATE
  // =========================================================================
  if (!authReady || (authUser && !profileLoaded)) {
    return (
      <div className="sf-shell min-h-screen bg-[#EEF3FA] text-[#0F172A] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center space-y-3 shadow-sm">
          <div className="text-xs font-semibold text-[#1D5CF0]">Global Waves Limited</div>
          <h1 className="text-xl font-bold text-[#0F172A]">SupplyFlow Portal</h1>
          <p className="text-sm text-slate-500">Verifying your Google account and workspace access...</p>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 2. GOOGLE SIGN-IN SCREEN (NO DEMO LOGIN)
  // =========================================================================
  if (!authUser) {
    return (
      <div className="sf-shell min-h-screen bg-[#0D1B36] text-[#0F172A] flex items-center justify-center p-6">
        <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          <div className="rounded-xl border border-slate-200 bg-white p-8 flex flex-col justify-between space-y-6 shadow-xl">
            <div className="space-y-5">
              <div className="border-b border-slate-200 pb-5">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#1D5CF0]">
                  <span>Global Waves Limited</span>
                  <span aria-hidden="true">·</span>
                  <span>V2.2</span>
                </div>
                <h1 className="mt-1.5 text-2xl font-bold text-[#0F172A]">SupplyFlow</h1>
                <p className="mt-2 text-sm text-slate-500">
                  Sign in with your Google account to access purchasing, shipments, customs documents, and supplier collaboration.
                </p>
              </div>

              {authError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {authError}
                </div>
              )}

              <button
                type="button"
                disabled={authBusy}
                onClick={() => void handleGoogleSignIn()}
                className="w-full inline-flex items-center justify-center gap-3 rounded-lg bg-[#1D5CF0] px-4 py-3 text-sm font-semibold text-white hover:bg-[#174CD0] disabled:opacity-50 transition-colors cursor-pointer"
              >
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#FFFFFF"
                    d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.5-1.74 4.4-5.27 4.4-3.17 0-5.76-2.63-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.16 14.69 3.25 12.17 3.25 7.21 3.25 3.2 7.26 3.2 12.22s4.01 8.97 8.97 8.97c5.18 0 8.61-3.64 8.61-8.77 0-.59-.06-1.04-.14-1.32z"
                  />
                </svg>
                <span>{authBusy ? 'Signing in with Google...' : 'Sign in with Google'}</span>
              </button>
            </div>

            <div className="pt-4 border-t border-slate-100 text-xs text-slate-500 space-y-1">
              <div className="font-semibold text-[#0F172A] flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 text-[#1D5CF0]" /> Administrator-Approved Access
              </div>
              <p>
                New accounts submit an access request first. Importer Administration assigns your role and supplier access.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#13264A] text-white p-8 space-y-5 shadow-xl">
            <div className="border-b border-white/10 pb-4">
              <h2 className="text-lg font-bold text-white">Workspace Roles</h2>
              <p className="text-xs text-slate-300 mt-1">
                Importer (max 5 seats) · Supplier / Exporter (max 5 seats)
              </p>
            </div>
            <div className="divide-y divide-white/10 text-xs">
              <div className="py-3 first:pt-0 space-y-1">
                <div className="font-semibold text-blue-300">Importer Administration</div>
                <p className="text-slate-300">
                  Full oversight of Catalogue, RFQs, PO consolidation, Sea/Air Freight, Custom Docs, Payments, Claims, and Team approvals (NZ Timing).
                </p>
              </div>
              <div className="py-3 space-y-1">
                <div className="font-semibold text-white">Importer Team (Purchasing &amp; Accounts)</div>
                <p className="text-slate-300">
                  Role-based access across purchasing, logistics, customs review, and payments (NZ Timing).
                </p>
              </div>
              <div className="py-3 last:pb-0 space-y-1">
                <div className="font-semibold text-emerald-300">Supplier Portal (Private per Supplier)</div>
                <p className="text-slate-300">
                  Each supplier sees only its own RFQs, Purchase Orders, Shipments, Customs Docs, Payments, and Claims (China Yiwu Timing).
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 3. ADMINISTRATOR-APPROVED PROFILE GATE (BLOCKED UNTIL APPROVED)
  // =========================================================================
  if (!activeProfile) {
    const isDeclined = ownProfile?.approval_status === 'rejected' || ownRequest?.status === 'rejected';
    const isPending = ownRequest?.status === 'pending';

    return (
      <div className="sf-shell min-h-screen bg-[#EEF3FA] text-[#0F172A] flex items-center justify-center p-6">
        <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-8 space-y-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <div className="text-xs font-semibold text-[#1D5CF0]">Global Waves Limited · Access Control</div>
              <h1 className="mt-1 text-2xl font-bold text-[#0F172A]">Administrator Approval Required</h1>
              <p className="mt-1 text-xs text-slate-500">
                Signed in as <strong className="font-mono-tabular text-[#0F172A]">{authUser.email}</strong>
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          </div>

          {isDeclined ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4 space-y-2 text-xs text-red-700">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <XCircle className="h-4 w-4 shrink-0" /> Access Request Declined
              </div>
              <p>{ownRequest?.review_note || 'Your Google account does not have an approved SupplyFlow profile.'}</p>
              <p className="text-slate-600">
                Contact Global Waves Limited Importer Administration if you believe this was in error.
              </p>
            </div>
          ) : (
            <>
              {isPending ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 space-y-1 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-amber-800 text-sm">
                    <Clock className="h-4 w-4 shrink-0" /> Waiting for Administrator Review
                  </div>
                  <p className="text-slate-600">
                    Your request is saved. Once Importer Administration approves your profile, this screen will unlock automatically.
                  </p>
                </div>
              ) : (
                <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 space-y-1 text-xs text-[#1D5CF0]">
                  <div className="flex items-center gap-2 font-semibold text-sm">
                    <ShieldCheck className="h-4 w-4 shrink-0" /> Request Workspace Access
                  </div>
                  <p className="text-slate-700">
                    Submit your details below for Importer Administration approval. Your role and supplier company will be assigned after review.
                  </p>
                </div>
              )}

              <form onSubmit={(e) => void handleSubmitAccessRequest(e)} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Full Name *
                    <input
                      required
                      value={reqName}
                      onChange={(e) => setReqName(e.target.value)}
                      placeholder="Your full name"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0F172A]"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    Organization Side *
                    <select
                      value={reqSide}
                      onChange={(e) => {
                        const next = e.target.value as 'importer' | 'supplier';
                        setReqSide(next);
                        setReqCountry(next === 'supplier' ? 'China (Yiwu)' : 'New Zealand');
                      }}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0F172A]"
                    >
                      <option value="importer">Importer Side (Global Waves Limited)</option>
                      <option value="supplier">Exporter / Supplier Side</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Company / Department
                    <input
                      value={reqCompanyNote}
                      onChange={(e) => setReqCompanyNote(e.target.value)}
                      placeholder={reqSide === 'supplier' ? 'e.g. Pacific Rim Manufacturing Ltd' : 'e.g. Purchasing Desk'}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0F172A]"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    Country &amp; Timezone *
                    <select
                      value={reqCountry}
                      onChange={(e) => setReqCountry(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0F172A]"
                    >
                      {COUNTRY_LOCATIONS.map((loc) => (
                        <option key={loc.country} value={loc.country}>
                          {loc.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {authError && <p className="text-xs font-medium text-red-700">{authError}</p>}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <span className="text-xs text-slate-500">
                    Access stays locked until an administrator approves your profile.
                  </span>
                  <button
                    type="submit"
                    disabled={reqSaving}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {reqSaving ? 'Submitting...' : isPending ? 'Update Request' : 'Submit Access Request'}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // 4. APPROVED WORKSPACE (SUPPLYFLOW NAVY & ROYAL BLUE OPERATIONS SHELL)
  // =========================================================================
  const activePO = visibleRecords.find((r) => r.id === activePOId) || null;
  const activeShipment = visibleRecords.find((r) => r.id === activeShipmentId) || null;
  const visibleRecordById = new Map(visibleRecords.map((r) => [r.id, r]));
  const customDocLinkIndex = buildCustomDocLinkIndex(visibleCustomDocs, visibleRecords, allocations);
  const openCustomDocsForRecord = (recordId: string, docId?: string) => {
    setActivePOId(null);
    setActiveShipmentId(null);
    setCustomDocRecordFilterId(recordId);
    if (docId) setActiveCustomDocId(docId);
    setPage('Custom Docs');
  };
  const openLinkedRecordFromCustomDocs = (recordId: string) => {
    const target = visibleRecordById.get(recordId);
    if (!target) return;
    if (target.kind === 'PO') {
      setActivePOId(target.id);
    } else if (target.kind === 'Shipment') {
      setActiveShipmentId(target.id);
    }
  };
  const pendingRequestCount = accessRequests.filter((r) => r.status === 'pending').length;
  const openRfqCount = visibleRecords.filter(
    (r) => r.kind === 'RFQ' && !['Closed', 'Cancelled', 'Converted'].includes(r.status),
  ).length;
  const openPoCount = visibleRecords.filter(
    (r) => r.kind === 'PO' && !['Completed', 'Cancelled', 'Received'].includes(r.status),
  ).length;
  const pendingCustomsCount = visibleCustomDocs.filter(
    (d) =>
      d.review_status === 'Corrections Requested' ||
      d.review_status === 'Under Review' ||
      d.review_status === 'Uploaded',
  ).length;
  const openClaimsCount = visibleRecords.filter(
    (r) => r.kind === 'Claim' && !['Closed', 'Resolved'].includes(r.status),
  ).length;
  const canAccessSupplierCredits = isStaff
    ? has('payment_view') || has('payment_write') || has('claims') || isImporterAdmin
    : true;
  const activeCreditAccountsCount = (() => {
    const map = new Map<string, number>();
    for (const r of visibleRecords) {
      if (r.kind === 'Claim' && r.claim_outcome === 'Credit Added') {
        const amt = Number(r.claim_outcome_amount || r.amount || 0);
        if (Number.isFinite(amt) && amt > 0) {
          const key = `${r.supplier_id}::${r.currency}`;
          map.set(key, (map.get(key) || 0) + amt);
        }
      }
    }
    for (const inst of visiblePaymentInstallments) {
      if (inst.method === 'Credit Note Offset') {
        const amt = Number(inst.amount || 0);
        if (Number.isFinite(amt) && amt > 0) {
          const key = `${inst.supplier_id}::${inst.currency}`;
          map.set(key, (map.get(key) || 0) - amt);
        }
      }
    }
    let count = 0;
    for (const bal of map.values()) {
      if (bal > 0.005) count += 1;
    }
    return count;
  })();
  const unreadAlerts = visibleAlerts.filter((a) => !a.seen);

  const sidebarItems: Array<{
    id: NavPage;
    label: string;
    icon: React.ReactNode;
    show: boolean;
    badge?: number;
  }> = [
    { id: 'Dashboard', label: 'Dashboard', icon: <LayoutDashboard className="h-4 w-4" />, show: true },
    {
      id: 'Products',
      label: isStaff ? 'Product Catalogue' : 'My Products',
      icon: <Boxes className="h-4 w-4" />,
      show: true,
    },
    {
      id: 'RFQs',
      label: isStaff ? 'RFQs' : 'RFQs to Quote',
      icon: <ClipboardList className="h-4 w-4" />,
      show: isStaff || has('quote'),
      badge: openRfqCount || undefined,
    },
    {
      id: 'Purchase Orders',
      label: 'Purchase Orders',
      icon: <ShoppingCart className="h-4 w-4" />,
      show: isStaff ? has('orders') || has('production') || has('confirm') || has('shipping') : true,
      badge: openPoCount || undefined,
    },
    {
      id: 'Shipments',
      label: 'Shipments',
      icon: <Ship className="h-4 w-4" />,
      show: isStaff ? has('shipping') || activeProfile.team_role === 'admin' : canSupplierShip,
      badge:
        (isStaff
          ? visibleFreightQuotes.filter((q) => q.status === 'Quoted').length
          : visibleFreightQuotes.filter((q) => q.status === 'Negotiating').length) || undefined,
    },
    {
      id: 'Custom Docs',
      label: 'Customs',
      icon: <FileCheck2 className="h-4 w-4" />,
      show: isStaff ? has('customs') || has('shipping') || activeProfile.team_role === 'admin' : has('customs') || true,
      badge: pendingCustomsCount || undefined,
    },
    {
      id: 'Payments',
      label: 'Payments',
      icon: <Wallet className="h-4 w-4" />,
      show: isStaff ? has('payment_view') || has('payment_write') : has('payment_confirm') || true,
    },
    {
      id: 'Claims',
      label: 'Claims',
      icon: <ShieldCheck className="h-4 w-4" />,
      show: has('claims') || activeProfile.team_role === 'admin' || true,
      badge: openClaimsCount || undefined,
    },
    {
      id: 'Supplier Credits',
      label: 'Supplier Credits',
      icon: <BadgeDollarSign className="h-4 w-4" />,
      show: canAccessSupplierCredits,
      badge: activeCreditAccountsCount || undefined,
    },
    {
      id: 'Suppliers',
      label: 'Suppliers',
      icon: <Truck className="h-4 w-4" />,
      show: isStaff && has('suppliers'),
    },
    {
      id: 'Activity History',
      label: 'Activity Log',
      icon: <Activity className="h-4 w-4" />,
      show: true,
    },
    {
      id: 'Alerts',
      label: 'Messages & Alerts',
      icon: <MessageSquare className="h-4 w-4" />,
      show: true,
      badge: unreadAlerts.length || undefined,
    },
    {
      id: 'Team',
      label: 'Team & Roles',
      icon: <Users className="h-4 w-4" />,
      show: isImporterAdmin,
      badge: pendingRequestCount || undefined,
    },
    {
      id: 'Deliverables & Zip',
      label: 'Exports & Zip',
      icon: <Archive className="h-4 w-4" />,
      show: activeProfile.role === 'importer',
    },
  ];

  // Global Quick Search Results (Products, RFQs, POs, Shipments, Claims, Suppliers)
  const quickSearchTerm = globalSearch.trim().toLowerCase();
  const quickSearchResults = quickSearchTerm
    ? [
        ...visibleRecords
          .filter((r) =>
            [r.reference, r.title, r.status, supplierName(r.supplier_id), r.vessel, r.tracking_number].some((v) =>
              String(v || '').toLowerCase().includes(quickSearchTerm),
            ),
          )
          .slice(0, 6)
          .map((r) => ({
            id: `rec-${r.id}`,
            label: r.reference,
            sub: `${r.kind} · ${r.title}`,
            action: () => {
              setGlobalSearch('');
              setGlobalSearchOpen(false);
              if (r.kind === 'RFQ') setActiveRFQ(r);
              else if (r.kind === 'PO') setActivePOId(r.id);
              else if (r.kind === 'Shipment') setActiveShipmentId(r.id);
              else if (r.kind === 'Payment') setPage('Payments');
              else setPage('Claims');
            },
          })),
        ...visibleProducts
          .filter((p) =>
            [p.internal_sku, p.supplier_sku, p.name].some((v) => String(v || '').toLowerCase().includes(quickSearchTerm)),
          )
          .slice(0, 4)
          .map((p) => ({
            id: `prod-${p.id}`,
            label: p.internal_sku,
            sub: `Product · ${p.name}`,
            action: () => {
              setGlobalSearch('');
              setGlobalSearchOpen(false);
              setPage('Products');
            },
          })),
        ...visibleSuppliers
          .filter((s) => [s.name, s.country, s.email].some((v) => String(v || '').toLowerCase().includes(quickSearchTerm)))
          .slice(0, 3)
          .map((s) => ({
            id: `sup-${s.id}`,
            label: s.name,
            sub: `Supplier · ${s.country}`,
            action: () => {
              setGlobalSearch('');
              setGlobalSearchOpen(false);
              setPage(isStaff ? 'Suppliers' : 'Dashboard');
            },
          })),
      ]
    : [];

  const filteredTableRecords = (kind: SFRecord['kind']) => {
    const q = searchQuery.toLowerCase().trim();
    return visibleRecords
      .filter((r) => r.kind === kind)
      .filter((r) => {
        if (kind === 'Shipment' && shipmentModeFilter !== 'All') {
          return (r.freight_mode || 'Container') === shipmentModeFilter;
        }
        if (kind === 'RFQ' && rfqStatusFilter !== 'All') {
          const lines = r.rfq_lines || [];
          const allApproved = lines.length > 0 && lines.every((l) => l.approval_status === 'Approved');
          return rfqStatusFilter === 'Approved' ? allApproved : !allApproved;
        }
        if (kind === 'PO' && poStatusFilter !== 'All') {
          return r.status === poStatusFilter;
        }
        return true;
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

  const orgDisplayTitle = isStaff ? 'Global Waves Limited' : supplierName(activeProfile.supplier_id || '');
  const userInitial = (activeProfile.name || 'U').trim().charAt(0).toUpperCase();

  return (
    <div className="sf-shell min-h-screen flex flex-col bg-[#0D1B36] text-[#0F172A]">
      {/* Dark Midnight Navy Full-Width Top Bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-4 bg-[#0D1B36] px-4 md:px-5 h-16 shrink-0">
        {/* Brand Zone */}
        <button
          type="button"
          onClick={() => setPage('Dashboard')}
          className="flex items-center gap-3 text-left shrink-0 cursor-pointer"
        >
          <svg className="h-9 w-9 shrink-0" viewBox="0 0 36 36" fill="none" aria-hidden="true">
            <path d="M18 3L31 10.5V25.5L18 33L5 25.5V10.5L18 3Z" fill="#1D63EE" fillOpacity="0.25" stroke="#38BDF8" strokeWidth="1.8" />
            <path d="M18 3L31 10.5L18 18L5 10.5L18 3Z" fill="#38BDF8" />
            <path d="M18 18V33L31 25.5V10.5L18 18Z" fill="#1D5CF0" />
            <path d="M18 18V33L5 25.5V10.5L18 18Z" fill="#60A5FA" fillOpacity="0.65" />
          </svg>
          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-2">
              <span className="text-[18px] font-bold tracking-tight text-white">SupplyFlow</span>
              <span className="rounded bg-[#1D5CF0] px-1.5 py-0.5 text-[10px] font-bold text-white font-mono-tabular">
                V2.2
              </span>
            </div>
            <div className="text-[11px] text-slate-300 truncate max-w-[170px]">{orgDisplayTitle}</div>
          </div>
        </button>

        {/* Center Global Search Bar */}
        <div className="relative flex-1 max-w-xl hidden sm:block">
          <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-slate-400" />
          <input
            ref={globalSearchRef}
            value={globalSearch}
            onFocus={() => setGlobalSearchOpen(true)}
            onBlur={() => setTimeout(() => setGlobalSearchOpen(false), 180)}
            onChange={(e) => {
              setGlobalSearch(e.target.value);
              setGlobalSearchOpen(true);
            }}
            placeholder="Search SKU, Product, RFQ, PO, Supplier..."
            className="w-full rounded-lg bg-white/95 pl-10 pr-16 py-2 text-xs font-medium text-[#0F172A] placeholder:text-slate-400 border border-transparent focus:border-blue-400"
          />
          <span className="pointer-events-none absolute right-2.5 top-2 rounded bg-slate-100 border border-slate-200 px-1.5 py-0.5 text-[10px] font-mono-tabular font-semibold text-slate-500">
            Ctrl + K
          </span>

          {globalSearchOpen && quickSearchTerm.length > 0 && (
            <div className="absolute left-0 right-0 top-11 z-40 rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
              {quickSearchResults.length > 0 ? (
                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {quickSearchResults.map((res) => (
                    <button
                      key={res.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        res.action();
                      }}
                      className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-blue-50/70 cursor-pointer"
                    >
                      <span className="font-mono-tabular text-xs font-bold text-[#1D5CF0]">{res.label}</span>
                      <span className="text-xs text-slate-600 truncate">{res.sub}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="px-4 py-4 text-xs text-slate-500 text-center">
                  No records match &ldquo;{globalSearch}&rdquo;
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Controls: Live Timing, Alerts Bell, Messages, Profile & Sign Out */}
        <div className="flex items-center gap-3 shrink-0">
          <div
            className="hidden xl:inline-flex items-center gap-1.5 text-[11px] text-slate-300 pr-2 border-r border-white/15 whitespace-nowrap"
            title={`Active display timing: ${liveTiming.timingName}`}
          >
            <Clock className="h-3.5 w-3.5 text-blue-400" />
            <span>{isStaff ? 'NZ:' : 'Yiwu:'}</span>
            <span className="font-mono-tabular text-white font-medium">{liveTiming.formattedNow}</span>
          </div>

          <button
            type="button"
            onClick={() => setPage('Alerts')}
            title="Notifications"
            className="relative flex h-9 w-9 items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Bell className="h-4 w-4" />
            {unreadAlerts.length > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold font-mono-tabular text-white">
                {unreadAlerts.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setPage('Alerts')}
            title="Messages"
            className="relative flex h-9 w-9 items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <MessageSquare className="h-4 w-4" />
            {visibleMessages.length > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold font-mono-tabular text-white">
                {visibleMessages.length}
              </span>
            )}
          </button>

          <div className="hidden sm:block h-6 w-px bg-white/15" />

          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#2563EB] text-sm font-bold text-white shrink-0">
              {userInitial}
            </div>
            <div className="hidden md:block leading-tight">
              <div className="text-xs font-semibold text-white truncate max-w-[120px]">{activeProfile.name}</div>
              <div className="text-[11px] text-slate-300 truncate max-w-[130px]">
                {ROLE_NAMES[activeProfile.team_role]}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              title="Sign out"
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/15 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Body Row: Dark Midnight Navy Sidebar + Rounded Ice-Blue Main Viewport */}
      <div className="flex-1 flex flex-col md:flex-row min-h-0">
        <aside
          className={`${
            sidebarCollapsed ? 'md:w-[74px]' : 'md:w-56'
          } w-full shrink-0 bg-[#0D1B36] text-slate-200 flex flex-col justify-between px-3 pb-3 pt-1 transition-all duration-200`}
        >
          <div>
            {/* Portal Context Box */}
            <div
              className={`mb-3 flex items-center ${
                sidebarCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
              } py-2.5 rounded-lg bg-[#1D5CF0] text-white shadow-sm`}
            >
              <Building2 className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && (
                <span className="text-xs font-bold tracking-tight truncate">
                  {isStaff ? 'Importer Portal' : 'Supplier Portal'}
                </span>
              )}
            </div>

            {/* Sidebar Navigation */}
            <nav className="flex md:flex-col gap-1 overflow-x-auto md:overflow-visible">
              {sidebarItems
                .filter((item) => item.show)
                .map((item) => {
                  const isActive = page === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={item.label}
                      onClick={() => {
                        setPage(item.id);
                        setSearchQuery('');
                      }}
                      className={`flex items-center ${
                        sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3'
                      } gap-2.5 rounded-lg py-2 text-[13px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isActive
                          ? 'bg-[#1D63EE] text-white font-semibold shadow-xs'
                          : 'text-slate-300 font-medium hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        <span className={isActive ? 'text-white' : 'text-slate-400'}>{item.icon}</span>
                        {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                      </span>
                      {!sidebarCollapsed && item.badge !== undefined && (
                        <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1.5 text-[10px] font-bold font-mono-tabular text-white">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
            </nav>
          </div>

          <div className="hidden md:flex items-center justify-end pt-3 mt-3 border-t border-white/10">
            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
            >
              {sidebarCollapsed ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
            </button>
          </div>
        </aside>

        {/* Rounded Cool Ice-Blue Main Content Canvas */}
        <main className="flex-1 min-w-0 bg-[#EEF3FA] md:rounded-tl-2xl p-5 md:p-6 lg:p-7 overflow-y-auto">
          <div className="max-w-[1440px] mx-auto space-y-6">
            {page === 'Dashboard' && (
              <DashboardView
                isStaff={isStaff}
                isImporterAdmin={isImporterAdmin}
                canCreateRfq={has('orders')}
                canApprove={has('approve')}
                orgTitle={orgDisplayTitle}
                records={visibleRecords}
                allRecordsCount={records.length}
                suppliers={visibleSuppliers}
                allocations={allocations}
                customDocs={visibleCustomDocs}
                paymentInstallments={visiblePaymentInstallments}
                activity={visibleActivity}
                alerts={visibleAlerts}
                seedingBusy={seedingBusy}
                onNavigate={(nextPage) => setPage(nextPage)}
                onNewRFQ={() => setActiveRFQ('new')}
                onOpenConsolidator={() => setShowConsolidator(true)}
                onOpenRFQ={(rfq) => setActiveRFQ(rfq)}
                onOpenPO={(poId) => setActivePOId(poId)}
                onOpenShipment={(shpId) => setActiveShipmentId(shpId)}
                onSeedSampleData={() => void handleSeedTestData()}
              />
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
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-bold text-[#0F172A]">RFQs</h1>
                  <p className="mt-1 text-sm text-slate-500">
                    Request quotes, compare past prices, upload product photos, and approve items.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isStaff && has('approve') && (
                    <button
                      onClick={() => setShowConsolidator(true)}
                      className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                        heldConsolidationCount > 0
                          ? 'border-[#1D5CF0] bg-blue-50 text-[#1D5CF0] hover:bg-blue-100'
                          : 'border-slate-300 bg-white text-[#0F172A] hover:bg-slate-50'
                      }`}
                    >
                      <span>Consolidate to PO</span>
                      {heldConsolidationCount > 0 && (
                        <span className="rounded bg-[#1D5CF0] px-1.5 py-0.5 text-[10px] font-bold font-mono-tabular text-white">
                          {heldConsolidationCount} held
                        </span>
                      )}
                    </button>
                  )}
                  {isStaff && has('orders') && (
                    <button
                      onClick={() => setActiveRFQ('new')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" /> New RFQ
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[240px] max-w-md">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search RFQs by ref, title, or supplier..."
                    className="w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm text-[#0F172A]"
                  />
                </div>
                <div className="flex rounded-lg border border-slate-200 bg-white p-1 text-xs font-medium">
                  {(['All', 'Open', 'Approved'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setRfqStatusFilter(tab)}
                      className={`rounded-md px-3 py-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                        rfqStatusFilter === tab
                          ? 'bg-[#1D5CF0] text-white'
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {tab === 'All' ? 'All RFQs' : tab === 'Open' ? 'Needs Review' : 'Fully Approved'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="bg-[#F8FAFC] text-xs font-semibold text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-5 py-3">Reference</th>
                      <th className="px-4 py-3">Title</th>
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3 text-right">Approved Lines</th>
                      <th className="px-4 py-3 text-right">Quoted Total</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-5 py-3 text-right"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredTableRecords('RFQ').map((rfq) => {
                      const lines = rfq.rfq_lines || [];
                      const appCount = lines.filter((l) => l.approval_status === 'Approved').length;
                      const heldInRfq = lines.filter((l) =>
                        isRfqLineHeldForConsolidation(l, transferredRfqLineIds),
                      ).length;
                      return (
                        <tr key={rfq.id} className="hover:bg-[#F8FAFC]">
                          <td className="px-5 py-3.5 font-mono-tabular font-semibold text-[#0F172A] whitespace-nowrap">
                            {rfq.reference}
                          </td>
                          <td className="px-4 py-3.5 text-[#0F172A]">{rfq.title}</td>
                          <td className="px-4 py-3.5 text-slate-500">{supplierName(rfq.supplier_id)}</td>
                          <td className="px-4 py-3.5 text-right font-mono-tabular text-slate-600 whitespace-nowrap">
                            <span>{appCount} / {lines.length}</span>
                            {heldInRfq > 0 && (
                              <span className="ml-1.5 text-[11px] font-semibold text-[#1D5CF0]">
                                ({heldInRfq} held)
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono-tabular font-medium text-[#0F172A] whitespace-nowrap">
                            {rfq.currency} {Number(rfq.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </td>
                          <td className={`px-4 py-3.5 text-xs whitespace-nowrap ${statusTextClass(rfq.status)}`}>
                            {rfq.status}
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            <button
                              onClick={() => setActiveRFQ(rfq)}
                              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              {isStaff ? 'Open' : 'Quote / View'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredTableRecords('RFQ').length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-5 py-8 text-center text-sm text-slate-400">
                          No RFQs match this filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {page === 'Purchase Orders' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-bold text-[#0F172A]">Purchase Orders</h1>
                  <p className="mt-1 text-sm text-slate-500">
                    Manage order lines, dual confirmations, freight allocation, and PDF/CSV exports.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(isStaff ? has('shipping') || has('orders') : canSupplierShip) && (
                    <button
                      onClick={() => setFreightConsolidatorConfig({ initialPO: null, initialLineIds: [] })}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                    >
                      <Ship className="h-3.5 w-3.5 text-[#1D5CF0]" />{' '}
                      {isStaff ? 'Consolidate to Container' : 'Book Shipment (Sea / Air)'}
                    </button>
                  )}
                  {isStaff && has('approve') && (
                    <button
                      onClick={() => setShowConsolidator(true)}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] whitespace-nowrap cursor-pointer"
                    >
                      <span>Create PO from RFQs</span>
                      {heldConsolidationCount > 0 && (
                        <span className="rounded bg-white/20 px-1.5 py-0.5 text-[10px] font-bold font-mono-tabular text-white">
                          {heldConsolidationCount} held
                        </span>
                      )}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[240px] max-w-md">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search Purchase Orders..."
                    className="w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm text-[#0F172A]"
                  />
                </div>
                <div className="flex rounded-lg border border-slate-200 bg-white p-1 text-xs font-medium">
                  {(['All', 'In Production', 'Confirmed', 'Completed'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setPoStatusFilter(tab)}
                      className={`rounded-md px-3 py-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                        poStatusFilter === tab
                          ? 'bg-[#1D5CF0] text-white'
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="bg-[#F8FAFC] text-xs font-semibold text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-5 py-3">Reference</th>
                      <th className="px-4 py-3">Title</th>
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3 text-right">Lines</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="px-4 py-3">ETA</th>
                      <th className="px-4 py-3">Custom Docs</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredTableRecords('PO').map((po) => {
                      const poDocs = getCustomDocsForRecord(po.id, visibleCustomDocs, customDocLinkIndex, 'PO');
                      const poFixCount = poDocs.filter((d) => d.review_status === 'Corrections Requested').length;
                      const activeShipmentIdSet = new Set(
                        visibleRecords.filter((r) => r.kind === 'Shipment').map((r) => r.id),
                      );
                      const poAllocs = allocations.filter(
                        (a) =>
                          a.po_id === po.id &&
                          (activeShipmentIdSet.size === 0 || activeShipmentIdSet.has(a.shipment_id)),
                      );
                      const allocQtyByLine = new Map<string, number>();
                      for (const a of poAllocs) {
                        const q = Number.parseFloat(String(a.allocated_qty || '0').replace(/,/g, '').trim());
                        allocQtyByLine.set(a.po_line_id, (allocQtyByLine.get(a.po_line_id) || 0) + (Number.isFinite(q) && q > 0 ? q : 0));
                      }
                      const poLines = po.po_lines || [];
                      const unallocatedLineCount = poLines.filter((l) => {
                        const ord = Number.parseFloat(String(l.quantity || '0').replace(/,/g, '').trim());
                        const safeOrd = Number.isFinite(ord) && ord > 0 ? ord : 0;
                        return safeOrd - (allocQtyByLine.get(l.id) || 0) > 0;
                      }).length;
                      const fullyAllocated = poLines.length > 0 && unallocatedLineCount === 0;
                      return (
                      <tr key={po.id} className="hover:bg-[#F8FAFC]">
                        <td className="px-5 py-3.5 font-mono-tabular font-semibold text-[#0F172A] whitespace-nowrap">
                          {po.reference}
                        </td>
                        <td className="px-4 py-3.5 text-[#0F172A]">{po.title}</td>
                        <td className="px-4 py-3.5 text-slate-500">{supplierName(po.supplier_id)}</td>
                        <td className="px-4 py-3.5 text-right font-mono-tabular text-slate-600">
                          {poLines.length}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono-tabular font-medium text-[#0F172A] whitespace-nowrap">
                          {po.currency} {Number(po.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-4 py-3.5 font-mono-tabular text-slate-500 whitespace-nowrap">
                          {po.eta || po.due || '—'}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openCustomDocsForRecord(po.id)}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                              poFixCount > 0
                                ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                                : poDocs.length > 0
                                ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D5CF0] hover:bg-blue-100'
                                : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                            }`}
                          >
                            <FolderOpen className="h-3 w-3" />
                            <span>
                              {poDocs.length} {poDocs.length === 1 ? 'Doc' : 'Docs'}
                            </span>
                            {poFixCount > 0 && <span>· {poFixCount} Fix</span>}
                          </button>
                        </td>
                        <td className={`px-4 py-3.5 text-xs whitespace-nowrap ${statusTextClass(po.status)}`}>
                          {po.status}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-2">
                            {(isStaff ? has('shipping') || has('orders') : canSupplierShip) && poLines.length > 0 && (
                              <button
                                onClick={() => setFreightConsolidatorConfig({ initialPO: po, initialLineIds: [] })}
                                title={
                                  fullyAllocated
                                    ? 'All items on this PO are already allocated to a shipment — click to view allocations or consolidate other POs'
                                    : `${unallocatedLineCount} of ${poLines.length} line(s) available to consolidate`
                                }
                                className={
                                  fullyAllocated
                                    ? 'rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap cursor-pointer'
                                    : 'rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1.5 text-xs font-semibold text-[#1D5CF0] hover:bg-[#BFDBFE]/60 whitespace-nowrap cursor-pointer'
                                }
                              >
                                {fullyAllocated ? 'Allocated' : isStaff ? 'Consolidate' : 'Ship'}
                              </button>
                            )}
                            <button
                              onClick={() => setActivePOId(po.id)}
                              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                            >
                              Open
                            </button>
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                    {filteredTableRecords('PO').length === 0 && (
                      <tr>
                        <td colSpan={9} className="px-5 py-8 text-center text-sm text-slate-400">
                          No Purchase Orders match this filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {page === 'Shipments' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-bold text-[#0F172A]">Shipments &amp; Freight Quotes</h1>
                  <p className="mt-1 text-sm text-slate-500">
                    {isStaff
                      ? 'Consolidate PO items into supplier-booked containers and review Sea Container & Air Freight booking quotes.'
                      : 'Submit Sea Container & Air Freight booking quotes, respond to importer negotiations, and create new shipment bookings.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isStaff && (has('shipping') || has('orders')) && (
                    <button
                      type="button"
                      onClick={() => setFreightConsolidatorConfig({ initialPO: null, initialLineIds: [], prefillFromQuote: null })}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] whitespace-nowrap cursor-pointer"
                    >
                      <Package className="h-3.5 w-3.5" /> Consolidate Items for Container
                    </button>
                  )}
                  {!isStaff && canSupplierShip && (
                    <button
                      type="button"
                      onClick={() => setFreightConsolidatorConfig({ initialPO: null, initialLineIds: [], prefillFromQuote: null })}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" /> New Shipment Booking
                    </button>
                  )}
                </div>
              </div>

              {/* Shipments Sub-Tabs: Active Shipments vs Container & Air Freight Booking Quotes */}
              <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1 gap-1">
                <button
                  type="button"
                  onClick={() => setShipmentsTab('shipments')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    shipmentsTab === 'shipments'
                      ? 'bg-[#1D5CF0] text-white'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Ship className="h-3.5 w-3.5" />
                  Shipments &amp; Containers ({visibleRecords.filter((r) => r.kind === 'Shipment').length})
                </button>
                <button
                  type="button"
                  onClick={() => setShipmentsTab('quotes')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    shipmentsTab === 'quotes'
                      ? 'bg-[#1D5CF0] text-white'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <BadgeDollarSign className="h-3.5 w-3.5" />
                  <span>
                    {isStaff ? 'Freight Booking Quotes' : 'Quotes for Booking Container'} ({visibleFreightQuotes.length})
                  </span>
                  {(() => {
                    const actionCount = isStaff
                      ? visibleFreightQuotes.filter((q) => q.status === 'Quoted').length
                      : visibleFreightQuotes.filter((q) => q.status === 'Negotiating').length;
                    return actionCount > 0 ? (
                      <span
                        className={`ml-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold font-mono-tabular ${
                          shipmentsTab === 'quotes' ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {actionCount}
                      </span>
                    ) : null;
                  })()}
                </button>
              </div>

              {shipmentsTab === 'quotes' ? (
                <FreightQuotesView
                  quotes={visibleFreightQuotes}
                  purchaseOrders={visibleRecords.filter((r) => r.kind === 'PO')}
                  shipments={visibleRecords.filter((r) => r.kind === 'Shipment')}
                  suppliers={visibleSuppliers}
                  isStaff={isStaff}
                  canSubmitQuote={canSupplierShip}
                  canReviewQuote={isStaff && (has('shipping') || has('orders') || has('approve') || isImporterAdmin)}
                  viewerTimezone={viewerLocation.timezone}
                  onCreateQuote={handleCreateFreightQuote}
                  onReviseQuote={handleReviseFreightQuote}
                  onReviewQuote={handleReviewFreightQuote}
                  onBookShipmentFromQuote={
                    !isStaff
                      ? (q) =>
                          setFreightConsolidatorConfig({
                            initialPO: null,
                            initialLineIds: [],
                            prefillFromQuote: q,
                          })
                      : undefined
                  }
                  onOpenShipment={(shpId) => {
                    setShipmentsTab('shipments');
                    setActiveShipmentId(shpId);
                  }}
                />
              ) : (
                <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[260px] max-w-md">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search shipment ref, container, vessel, or AWB..."
                    className="w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm text-[#0F172A]"
                  />
                </div>
                <div className="flex rounded-lg border border-slate-200 bg-white p-1 text-xs font-medium">
                  {(['All', 'Container', 'Air Freight'] as const).map((modeOption) => (
                    <button
                      key={modeOption}
                      type="button"
                      onClick={() => setShipmentModeFilter(modeOption)}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                        shipmentModeFilter === modeOption
                          ? 'bg-[#1D5CF0] text-white'
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {modeOption === 'Container' && <Ship className="h-3.5 w-3.5" />}
                      {modeOption === 'Air Freight' && <Plane className="h-3.5 w-3.5" />}
                      <span>{modeOption === 'All' ? 'All Shipments' : modeOption === 'Container' ? 'Sea Containers' : 'Air Freight'}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="bg-[#F8FAFC] text-xs font-semibold text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-5 py-3">Reference</th>
                      <th className="px-4 py-3">Shipment &amp; Supplier</th>
                      <th className="px-4 py-3">Container / AWB</th>
                      <th className="px-4 py-3">Route</th>
                      <th className="px-4 py-3">Cargo Totals</th>
                      <th className="px-4 py-3">ETA</th>
                      <th className="px-4 py-3">Custom Docs</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredTableRecords('Shipment').map((shp) => {
                      const isAir = shp.freight_mode === 'Air Freight';
                      const cnts = shp.containers || [];
                      const shpAllocs = allocations.filter((a) => a.shipment_id === shp.id);
                      const shpDocs = getCustomDocsForRecord(shp.id, visibleCustomDocs, customDocLinkIndex, 'Shipment');
                      const shpFixCount = shpDocs.filter((d) => d.review_status === 'Corrections Requested').length;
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
                        <tr key={shp.id} className="hover:bg-[#F8FAFC]">
                          <td className="px-5 py-3.5 whitespace-nowrap">
                            <div className="font-mono-tabular font-semibold text-[#0F172A]">{shp.reference}</div>
                            <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-slate-500">
                              {isAir ? <Plane className="h-3 w-3 text-[#1D5CF0]" /> : <Ship className="h-3 w-3 text-[#1D5CF0]" />}
                              <span>{isAir ? 'Air Freight' : 'Sea Container'}</span>
                            </div>
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="font-medium text-[#0F172A]">{shp.title}</div>
                            <div className="text-xs text-slate-500">{supplierName(shp.supplier_id)}</div>
                          </td>
                          <td className="px-4 py-3.5 font-mono-tabular text-xs">
                            {isAir ? (
                              <div className="space-y-0.5">
                                <div className="font-semibold text-[#0F172A]">{shp.carrier_name || 'Carrier TBD'}</div>
                                <div className="text-slate-600">AWB: {shp.tracking_number || 'Pending'}</div>
                                {shp.flight_number && <div className="text-slate-400">Flight: {shp.flight_number}</div>}
                              </div>
                            ) : cnts.length > 0 ? (
                              <div className="space-y-1">
                                {cnts.map((c) => {
                                  const cntTrack = getMarineTrafficContainerUrl(c.container_no);
                                  return (
                                    <div key={c.id} className="flex items-center gap-1.5 whitespace-nowrap">
                                      <span className="font-semibold text-[#0F172A]">{c.container_no}</span>
                                      <span className="text-slate-400">· {c.size}</span>
                                      {cntTrack && (
                                        <a
                                          href={cntTrack}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-0.5 text-[11px] font-sans font-semibold text-[#1D5CF0] hover:underline"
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
                              <span className="text-slate-400">No containers</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-[#0F172A] whitespace-nowrap">
                            <div>{isAir ? shp.carrier_name || 'Air Cargo' : shp.vessel || 'Vessel TBD'}</div>
                            {(shp.pol || shp.pod) && (
                              <div className="text-xs text-slate-500">
                                {shp.pol || 'Origin'} → {shp.pod || 'Destination'}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3.5 font-mono-tabular text-xs whitespace-nowrap">
                            {shpAllocs.length > 0 ? (
                              <div>
                                <div className="font-semibold text-[#0F172A]">
                                  {unitsSum.toLocaleString()} units · {cartonsSum} ctns
                                </div>
                                <div className="text-slate-500">
                                  {gwSum.toFixed(2)} kg · {cbmSum.toFixed(4)} CBM
                                </div>
                              </div>
                            ) : (
                              <span className="font-sans text-xs font-medium text-[#1D5CF0]">
                                Booked · Ready to consolidate
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 font-mono-tabular font-medium text-[#0F172A] whitespace-nowrap">
                            {shp.eta || '—'}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openCustomDocsForRecord(shp.id)}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                                shpFixCount > 0
                                  ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                                  : shpDocs.length > 0
                                  ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D5CF0] hover:bg-blue-100'
                                  : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                              }`}
                            >
                              <FolderOpen className="h-3 w-3" />
                              <span>
                                {shpDocs.length} {shpDocs.length === 1 ? 'Doc' : 'Docs'}
                              </span>
                              {shpFixCount > 0 && <span>· {shpFixCount} Fix</span>}
                            </button>
                          </td>
                          <td className={`px-4 py-3.5 text-xs whitespace-nowrap ${statusTextClass(shp.status)}`}>
                            {shp.status}
                          </td>
                          <td className="px-5 py-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              {!isAir && vesselTrackUrl && (
                                <a
                                  href={vesselTrackUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1.5 text-xs font-semibold text-[#1D5CF0] hover:bg-[#BFDBFE]/60"
                                >
                                  Track Vessel <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                              {isAir && airTrackUrl && (
                                <a
                                  href={airTrackUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1.5 text-xs font-semibold text-[#1D5CF0] hover:bg-[#BFDBFE]/60"
                                >
                                  Track AWB <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                              {isStaff && (has('shipping') || has('orders')) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setFreightConsolidatorConfig({
                                      initialPO: null,
                                      initialLineIds: [],
                                      initialShipment: shp,
                                      prefillFromQuote: null,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1.5 text-xs font-semibold text-[#1D5CF0] hover:bg-blue-100 cursor-pointer"
                                >
                                  <Package className="h-3 w-3" /> Consolidate Items
                                </button>
                              )}
                              <button
                                onClick={() => setActiveShipmentId(shp.id)}
                                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                Open
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredTableRecords('Shipment').length === 0 && (
                      <tr>
                        <td colSpan={9} className="px-5 py-8 text-center text-sm text-slate-400">
                          No shipments match this filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
                </>
              )}
            </div>
          )}

          {page === 'Suppliers' && isStaff && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-bold text-[#0F172A]">Suppliers</h1>
                  <p className="mt-1 text-sm text-slate-500">
                    Manage your approved factories and supplier contacts.
                  </p>
                </div>
                {has('suppliers') && (
                  <button
                    onClick={() => {
                      setSupForm({ name: '', country: '', email: '' });
                      setShowSupplierForm('new');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Supplier
                  </button>
                )}
              </div>
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="bg-[#F8FAFC] text-xs font-semibold text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-5 py-3">Supplier Name</th>
                      <th className="px-4 py-3">Location</th>
                      <th className="px-4 py-3">Email</th>
                      <th className="px-5 py-3">Last Updated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleSuppliers.map((s) => (
                      <tr key={s.id} className="hover:bg-[#F8FAFC]">
                        <td className="px-5 py-3.5 font-semibold text-[#0F172A]">{s.name}</td>
                        <td className="px-4 py-3.5 text-slate-600">{s.country}</td>
                        <td className="px-4 py-3.5 font-mono-tabular text-slate-500">{s.email}</td>
                        <td className="px-5 py-3.5 font-mono-tabular text-xs text-slate-400">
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
              canUpload={!isStaff && has('customs')}
              viewerTimezone={viewerLocation.timezone}
              initialOpenDocId={activeCustomDocId}
              onClearInitialOpenDoc={() => setActiveCustomDocId(null)}
              initialRecordFilterId={customDocRecordFilterId}
              onClearInitialRecordFilter={() => setCustomDocRecordFilterId(null)}
              onOpenRecord={openLinkedRecordFromCustomDocs}
              onUploadDoc={handleUploadCustomDoc}
              onReuploadDoc={handleReuploadCustomDoc}
              onReviewDoc={handleReviewCustomDoc}
            />
          )}

          {page === 'Payments' && (
            <PaymentsView
              payments={visibleRecords.filter((r) => r.kind === 'Payment')}
              purchaseOrders={visibleRecords.filter((r) => r.kind === 'PO')}
              claims={visibleRecords.filter((r) => r.kind === 'Claim')}
              suppliers={visibleSuppliers}
              installments={visiblePaymentInstallments}
              isStaff={isStaff}
              canWritePayment={has('payment_write')}
              canConfirmPayment={has('payment_confirm')}
              viewerTimezone={viewerLocation.timezone}
              onRecordPayment={handleRecordPayment}
              onConfirmPaymentReceipt={handleConfirmPaymentReceipt}
              onOpenSupplierCredits={canAccessSupplierCredits ? () => setPage('Supplier Credits') : undefined}
            />
          )}

          {page === 'Claims' && (
            <ClaimsView
              claims={visibleRecords.filter((r) => r.kind === 'Claim')}
              ordersAndShipments={visibleRecords.filter((r) => r.kind === 'PO' || r.kind === 'Shipment')}
              products={visibleProducts}
              suppliers={visibleSuppliers}
              messages={visibleMessages}
              isStaff={isStaff}
              canRaiseClaim={isImporterAdmin || has('claims')}
              canRecordOutcome={!isStaff && has('claims')}
              canChat={has('chat')}
              viewerTimezone={viewerLocation.timezone}
              lockedSupplierId={isStaff ? null : activeProfile.supplier_id}
              onRaiseClaimTicket={handleRaiseClaimTicket}
              onSendClaimMessage={handleSendClaimMessage}
              onUpdateClaimStatus={handleUpdateClaimStatus}
              onRecordClaimOutcome={handleRecordClaimOutcome}
              onOpenSupplierCredits={canAccessSupplierCredits ? () => setPage('Supplier Credits') : undefined}
            />
          )}

          {page === 'Supplier Credits' && canAccessSupplierCredits && (
            <SupplierCreditsView
              claims={visibleRecords.filter((r) => r.kind === 'Claim')}
              payments={visibleRecords.filter((r) => r.kind === 'Payment')}
              purchaseOrders={visibleRecords.filter((r) => r.kind === 'PO')}
              suppliers={visibleSuppliers}
              installments={visiblePaymentInstallments}
              isStaff={isStaff}
              canWritePayment={has('payment_write')}
              viewerTimezone={viewerLocation.timezone}
              onApplyCreditPayment={handleRecordPayment}
              onNavigateToClaims={() => setPage('Claims')}
              onNavigateToPayments={
                isStaff
                  ? has('payment_view') || has('payment_write')
                    ? () => setPage('Payments')
                    : undefined
                  : () => setPage('Payments')
              }
            />
          )}

          {page === 'Activity History' && (
            <div className="space-y-5">
              <div>
                <h1 className="text-2xl font-bold text-[#0F172A]">Activity Log</h1>
                <p className="mt-1 text-sm text-slate-500">
                  Every update records the user, timestamp, and local country time. Showing times in{' '}
                  <strong className="text-[#0F172A]">{viewerLocation.timingName}</strong>.
                </p>
              </div>
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="bg-[#F8FAFC] text-xs font-semibold text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-5 py-3">{isStaff ? 'NZ Time' : 'China Yiwu Time'}</th>
                      <th className="px-4 py-3">User</th>
                      <th className="px-4 py-3">Country &amp; Local Time</th>
                      <th className="px-4 py-3">Record</th>
                      <th className="px-4 py-3">Action</th>
                      <th className="px-5 py-3">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleActivity.map((a) => (
                      <tr key={a.id} className="hover:bg-[#F8FAFC]">
                        <td className="px-5 py-3.5 font-mono-tabular text-xs text-slate-500 whitespace-nowrap">
                          {formatViewerTime(a.happened_at)}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <div className="font-semibold text-[#0F172A]">{a.actor_name}</div>
                          <div className="text-[11px] text-slate-400">{a.actor_role}</div>
                        </td>
                        <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                          <div className="font-medium text-[#0F172A]">{a.actor_country || '—'}</div>
                          <div className="font-mono-tabular text-[11px] text-slate-500">
                            {a.actor_local_datetime ||
                              (a.actor_timezone ? formatDateTimeInTimezone(a.happened_at, a.actor_timezone) : formatViewerTime(a.happened_at))}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 font-mono-tabular text-xs text-slate-700 whitespace-nowrap">
                          {a.entity_ref || a.entity_type}
                        </td>
                        <td className="px-4 py-3.5 font-mono-tabular text-xs font-semibold text-[#1D5CF0] whitespace-nowrap">
                          {a.action}
                        </td>
                        <td className="px-5 py-3.5 text-slate-600">{a.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {page === 'Team' && isImporterAdmin && (
            <TeamManagementView
              profiles={profiles}
              accessRequests={accessRequests}
              suppliers={suppliers}
              currentUserId={activeProfile.id}
              canApproveLoginEmails={canApproveLoginEmails(activeProfile)}
              onApproveAccessRequest={handleApproveAccessRequest}
              onDeclineAccessRequest={handleDeclineAccessRequest}
              onRemoveUser={handleRemoveUser}
              onUpdateUserAssignment={handleUpdateUserAssignment}
            />
          )}

          {page === 'Alerts' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-bold text-[#0F172A]">Messages &amp; Alerts</h1>
                  <p className="mt-1 text-sm text-slate-500">
                    Review order notifications and post direct messages to suppliers or staff.
                  </p>
                </div>
                <button
                  onClick={() => runAsync(() => markAlertsSeenInFirestore(unreadAlerts.map((a) => a.id)))}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Mark all read
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="border-b border-slate-100 px-5 py-3.5">
                    <h2 className="text-sm font-bold text-[#0F172A]">
                      Notifications <span className="font-mono-tabular text-slate-400">({visibleAlerts.length})</span>
                    </h2>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
                    {visibleAlerts.map((a) => (
                      <div key={a.id} className="flex items-center justify-between gap-4 px-5 py-3.5 text-xs">
                        <div>
                          {!a.seen && <span className="font-semibold text-[#1D5CF0] mr-2">Unread ·</span>}
                          <span className="text-[#0F172A]">{a.body}</span>
                          <div className="mt-1 text-[11px] text-slate-400 font-mono-tabular">
                            {formatViewerTime(a.created_at)}
                          </div>
                        </div>
                        <button
                          onClick={() => openRecordFromNotification(a.record_id, a)}
                          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0 cursor-pointer"
                        >
                          Open
                        </button>
                      </div>
                    ))}
                    {visibleAlerts.length === 0 && (
                      <p className="px-5 py-8 text-center text-sm text-slate-400">No notifications yet.</p>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col">
                  <h2 className="text-sm font-bold text-[#0F172A] pb-3 border-b border-slate-100">
                    Record Messages <span className="font-mono-tabular text-slate-400">({visibleMessages.length})</span>
                  </h2>
                  <div className="divide-y divide-slate-100 max-h-[320px] overflow-y-auto flex-1">
                    {visibleMessages
                      .slice()
                      .reverse()
                      .map((m) => {
                        const rec = recordById(m.record_id);
                        return (
                          <div key={m.id} className="flex items-start justify-between gap-3 py-3 text-xs">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-[#0F172A]">
                                <span className="font-semibold">{m.author_name}</span>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span className="font-mono-tabular font-semibold text-[#1D5CF0]">
                                  {rec?.reference || m.record_id}
                                </span>
                              </div>
                              <p className="mt-0.5 text-slate-600">{m.body}</p>
                              <div className="mt-1 font-mono-tabular text-[11px] text-slate-400">
                                {formatViewerTime(m.created_at)}
                              </div>
                            </div>
                            {rec && (
                              <button
                                type="button"
                                onClick={() => openRecordFromNotification(rec.id)}
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                Open
                              </button>
                            )}
                          </div>
                        );
                      })}
                    {visibleMessages.length === 0 && (
                      <p className="py-8 text-center text-xs text-slate-400">No messages yet.</p>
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
                      className="flex flex-wrap gap-2 pt-3 mt-2 border-t border-slate-100"
                    >
                      <select
                        value={visibleRecordIds.has(dashMsgRecordId) ? dashMsgRecordId : visibleRecords[0]?.id || ''}
                        onChange={(e) => setDashMsgRecordId(e.target.value)}
                        className="rounded-lg border border-slate-200 bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-mono-tabular text-slate-700"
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
                        placeholder="Write a message..."
                        className="flex-1 min-w-[160px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-[#0F172A]"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
                      >
                        <Send className="h-3 w-3" /> Send
                      </button>
                    </form>
                  )}
                </div>
              </div>
            </div>
          )}

          {page === 'Deliverables & Zip' && activeProfile.role === 'importer' && <DeliverablesView />}
          </div>
        </main>
      </div>

      {/* Modals */}
      {activeRFQ && (
        <RFQModal
          rfq={
            activeRFQ === 'new'
              ? null
              : records.find((r) => r.id === activeRFQ.id) || activeRFQ
          }
          suppliers={visibleSuppliers}
          catalogue={visibleProducts}
          priceHistory={priceHistory}
          transferredPoRefByLineId={transferredPoRefByRfqLineId}
          isStaff={isStaff}
          canWrite={has('orders')}
          canApprove={has('approve')}
          canQuote={has('quote')}
          currentUserName={activeProfile.name}
          onClose={() => setActiveRFQ(null)}
          onOpenConsolidator={isStaff && has('approve') ? () => setShowConsolidator(true) : undefined}
          onSaveRFQ={handleSaveRFQ}
          onApproveLines={handleApproveRFQLines}
        />
      )}

      {showConsolidator && (
        <ConsolidatePOModal
          rfqs={visibleRecords.filter((r) => r.kind === 'RFQ')}
          purchaseOrders={visibleRecords.filter((r) => r.kind === 'PO')}
          suppliers={visibleSuppliers}
          currentUserName={activeProfile.name}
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
          isStaff={isStaff}
          lockedSupplierId={isStaff ? null : activeProfile.supplier_id}
          initialPO={freightConsolidatorConfig.initialPO}
          initialLineIds={freightConsolidatorConfig.initialLineIds}
          initialShipment={freightConsolidatorConfig.initialShipment || null}
          prefillFromQuote={freightConsolidatorConfig.prefillFromQuote || null}
          onClose={() => setFreightConsolidatorConfig(null)}
          onSubmitConsolidation={handleConsolidatePOItemsToFreight}
          onRemoveAllocation={isImporterAdmin ? handleDeleteAllocation : undefined}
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
          linkedCustomDocs={getCustomDocsForRecord(activePO.id, visibleCustomDocs, customDocLinkIndex, 'PO')}
          recordById={visibleRecordById}
          isStaff={isStaff}
          canWriteOrders={has('orders')}
          canConfirm={has('confirm') || (isStaff && has('orders'))}
          canChat={has('chat')}
          canConsolidateFreight={isStaff ? has('shipping') || has('orders') : canSupplierShip}
          viewerTimezone={viewerLocation.timezone}
          currentUserName={activeProfile.name}
          onClose={() => setActivePOId(null)}
          onUpdateLines={handleUpdatePOLines}
          onConfirmLines={handleConfirmPOLines}
          onOpenConsolidateFreight={(po, preselectedIds) => {
            setFreightConsolidatorConfig({ initialPO: po, initialLineIds: preselectedIds });
          }}
          onOpenCustomDoc={(docId, recId) => openCustomDocsForRecord(recId, docId)}
          onViewAllCustomDocs={(recId) => openCustomDocsForRecord(recId)}
          onSendMessage={handleSendMessage}
          onLogDocument={(docType, docNum, po) => {
            logActivity(
              'Document',
              po.id,
              po.reference,
              'DOCUMENT_EXPORTED',
              `Generated ${docType} (${docNum}) for ${po.reference}.`,
              po.supplier_id,
            );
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
          linkedCustomDocs={getCustomDocsForRecord(activeShipment.id, visibleCustomDocs, customDocLinkIndex, 'Shipment')}
          recordById={visibleRecordById}
          isStaff={isStaff}
          canShip={isStaff ? has('shipping') : canSupplierShip}
          canConfirm={has('confirm') || (isStaff && has('shipping')) || canSupplierShip}
          viewerTimezone={viewerLocation.timezone}
          onClose={() => setActiveShipmentId(null)}
          onOpenCustomDoc={(docId, recId) => openCustomDocsForRecord(recId, docId)}
          onViewAllCustomDocs={(recId) => openCustomDocsForRecord(recId)}
          onAddAllocation={handleAddAllocation}
          onDeleteAllocation={isImporterAdmin ? handleDeleteAllocation : undefined}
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-[2px] p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl">
            <h2 className="text-lg font-bold text-[#0F172A]">Add Supplier</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const id = `sup-${Date.now()}`;
                const newSup: Supplier = { ...supForm, id, updated_at: new Date().toISOString() };
                runAsync(async () => {
                  await createSupplierInFirestore(newSup);
                  logActivity('Team', id, supForm.name, 'SUPPLIER_ADDED', `Added supplier ${supForm.name}.`, id);
                  setShowSupplierForm(null);
                  notify(`Added supplier ${supForm.name}.`);
                });
              }}
              className="space-y-3.5"
            >
              <label className="block text-xs font-semibold text-slate-700">
                Supplier Name *
                <input
                  required
                  value={supForm.name}
                  onChange={(e) => setSupForm({ ...supForm, name: e.target.value })}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0F172A]"
                />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                Country / City
                <input
                  value={supForm.country}
                  onChange={(e) => setSupForm({ ...supForm, country: e.target.value })}
                  placeholder="e.g. China (Yiwu)"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0F172A]"
                />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                Contact Email
                <input
                  type="email"
                  value={supForm.email}
                  onChange={(e) => setSupForm({ ...supForm, email: e.target.value })}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0F172A]"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSupplierForm(null)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
                >
                  Save Supplier
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg border border-slate-800 bg-[#0F172A] px-4 py-2.5 text-xs font-medium text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
