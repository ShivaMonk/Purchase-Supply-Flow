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
  Bell,
  Boxes,
  CheckCircle2,
  ClipboardList,
  Clock,
  Database,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
  FolderUp,
  LayoutDashboard,
  Layers,
  Lock,
  LogOut,
  MessageSquare,
  Plane,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Ship,
  Truck,
  Users,
  XCircle,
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
  createMessageInFirestore,
  createPaymentInstallmentInFirestore,
  createPriceHistoryBatch,
  createRecordInFirestore,
  createSupplierInFirestore,
  declineAccessRequestInFirestore,
  deleteCustomDocInFirestore,
  deleteProfileInFirestore,
  markAlertsSeenInFirestore,
  saveProductInFirestore,
  seedSampleTestDataToFirestore,
  submitAccessRequest,
  updateCustomDocReviewInFirestore,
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
  | 'Activity History'
  | 'Team'
  | 'Alerts'
  | 'Deliverables & Zip';

function sortDescByIso<T>(items: T[], getKey: (item: T) => string | undefined): T[] {
  return [...items].sort((a, b) => (getKey(b) || '').localeCompare(getKey(a) || ''));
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
  const [seedingBusy, setSeedingBusy] = useState(false);

  // Navigation & UI State
  const [page, setPage] = useState<NavPage>('Dashboard');
  const [searchQuery, setSearchQuery] = useState('');
  const [toast, setToast] = useState('');
  const [dashMsgRecordId, setDashMsgRecordId] = useState('');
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

  // 4. Subscribe to Firestore Business Collections ONLY After Admin-Approved Profile Is Verified
  const activeUid = activeProfile?.id || '';
  const activeRole = activeProfile?.role || '';
  const activeTeamRole = activeProfile?.team_role || '';
  const activeSupplierId = activeProfile?.supplier_id || '';
  const canViewPayments = has('payment_view');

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

  const supplierName = (id: string) => suppliers.find((s) => s.id === id)?.name || 'Unknown';
  const recordById = (id: string) => visibleRecords.find((r) => r.id === id);

  const openRecordFromNotification = (recordId: string) => {
    const rec = recordById(recordId);
    if (!rec) return;
    const unseenIds = visibleAlerts.filter((a) => a.record_id === recordId && !a.seen).map((a) => a.id);
    if (unseenIds.length) {
      runAsync(() => markAlertsSeenInFirestore(unseenIds));
    }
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
    patch: { role: BaseRole; team_role: TeamRole; supplier_id: string | null },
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
      }.`,
      patch.supplier_id || '',
    );
    notify(`Updated assignment for ${target.name}.`);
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
            return orig?.target !== undefined ? { ...l, target: orig.target } : l;
          })
        : data.lines;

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
  ) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const targetRfq = records.find((r) => r.id === rfqId);
    if (!targetRfq) return;

    const updatedLines = (targetRfq.rfq_lines || []).map((l) =>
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
    );

    runAsync(async () => {
      await updateRecordInFirestore(rfqId, {
        rfq_lines: updatedLines,
        updated_at: now,
      });
      if (decision === 'Negotiate') {
        await createAlertInFirestore({
          id: `al-neg-${Date.now()}`,
          record_id: rfqId,
          supplier_id: targetRfq.supplier_id,
          user_id: activeProfile.id,
          body: `${targetRfq.reference}: Importer marked ${lineIds.length} line(s) for Negotiation${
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
        `${decision} ${lineIds.length} product line(s) on ${targetRfq.reference}.`,
        targetRfq.supplier_id,
      );
      notify(`${decision} ${lineIds.length} RFQ line(s).`);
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
    const now = new Date().toISOString();
    const poId = `rec-po-${Date.now()}`;
    const poLines: POLine[] = payload.lines.map((l) => ({ ...l, po_id: poId }));
    const summary = summarizePOLines(poLines);
    const usedRfqLineIds = new Set(poLines.map((l) => l.source_rfq_line_id).filter(Boolean));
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

    runAsync(async () => {
      await createRecordInFirestore(newPO);
      for (const rfq of touchedRfqs) {
        const nextLines = (rfq.rfq_lines || []).map((l) =>
          usedRfqLineIds.has(l.id) ? { ...l, consolidated_po_id: poId } : l,
        );
        await updateRecordInFirestore(rfq.id, { rfq_lines: nextLines, updated_at: now });
      }
      await createPriceHistoryBatch(newPrices);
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
      notify(`Created ${payload.reference} from ${sourceRefs.length} RFQ(s).`);
    });
  };

  const handleUpdatePOLines = (poId: string, updatedLines: POLine[], summaryDesc: string) => {
    const now = new Date().toISOString();
    const summary = summarizePOLines(updatedLines);
    const po = records.find((r) => r.id === poId);
    runAsync(async () => {
      await updateRecordInFirestore(poId, {
        amount: formatPlainScaled(summary.totalAmountCents, 2),
        updated_at: now,
        po_lines: updatedLines,
      });
      logActivity('PO', poId, po?.reference || poId, 'PO_LINES_UPDATED', summaryDesc, po?.supplier_id);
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

    runAsync(async () => {
      await updateRecordInFirestore(poId, { po_lines: nextLines, updated_at: now });
      logActivity(
        'PO',
        poId,
        po.reference,
        `${party.toUpperCase()}_LINE_CONFIRM`,
        `${confirmed ? 'Confirmed' : 'Unconfirmed'} ${lineIds.length} ${party} line(s) on ${po.reference}.`,
        po.supplier_id,
      );
      notify(`${confirmed ? 'Confirmed' : 'Updated'} ${lineIds.length} line(s).`);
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
      newShipmentRecord = {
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
    } else {
      const existing = records.find((r) => r.id === targetShipmentId);
      targetRef = existing?.reference || targetShipmentId;
      if (isAir) targetContainerId = null;
    }

    const createdAllocs: Array<ShipmentAllocation & { supplier_id: string }> = payload.items.map((item, idx) => ({
      id: `alloc-${Date.now()}-${idx}`,
      shipment_id: targetShipmentId,
      supplier_id: payload.supplier_id,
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
      logActivity(
        'Shipment',
        targetShipmentId,
        targetRef,
        isAir ? 'PO_CONSOLIDATED_TO_AIR_FREIGHT' : 'PO_CONSOLIDATED_TO_CONTAINER',
        `Moved ${payload.items.length} PO line(s) to ${payload.freight_mode} ${targetRef} (${cargoSummary.totalUnits} units, ${cargoSummary.totalCartons} ctns, ${cargoSummary.grossKgText} kg GW / ${cargoSummary.netKgText} kg NW, ${cargoSummary.cbmText} CBM${
          isAir ? `, Chargeable ${cargoSummary.chargeableKgText} kg` : ''
        }).`,
        payload.supplier_id,
      );
      setFreightConsolidatorConfig(null);
      setActivePOId(null);
      setPage('Shipments');
      setActiveShipmentId(targetShipmentId);
      notify(
        `Consolidated ${payload.items.length} PO item(s) into ${payload.freight_mode} ${targetRef}: ${cargoSummary.totalUnits} units · ${cargoSummary.totalCartons} ctns · ${cargoSummary.grossKgText} kg · ${cargoSummary.cbmText} CBM.`,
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
    if (!activeProfile) return;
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
    const newClaim: SFRecord = {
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
    };

    runAsync(async () => {
      await createRecordInFirestore(newClaim);
      await createAlertInFirestore({
        id: `al-clm-${Date.now()}`,
        record_id: id,
        supplier_id: payload.supplier_id,
        user_id: activeProfile.id,
        body: `New Claim Ticket ${payload.reference} (${payload.priority}): ${payload.title}`,
        seen: false,
        created_at: now,
      });
      logActivity(
        'Claim',
        id,
        payload.reference,
        'CLAIM_TICKET_RAISED',
        `Raised claim ticket ${payload.reference} (${payload.claim_category}) with ${payload.attachments.length} attachment(s).`,
        payload.supplier_id,
      );
      notify(`Raised claim ticket ${payload.reference}.`);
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
          ? `Claim ${rec?.reference || ''} ${status.toLowerCase()} and moved to Closed Cases.`
          : `Claim status updated to ${status}.`,
      );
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
      <div className="classic-shell min-h-screen bg-[#F4F1EA] text-[#1C242B] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-[4px] border border-[#B8AE9A] border-t-4 border-t-[#1B365D] bg-white p-8 text-center space-y-3">
          <div className="text-[11px] font-semibold tracking-[0.14em] text-[#8C6D2E] uppercase">
            Global Waves Limited
          </div>
          <h1 className="text-xl font-bold text-[#1C242B]">SupplyFlow V2.2 Portal</h1>
          <p className="text-sm text-[#5C584F]">Verifying Firebase session and approved user profile...</p>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 2. GOOGLE SIGN-IN SCREEN (NO DEMO LOGIN)
  // =========================================================================
  if (!authUser) {
    return (
      <div className="classic-shell min-h-screen bg-[#F4F1EA] text-[#1C242B] flex items-center justify-center p-6">
        <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          <div className="rounded-[4px] border border-[#B8AE9A] border-t-4 border-t-[#1B365D] bg-white p-8 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <div className="border-b border-[#D5CEBE] pb-4">
                <div className="text-[11px] font-semibold tracking-[0.14em] text-[#8C6D2E] uppercase">
                  Global Waves Limited
                </div>
                <h1 className="mt-1.5 text-2xl font-bold text-[#1C242B]">SupplyFlow V2.2 Portal</h1>
                <p className="mt-1.5 text-sm text-[#5C584F]">
                  Sign in with your Google account. Access is gated behind an Importer Administration approved profile stored in Firebase Firestore.
                </p>
              </div>

              {authError && (
                <div className="rounded-[3px] border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-[#991B1B]">
                  {authError}
                </div>
              )}

              <button
                type="button"
                disabled={authBusy}
                onClick={() => void handleGoogleSignIn()}
                className="w-full inline-flex items-center justify-center gap-3 rounded-[3px] bg-[#1B365D] px-4 py-3 text-sm font-semibold text-white hover:bg-[#132744] disabled:opacity-50 transition-colors"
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

            <div className="rounded-[3px] border border-[#D5CEBE] bg-[#FAF8F4] p-3.5 text-xs text-[#5C584F] space-y-1">
              <div className="font-semibold text-[#1C242B] flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 text-[#1B365D]" /> Strict Role &amp; Tenant Governance
              </div>
              <p>
                New Google accounts cannot assign themselves a role or supplier ID. After signing in, submit an access request for Importer Administration approval.
              </p>
            </div>
          </div>

          <div className="rounded-[4px] border border-[#B8AE9A] border-t-4 border-t-[#1B2A41] bg-white p-8 space-y-4">
            <div className="border-b border-[#D5CEBE] pb-4">
              <h2 className="text-lg font-bold text-[#1C242B]">Access Roles &amp; Purchasing Scope</h2>
              <p className="text-xs text-[#5C584F] mt-1">
                Importer (max 5 seats) · Exporter / Supplier (max 5 seats) · Enforced in Firestore Security Rules
              </p>
            </div>
            <div className="space-y-3 text-xs text-[#36332C]">
              <div className="rounded-[3px] border border-[#D5CEBE] bg-[#FAF8F4] p-3 space-y-1">
                <div className="font-semibold text-[#1B365D]">Importer Administration</div>
                <p className="text-[#5C584F]">
                  Full oversight over Master Catalogue, RFQs, Multi-RFQ PO consolidation, Sea/Air Freight, Custom Docs, Payments, Claims, and Team approvals (NZ Timing).
                </p>
              </div>
              <div className="rounded-[3px] border border-[#D5CEBE] bg-[#FAF8F4] p-3 space-y-1">
                <div className="font-semibold text-[#1B365D]">Importer Employees (Purchasing / Accounts)</div>
                <p className="text-[#5C584F]">
                  Permission-scoped staff access across assigned purchasing, logistics, customs, and accounts registers (NZ Timing).
                </p>
              </div>
              <div className="rounded-[3px] border border-[#D5CEBE] bg-[#FAF8F4] p-3 space-y-1">
                <div className="font-semibold text-emerald-800">Supplier Portal (Isolated by Supplier ID)</div>
                <p className="text-[#5C584F]">
                  Firestore rules enforce that each supplier accesses only its own RFQs, Purchase Orders, Shipments, Customs Docs, Payments, and Claims (China Yiwu Timing).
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
      <div className="classic-shell min-h-screen bg-[#F4F1EA] text-[#1C242B] flex items-center justify-center p-6">
        <div className="w-full max-w-2xl rounded-[4px] border border-[#B8AE9A] border-t-4 border-t-[#1B365D] bg-white p-8 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#D5CEBE] pb-4">
            <div>
              <div className="text-[11px] font-semibold tracking-[0.14em] text-[#8C6D2E] uppercase">
                Global Waves Limited · Access Control
              </div>
              <h1 className="mt-1 text-2xl font-bold text-[#1C242B]">
                Administrator Approval Required
              </h1>
              <p className="mt-1 text-xs text-[#5C584F]">
                Signed in as <strong className="font-mono-tabular text-[#1C242B]">{authUser.email}</strong>
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 rounded-[3px] border border-[#B8AE9A] bg-[#FAF8F4] px-3 py-1.5 text-xs font-medium text-[#1C242B] hover:bg-[#EEE9DE]"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          </div>

          {isDeclined ? (
            <div className="rounded-[4px] border border-red-200 bg-red-50 p-4 space-y-2 text-xs text-[#991B1B]">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <XCircle className="h-4 w-4 shrink-0" /> Access Request Declined by Importer Administration
              </div>
              <p>
                {ownRequest?.review_note || 'Your Google account does not have an approved SupplyFlow profile.'}
              </p>
              <p className="text-[#5C584F]">
                Contact Global Waves Limited Importer Administration if you believe this was in error.
              </p>
            </div>
          ) : (
            <>
              {isPending ? (
                <div className="rounded-[4px] border border-[#D4B475] bg-[#FDF9F0] p-4 space-y-1.5 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-[#7C5B1A] text-sm">
                    <Clock className="h-4 w-4 shrink-0" /> Access Request Pending Administrator Review
                  </div>
                  <p className="text-[#5C584F]">
                    Your request has been saved in Firestore. Once Importer Administration approves your profile and assigns your role (and supplier company if applicable), this page will automatically unlock the portal.
                  </p>
                </div>
              ) : (
                <div className="rounded-[4px] border border-[#C4D0E2] bg-[#F2F5FA] p-4 space-y-1 text-xs text-[#1B365D]">
                  <div className="flex items-center gap-2 font-semibold text-sm">
                    <ShieldCheck className="h-4 w-4 shrink-0" /> Request an Approved SupplyFlow Profile
                  </div>
                  <p className="text-[#36332C]">
                    Submit your details below for Importer Administration review. Your role and supplier assignment are set strictly by an administrator after verification.
                  </p>
                </div>
              )}

              <form onSubmit={(e) => void handleSubmitAccessRequest(e)} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block text-xs font-semibold text-[#36332C]">
                    Full Name *
                    <input
                      required
                      value={reqName}
                      onChange={(e) => setReqName(e.target.value)}
                      placeholder="Your full name"
                      className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-[#36332C]">
                    Organization Side *
                    <select
                      value={reqSide}
                      onChange={(e) => {
                        const next = e.target.value as 'importer' | 'supplier';
                        setReqSide(next);
                        setReqCountry(next === 'supplier' ? 'China (Yiwu)' : 'New Zealand');
                      }}
                      className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-3 py-2 text-sm"
                    >
                      <option value="importer">Importer Side (Global Waves Limited)</option>
                      <option value="supplier">Exporter / Supplier Side</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block text-xs font-semibold text-[#36332C]">
                    Company / Department Note
                    <input
                      value={reqCompanyNote}
                      onChange={(e) => setReqCompanyNote(e.target.value)}
                      placeholder={reqSide === 'supplier' ? 'e.g. Pacific Rim Manufacturing Ltd' : 'e.g. Purchasing Desk'}
                      className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-[#36332C]">
                    Country Location &amp; Timezone *
                    <select
                      value={reqCountry}
                      onChange={(e) => setReqCountry(e.target.value)}
                      className="mt-1 w-full rounded-[3px] border border-[#B8AE9A] bg-white px-3 py-2 text-sm"
                    >
                      {COUNTRY_LOCATIONS.map((loc) => (
                        <option key={loc.country} value={loc.country}>
                          {loc.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {authError && <p className="text-xs font-medium text-[#991B1B]">{authError}</p>}

                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="text-[11px] text-[#6D675C]">
                    Permissions remain disabled until Importer Administration grants an approved profile.
                  </span>
                  <button
                    type="submit"
                    disabled={reqSaving}
                    className="inline-flex items-center gap-1.5 rounded-[3px] bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132744] disabled:opacity-50 whitespace-nowrap"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {reqSaving
                      ? 'Submitting...'
                      : isPending
                      ? 'Update Request Details'
                      : 'Submit Access Request'}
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
  // 4. APPROVED WORKSPACE (CLASSIC MARITIME & MERCHANT LEDGER)
  // =========================================================================
  const activePO = visibleRecords.find((r) => r.id === activePOId) || null;
  const activeShipment = visibleRecords.find((r) => r.id === activeShipmentId) || null;
  const pendingRequestCount = accessRequests.filter((r) => r.status === 'pending').length;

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
    {
      id: 'Team',
      label: pendingRequestCount > 0 ? `Team & Approvals (${pendingRequestCount})` : 'Team & Roles',
      icon: <Users className="h-4 w-4" />,
      show: isImporterAdmin,
    },
    {
      id: 'Deliverables & Zip',
      label: 'Deliverables & Zip',
      icon: <Archive className="h-4 w-4" />,
      show: activeProfile.role === 'importer',
    },
  ];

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
          <div className="mt-0.5 text-[11px] font-mono-tabular text-[#9FB0C7] truncate">{activeProfile.email}</div>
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
              onClick={() => void handleLogout()}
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
                      ? 'Purchasing, master catalogue SKUs, multi-RFQ consolidation, and partial container shipments synced to Firestore.'
                      : 'Review assigned RFQs, confirm Purchase Order lines, monitor container ETAs, and message Global Waves Limited.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isImporterAdmin && (
                    <button
                      type="button"
                      disabled={seedingBusy}
                      onClick={() => void handleSeedTestData()}
                      className="inline-flex items-center gap-1.5 rounded-[3px] border border-[#C5A059] bg-[#FDF9F0] px-3.5 py-2 text-xs font-semibold text-[#7C5B1A] hover:bg-[#F7EEDB] disabled:opacity-50 whitespace-nowrap"
                    >
                      <Database className="h-3.5 w-3.5" />
                      {seedingBusy ? 'Saving Test Records...' : 'Load Sample Test Records'}
                    </button>
                  )}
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

              {isImporterAdmin && records.length === 0 && suppliers.length === 0 && (
                <div className="rounded-[4px] border border-[#D4B475] bg-[#FDF9F0] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-semibold text-[#1C242B] text-sm">
                      Firestore Database Connected — Ready for Test Records
                    </div>
                    <p className="text-[#5C584F] mt-0.5">
                      Load the sample SupplyFlow V2.2 test dataset (suppliers, catalogue SKUs, RFQs, 110-line PO, sea container &amp; air freight shipments, customs docs, payments, and claims) directly into Firestore.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={seedingBusy}
                    onClick={() => void handleSeedTestData()}
                    className="inline-flex items-center gap-1.5 rounded-[3px] bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132744] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Database className="h-3.5 w-3.5" />
                    {seedingBusy ? 'Loading...' : 'Seed Sample Test Data'}
                  </button>
                </div>
              )}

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
                        onClick={() => runAsync(() => markAlertsSeenInFirestore(unreadAlerts.map((a) => a.id)))}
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
                      {visibleRecords.filter((r) => r.kind === 'PO').length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-4 py-6 text-center text-xs text-[#5C584F]">
                            No Purchase Orders saved in Firestore yet.
                          </td>
                        </tr>
                      )}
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
                    {filteredTableRecords('RFQ').length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-sm text-[#5C584F]">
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
                    {filteredTableRecords('PO').length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-sm text-[#5C584F]">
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
                  <p className="mt-0.5 text-sm text-[#5C584F]">
                    Supplier directory with strict Firestore rule-enforced tenant isolation per supplier ID.
                  </p>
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
                  Every edit and operation saves the user name, date, time, and respective country location in Firestore. Currently displaying viewer times in{' '}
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
            <div className="space-y-4">
              <div className="flex items-end justify-between border-b border-[#D5CEBE] pb-4">
                <h1 className="text-[26px] font-bold text-[#1C242B]">Notifications</h1>
                <button
                  onClick={() => runAsync(() => markAlertsSeenInFirestore(unreadAlerts.map((a) => a.id)))}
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
                const newSup: Supplier = { ...supForm, id, updated_at: new Date().toISOString() };
                runAsync(async () => {
                  await createSupplierInFirestore(newSup);
                  logActivity('Team', id, supForm.name, 'SUPPLIER_ADDED', `Added supplier ${supForm.name}.`, id);
                  setShowSupplierForm(null);
                  notify(`Added supplier ${supForm.name}.`);
                });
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
                <button
                  type="button"
                  onClick={() => setShowSupplierForm(null)}
                  className="rounded-[3px] border border-[#B8AE9A] bg-[#FAF8F4] px-4 py-2 text-xs font-medium text-[#1C242B] hover:bg-[#EEE9DE]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-[3px] bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132744]"
                >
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
