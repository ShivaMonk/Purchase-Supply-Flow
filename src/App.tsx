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
  AlertTriangle,
  Archive,
  BadgeDollarSign,
  Bell,
  Boxes,
  Building2,
  Calculator,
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
  Menu,
  MessageSquare,
  Package,
  Plane,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Ship,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  EmptyState,
  ModalDialog,
  PageHeader,
  SFBanner,
  SFButton,
  StatusBadge,
  SummaryCard,
  SurfaceCard,
  TableToolbar,
  UnderlineTabs,
} from './components/ui/SupplyFlowUI';
import { CatalogueView } from './components/CatalogueView';
import { ClaimsView } from './components/ClaimsView';
import { ConsolidateFreightModal, type FreightConsolidationPayload } from './components/ConsolidateFreightModal';
import { ConsolidatePOModal } from './components/ConsolidatePOModal';
import { CustomDocsView } from './components/CustomDocsView';
import { DashboardView } from './components/DashboardView';
import { DeliverablesView } from './components/DeliverablesView';
import { FreightQuotesView, type FreightQuoteSubmitPayload } from './components/FreightQuotesView';
import { LandedCostView } from './components/LandedCostView';
import {
  PaymentsView,
  type ApproveInvoiceSubmissionPayload,
  type RecordPaymentFormPayload,
  type SupplierPaymentUploadPayload,
} from './components/PaymentsView';
import { PODetailModal } from './components/PODetailModal';
import { ReadyToShipPanel } from './components/ReadyToShipPanel';
import { RFQModal } from './components/RFQModal';
import { SettingsTestDataView } from './components/SettingsTestDataView';
import { ShipmentModal, type ReceivingLineDraft } from './components/ShipmentModal';
import { SupplierCreditsView } from './components/SupplierCreditsView';
import { TeamManagementView } from './components/TeamManagementView';
import {
  analyzePoPlaceholderLineSku,
  applyResolvedRfqLineSkuForApproval,
  buildGlobalSearchMatches,
  getProductSupplierIds,
  getProductSupplierMappings,
  isConfirmedPurchaseOrder,
  isNewSkuPlaceholder,
  matchRecordSearch,
  normalizeSku,
  type CleanupCandidate,
  type RfqLineApprovalOverride,
} from './lib/catalogueEngine';
import {
  calculateFreightConsolidationSummary,
  formatPlainScaled,
  moneyText,
  roundedCents,
  summarizePOLines,
} from './lib/calculations';
import { buildCustomDocLinkIndex, getCustomDocsForRecord } from './lib/customDocLinks';
import { buildDraftBillOfLadingXlsx, triggerBytesDownload } from './lib/excelBL';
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
  classifyRfqWorkflowFlags,
  computeRfqListMetrics,
  filterAndSortRfqs,
  getRfqLinkedPOs,
  getRfqQuotedTotalDisplay,
  getRfqRowNextAction,
  type RFQListFilterStatus,
} from './lib/rfqViewHelpers';
import {
  bindPrivateFilesIfUnboundInFirestore,
  bindPrivateFilesToRecord,
  triggerAuthorizedDownload,
} from './lib/fileUpload';
import {
  computeTabNotifications,
  loadTabLastSeenMap,
  saveTabLastSeenMap,
} from './lib/notifications';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './lib/firebase';
import {
  allocateReadyItemsTransactionInFirestore,
  approveAccessRequestInFirestore,
  approveSupplierInvoiceSubmissionInFirestore,
  archiveOrRestoreProductInFirestore,
  archiveProductsBatchInFirestore,
  attachSupplierReceiptToTransactionInFirestore,
  bootstrapAdminProfile,
  confirmPaymentInstallmentInFirestore,
  confirmSupplierSkuIdentityInFirestore,
  createActivityInFirestore,
  createAlertInFirestore,
  createCustomDocInFirestore,
  createFreightQuoteInFirestore,
  createMessageInFirestore,
  createPaymentSubmissionInFirestore,
  createPriceHistoryBatch,
  createRecordInFirestore,
  createShipmentBookingInFirestore,
  createSupplierInFirestore,
  declineAccessRequestInFirestore,
  deleteAllocationInFirestore,
  deleteCustomDocInFirestore,
  deleteProfileInFirestore,
  deleteShipmentExpenseInFirestore,
  executeAdminTestDataCleanupInFirestore,
  extractRfqTargetsByLineId,
  finaliseLandedCostBatchInFirestore,
  markAlertsSeenInFirestore,
  reconcileOverpaidInvoiceInFirestore,
  recordPaymentTransactionInFirestore,
  recordShipmentReceivingBatchInFirestore,
  rejectPaymentSubmissionInFirestore,
  repairPoPlaceholderSkuInFirestore,
  reuploadCustomDocInFirestore,
  reversePaymentTransactionInFirestore,
  saveLandedCostSheetInFirestore,
  saveProductInFirestore,
  saveRfqPrivateTargetsInFirestore,
  saveShipmentExpenseInFirestore,
  submitAccessRequest,
  submitClaimOutcomeBatchInFirestore,
  supplierProductToCatalogueView,
  syncConfirmedPoToCatalogueTransactionInFirestore,
  transferAllocationInFirestore,
  updateClaimWorkflowBatchInFirestore,
  updateCustomDocReviewInFirestore,
  updateFreightQuoteInFirestore,
  updateProfileInFirestore,
  updateRecordInFirestore,
} from './lib/firestoreStore';
import {
  CONTAINER_CAPACITY_SPECS,
  calculateContainerUtilisation,
  derivePOHeaderStatus,
  getPOLineQuantityBreakdown,
  getReadyToShipItems,
  getShipmentWorkflowTab,
  isPoOpenForRfqConsolidation,
  isRfqLineQuoted,
  isShipmentEligibleForAllocation,
  isShipmentInDraftPlanning,
  isShipmentLockedForEdits,
  parsePositiveQty,
  type ShipmentsWorkflowTab,
} from './lib/procurementWorkflow';
import {
  computeClaimProgress,
  deterministicCreditId,
  deterministicReplacementId,
  extractClaimItemInfo,
  formatClaimActionError,
  isClosedClaimStatus,
  isEligibleReplacementShipment,
  isShipmentInTransitStatus,
  PENDING_SHIPMENT_LABEL,
  resolveNextStatusAfterSupplierOutcome,
  validateClaimOutcomeInput,
} from './lib/claimOutcome';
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
  resolveBrowserLocation,
  resolveUserLocation,
  formatCalendarDate,
  timezoneForCountry,
} from './lib/timezone';
import type {
  AccessRequest,
  ActivityEntry,
  AlertItem,
  BaseRole,
  CatalogueProduct,
  ClaimOutcome,
  ClaimReplacementRecord,
  ContainerRecord,
  CurrencyCode,
  CustomDocument,
  FreightMode,
  FreightQuote,
  LandedCostSheet,
  MediaAttachment,
  MessageItem,
  NavPage,
  PaymentInstallment,
  PaymentSubmission,
  PermissionKey,
  POLine,
  PriceHistoryEntry,
  RFQLine,
  RfqPrivateTargetsRecord,
  SFRecord,
  ShipmentAllocation,
  ShipmentExpense,
  SkuLandedCostHistoryEntry,
  Supplier,
  SupplierCreditRecord,
  SupplierProductRecord,
  SupplierSkuMapping,
  TeamRole,
  UserProfile,
} from './lib/types';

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
  const inFlightClaimIdsRef = useRef<Set<string>>(new Set());
  const checkedPrivateFileBindingsRef = useRef<Set<string>>(new Set());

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
  const [productsLoaded, setProductsLoaded] = useState(false);
  const [priceHistory, setPriceHistory] = useState<PriceHistoryEntry[]>([]);
  const [records, setRecords] = useState<SFRecord[]>([]);
  const [rfqPrivateTargets, setRfqPrivateTargets] = useState<Record<string, Record<string, string>>>({});
  const [allocations, setAllocations] = useState<ShipmentAllocation[]>([]);
  const [customDocs, setCustomDocs] = useState<CustomDocument[]>([]);
  const [paymentInstallments, setPaymentInstallments] = useState<PaymentInstallment[]>([]);
  const [paymentSubmissions, setPaymentSubmissions] = useState<PaymentSubmission[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [freightQuotes, setFreightQuotes] = useState<FreightQuote[]>([]);
  const [supplierCredits, setSupplierCredits] = useState<SupplierCreditRecord[]>([]);
  const [claimReplacements, setClaimReplacements] = useState<ClaimReplacementRecord[]>([]);
  // Importer-only confidential Landed Cost collections (NEVER subscribed for suppliers)
  const [landedCostSheets, setLandedCostSheets] = useState<LandedCostSheet[]>([]);
  const [shipmentExpenses, setShipmentExpenses] = useState<ShipmentExpense[]>([]);
  const [skuCostHistory, setSkuCostHistory] = useState<SkuLandedCostHistoryEntry[]>([]);
  // Module-scoped non-crashing listener errors + manual retry nonce
  const [moduleErrors, setModuleErrors] = useState<
    Record<string, { label: string; path: string; operation: OperationType; message: string }>
  >({});
  const [subRetryNonce, setSubRetryNonce] = useState(0);

  // Navigation & UI State
  const [page, setPage] = useState<NavPage>('Dashboard');
  const [tabLastSeenAt, setTabLastSeenAt] = useState<Partial<Record<NavPage, string>>>({});
  const [shipmentsTab, setShipmentsTab] = useState<ShipmentsWorkflowTab>('planning');
  const [searchQuery, setSearchQuery] = useState('');
  const [globalSearch, setGlobalSearch] = useState('');
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [supplierSearch, setSupplierSearch] = useState('');
  const [activitySearch, setActivitySearch] = useState('');
  const [activityEntityFilter, setActivityEntityFilter] = useState('All');
  const [alertViewFilter, setAlertViewFilter] = useState<'all' | 'unread'>('all');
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
  const [activeClaimIdToOpen, setActiveClaimIdToOpen] = useState<string | null>(null);
  const [showConsolidator, setShowConsolidator] = useState(false);
  const [freightConsolidatorConfig, setFreightConsolidatorConfig] = useState<{
    initialPO: SFRecord | null;
    initialLineIds: string[];
    initialQtyByLineId?: Record<string, string>;
    initialShipment?: SFRecord | null;
    initialTargetMode?: 'existing' | 'new';
    lockMode?: 'existing' | 'new';
    prefillFromQuote?: FreightQuote | null;
  } | null>(null);
  const [shipmentModeFilter, setShipmentModeFilter] = useState<'All' | FreightMode>('All');
  const [rfqSearchQuery, setRfqSearchQuery] = useState('');
  const [rfqStatusFilter, setRfqStatusFilter] = useState<RFQListFilterStatus>('All');
  const [poStatusFilter, setPoStatusFilter] = useState<'All' | 'In Production' | 'Confirmed' | 'Completed'>('All');
  const [showSupplierForm, setShowSupplierForm] = useState<Supplier | null | 'new'>(null);
  const [supForm, setSupForm] = useState({ name: '', country: '', email: '' });
  const [catalogueInitialSearch, setCatalogueInitialSearch] = useState('');
  const [catalogueInitialProductId, setCatalogueInitialProductId] = useState<string | null>(null);

  const activeUnsubsRef = useRef<Set<Unsubscribe>>(new Set());
  const signingOutRef = useRef(false);
  const inFlightCatalogueSyncPoIdsRef = useRef<Set<string>>(new Set());
  const failedCatalogueSyncSignatureRef = useRef<Map<string, string>>(new Map());
  const inFlightPoSkuRepairRef = useRef<Set<string>>(new Set());
  const attemptedPoSkuRepairSigRef = useRef<Map<string, string>>(new Map());

  const trackUnsub = (unsub: Unsubscribe): Unsubscribe => {
    activeUnsubsRef.current.add(unsub);
    return () => {
      activeUnsubsRef.current.delete(unsub);
      unsub();
    };
  };

  // Surface captured Firestore errors cleanly to React ErrorBoundary
  if (fatalError) {
    throw fatalError;
  }

  const clearModuleError = (moduleKey: string) => {
    setModuleErrors((prev) => {
      if (!(moduleKey in prev)) return prev;
      const next = { ...prev };
      delete next[moduleKey];
      return next;
    });
  };

  const reportModuleSnapshotError =
    (moduleKey: string, label: string, op: OperationType, path: string) => (error: unknown) => {
      if (signingOutRef.current || !auth.currentUser) {
        return;
      }
      const rawMessage = error instanceof Error ? error.message : String(error);
      try {
        handleFirestoreError(error, op, path);
      } catch {
        // Structured JSON diagnostic already emitted to console by handleFirestoreError.
        // Record error per-module so a single failed query never crashes the entire portal.
      }
      const friendlyMessage = /missing or insufficient permissions|permission-denied/i.test(rawMessage)
        ? `Access restricted while loading ${label} (${path}). Verify your account role and supplier assignment, then retry.`
        : `Unable to load ${label} (${path}): ${rawMessage}`;
      setModuleErrors((prev) => ({
        ...prev,
        [moduleKey]: { label, path, operation: op, message: friendlyMessage },
      }));
    };

  const reportSnapshotError = (op: OperationType, path: string) => (error: unknown) => {
    if (signingOutRef.current || !auth.currentUser) {
      return;
    }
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
        setProductsLoaded(false);
        setPriceHistory([]);
        setRecords([]);
        setRfqPrivateTargets({});
        setAllocations([]);
        setCustomDocs([]);
        setPaymentInstallments([]);
        setPaymentSubmissions([]);
        setAlerts([]);
        setMessages([]);
        setActivity([]);
        setFreightQuotes([]);
        setSupplierCredits([]);
        setClaimReplacements([]);
        setLandedCostSheets([]);
        setShipmentExpenses([]);
        setSkuCostHistory([]);
        setModuleErrors({});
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
    const unsubProfile = trackUnsub(
      onSnapshot(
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
      ),
    );

    const requestPath = `access_requests/${authUser.uid}`;
    const unsubRequest = trackUnsub(
      onSnapshot(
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
      ),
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
  const canSupplierShip = !isStaff && has('shipping');
  const canAutoConfirmDraftPO =
    isImporterAdmin || (isStaff ? has('orders') || has('confirm') : has('confirm') || has('production'));

  // 4. Subscribe to Firestore Business Collections ONLY After Admin-Approved Profile Is Verified
  const activeUid = activeProfile?.id || '';
  const activeRole = activeProfile?.role || '';
  const activeTeamRole = activeProfile?.team_role || '';
  const activeSupplierId = activeProfile?.supplier_id || '';
  const canViewPayments = has('payment_view') || has('payment_write') || has('claims');

  useEffect(() => {
    // Strictly wait for Firebase Auth, verified email, loaded user profile, and valid role/company mapping
    if (!authReady || !authUser || !authUser.emailVerified || !profileLoaded || !activeUid || !activeRole) {
      return;
    }
    const isStaffMode = activeRole === 'importer' || activeRole === 'employee';
    const isAdminMode = activeRole === 'importer' && activeTeamRole === 'admin';

    if (!isStaffMode && !activeSupplierId) return;

    setModuleErrors({});
    setProductsLoaded(false);

    const unsubs: Unsubscribe[] = [];
    const addSub = (u: Unsubscribe) => {
      unsubs.push(trackUnsub(u));
    };

    // Suppliers
    if (isStaffMode) {
      addSub(
        onSnapshot(
          collection(db, 'suppliers'),
          (snap) => {
            clearModuleError('suppliers');
            const list = snap.docs.map((d) => d.data() as Supplier);
            setSuppliers(list.sort((a, b) => a.name.localeCompare(b.name)));
          },
          reportModuleSnapshotError('suppliers', 'Suppliers', OperationType.LIST, 'suppliers'),
        ),
      );
    } else {
      addSub(
        onSnapshot(
          doc(db, 'suppliers', activeSupplierId),
          (snap) => {
            clearModuleError('suppliers');
            setSuppliers(snap.exists() ? [snap.data() as Supplier] : []);
          },
          reportModuleSnapshotError(
            'suppliers',
            'Supplier Company Profile',
            OperationType.GET,
            `suppliers/${activeSupplierId}`,
          ),
        ),
      );
    }

    const scopedQuery = (colName: string) =>
      isStaffMode
        ? collection(db, colName)
        : query(collection(db, colName), where('supplier_id', '==', activeSupplierId));

    // Product Catalogue:
    // - Importer staff receive full master catalogue from /products
    // - Suppliers query ONLY their own assigned products via provable equality constraints:
    //   1) /products where supplier_id == activeSupplierId (single-supplier products, incl. existing 117 records)
    //   2) /supplier_products where supplier_id == activeSupplierId (strictly tenant-isolated multi-supplier projections)
    if (isStaffMode) {
      addSub(
        onSnapshot(
          collection(db, 'products'),
          (snap) => {
            clearModuleError('products');
            setProducts(sortDescByIso(snap.docs.map((d) => d.data() as CatalogueProduct), (x) => x.updated_at));
            setProductsLoaded(true);
          },
          (err) => {
            setProductsLoaded(true);
            reportModuleSnapshotError('products', 'Master Product Catalogue', OperationType.LIST, 'products')(err);
          },
        ),
      );
    } else {
      const legacySingleSupplierMap = new Map<string, CatalogueProduct>();
      const isolatedSupplierProductMap = new Map<string, CatalogueProduct>();
      let primarySettled = false;
      let projectionSettled = false;

      const stripCrossSupplierFields = (p: CatalogueProduct): CatalogueProduct => ({
        ...p,
        supplier_ids: [activeSupplierId],
        supplier_sku_mappings: undefined,
        purchase_summary: undefined,
      });

      const publishMergedSupplierProducts = () => {
        const merged = new Map<string, CatalogueProduct>();
        legacySingleSupplierMap.forEach((v, k) => merged.set(k, stripCrossSupplierFields(v)));
        // Prefer isolated /supplier_products projection when present
        isolatedSupplierProductMap.forEach((v, k) => merged.set(k, v));
        setProducts(sortDescByIso(Array.from(merged.values()), (x) => x.updated_at));
        if (primarySettled || projectionSettled) {
          setProductsLoaded(true);
        }
      };

      addSub(
        onSnapshot(
          query(collection(db, 'products'), where('supplier_id', '==', activeSupplierId)),
          (snap) => {
            primarySettled = true;
            clearModuleError('products');
            legacySingleSupplierMap.clear();
            snap.docs.forEach((d) => legacySingleSupplierMap.set(d.id, d.data() as CatalogueProduct));
            publishMergedSupplierProducts();
          },
          (err) => {
            primarySettled = true;
            setProductsLoaded(true);
            reportModuleSnapshotError('products', 'My Linked Products', OperationType.LIST, 'products')(err);
          },
        ),
      );

      addSub(
        onSnapshot(
          query(collection(db, 'supplier_products'), where('supplier_id', '==', activeSupplierId)),
          (snap) => {
            projectionSettled = true;
            clearModuleError('supplier_products');
            isolatedSupplierProductMap.clear();
            snap.docs.forEach((d) => {
              const sp = d.data() as SupplierProductRecord;
              if (sp.product_id) {
                isolatedSupplierProductMap.set(sp.product_id, supplierProductToCatalogueView(sp));
              }
            });
            publishMergedSupplierProducts();
          },
          (err) => {
            projectionSettled = true;
            setProductsLoaded(true);
            reportModuleSnapshotError(
              'supplier_products',
              'Assigned Supplier Products',
              OperationType.LIST,
              'supplier_products',
            )(err);
          },
        ),
      );
    }

    addSub(
      onSnapshot(
        scopedQuery('price_history'),
        (snap) => {
          clearModuleError('price_history');
          setPriceHistory(sortDescByIso(snap.docs.map((d) => d.data() as PriceHistoryEntry), (x) => x.recorded_at));
        },
        reportModuleSnapshotError('price_history', 'Price History', OperationType.LIST, 'price_history'),
      ),
    );

    addSub(
      onSnapshot(
        scopedQuery('records'),
        (snap) => {
          clearModuleError('records');
          setRecords(sortDescByIso(snap.docs.map((d) => d.data() as SFRecord), (x) => x.updated_at));
        },
        reportModuleSnapshotError('records', 'Operational Records', OperationType.LIST, 'records'),
      ),
    );

    addSub(
      onSnapshot(
        scopedQuery('allocations'),
        (snap) => {
          clearModuleError('allocations');
          setAllocations(sortDescByIso(snap.docs.map((d) => d.data() as ShipmentAllocation), (x) => x.created_at));
        },
        reportModuleSnapshotError('allocations', 'Shipment Allocations', OperationType.LIST, 'allocations'),
      ),
    );

    addSub(
      onSnapshot(
        scopedQuery('custom_docs'),
        (snap) => {
          clearModuleError('custom_docs');
          setCustomDocs(sortDescByIso(snap.docs.map((d) => d.data() as CustomDocument), (x) => x.uploaded_at));
        },
        reportModuleSnapshotError('custom_docs', 'Customs Documents', OperationType.LIST, 'custom_docs'),
      ),
    );

    if (!isStaffMode || canViewPayments) {
      addSub(
        onSnapshot(
          scopedQuery('payment_installments'),
          (snap) => {
            clearModuleError('payment_installments');
            setPaymentInstallments(
              sortDescByIso(snap.docs.map((d) => d.data() as PaymentInstallment), (x) => x.recorded_at),
            );
          },
          reportModuleSnapshotError(
            'payment_installments',
            'Payments',
            OperationType.LIST,
            'payment_installments',
          ),
        ),
      );
      addSub(
        onSnapshot(
          scopedQuery('payment_submissions'),
          (snap) => {
            clearModuleError('payment_submissions');
            setPaymentSubmissions(
              sortDescByIso(snap.docs.map((d) => d.data() as PaymentSubmission), (x) => x.submitted_at),
            );
          },
          reportModuleSnapshotError(
            'payment_submissions',
            'Payment Uploads',
            OperationType.LIST,
            'payment_submissions',
          ),
        ),
      );
    } else {
      setPaymentInstallments([]);
      setPaymentSubmissions([]);
    }

    addSub(
      onSnapshot(
        scopedQuery('alerts'),
        (snap) => {
          clearModuleError('alerts');
          setAlerts(sortDescByIso(snap.docs.map((d) => d.data() as AlertItem), (x) => x.created_at));
        },
        reportModuleSnapshotError('alerts', 'Notifications & Alerts', OperationType.LIST, 'alerts'),
      ),
    );

    addSub(
      onSnapshot(
        scopedQuery('messages'),
        (snap) => {
          clearModuleError('messages');
          const list = snap.docs.map((d) => d.data() as MessageItem);
          setMessages(list.sort((a, b) => (a.created_at || '').localeCompare(b.created_at || '')));
        },
        reportModuleSnapshotError('messages', 'Messages', OperationType.LIST, 'messages'),
      ),
    );

    addSub(
      onSnapshot(
        scopedQuery('activity'),
        (snap) => {
          clearModuleError('activity');
          setActivity(sortDescByIso(snap.docs.map((d) => d.data() as ActivityEntry), (x) => x.happened_at));
        },
        reportModuleSnapshotError('activity', 'Activity Log', OperationType.LIST, 'activity'),
      ),
    );

    addSub(
      onSnapshot(
        scopedQuery('freight_quotes'),
        (snap) => {
          clearModuleError('freight_quotes');
          setFreightQuotes(sortDescByIso(snap.docs.map((d) => d.data() as FreightQuote), (x) => x.updated_at));
        },
        reportModuleSnapshotError('freight_quotes', 'Freight Quotes', OperationType.LIST, 'freight_quotes'),
      ),
    );

    addSub(
      onSnapshot(
        scopedQuery('supplier_credits'),
        (snap) => {
          clearModuleError('supplier_credits');
          setSupplierCredits(
            sortDescByIso(snap.docs.map((d) => d.data() as SupplierCreditRecord), (x) => x.submitted_at),
          );
        },
        reportModuleSnapshotError('supplier_credits', 'Supplier Credits', OperationType.LIST, 'supplier_credits'),
      ),
    );

    addSub(
      onSnapshot(
        scopedQuery('claim_replacements'),
        (snap) => {
          clearModuleError('claim_replacements');
          setClaimReplacements(
            sortDescByIso(snap.docs.map((d) => d.data() as ClaimReplacementRecord), (x) => x.submitted_at),
          );
        },
        reportModuleSnapshotError(
          'claim_replacements',
          'Claim Replacements',
          OperationType.LIST,
          'claim_replacements',
        ),
      ),
    );

    // Importer-Only Confidential Subscriptions (NEVER attached for suppliers)
    if (isStaffMode) {
      addSub(
        onSnapshot(
          collection(db, 'rfq_private_targets'),
          (snap) => {
            clearModuleError('rfq_private_targets');
            const byRfq: Record<string, Record<string, string>> = {};
            snap.docs.forEach((d) => {
              const data = d.data() as RfqPrivateTargetsRecord;
              if (data.rfq_id && data.targets_by_line_id) {
                byRfq[data.rfq_id] = data.targets_by_line_id;
              }
            });
            setRfqPrivateTargets(byRfq);
          },
          reportModuleSnapshotError(
            'rfq_private_targets',
            'Private RFQ Targets',
            OperationType.LIST,
            'rfq_private_targets',
          ),
        ),
      );
      addSub(
        onSnapshot(
          collection(db, 'landed_cost_sheets'),
          (snap) => {
            clearModuleError('landed_cost_sheets');
            setLandedCostSheets(
              sortDescByIso(snap.docs.map((d) => d.data() as LandedCostSheet), (x) => x.updated_at),
            );
          },
          reportModuleSnapshotError(
            'landed_cost_sheets',
            'Landed Cost Sheets',
            OperationType.LIST,
            'landed_cost_sheets',
          ),
        ),
      );
      addSub(
        onSnapshot(
          collection(db, 'shipment_expenses'),
          (snap) => {
            clearModuleError('shipment_expenses');
            setShipmentExpenses(
              sortDescByIso(snap.docs.map((d) => d.data() as ShipmentExpense), (x) => x.updated_at),
            );
          },
          reportModuleSnapshotError(
            'shipment_expenses',
            'Shipment Expenses',
            OperationType.LIST,
            'shipment_expenses',
          ),
        ),
      );
      addSub(
        onSnapshot(
          collection(db, 'sku_landed_cost_history'),
          (snap) => {
            clearModuleError('sku_landed_cost_history');
            setSkuCostHistory(
              sortDescByIso(snap.docs.map((d) => d.data() as SkuLandedCostHistoryEntry), (x) => x.recorded_at),
            );
          },
          reportModuleSnapshotError(
            'sku_landed_cost_history',
            'SKU Landed Cost History',
            OperationType.LIST,
            'sku_landed_cost_history',
          ),
        ),
      );
    } else {
      setRfqPrivateTargets({});
      setLandedCostSheets([]);
      setShipmentExpenses([]);
      setSkuCostHistory([]);
    }

    // Importer Admin Team & Approval Queue Subscriptions
    if (isAdminMode) {
      addSub(
        onSnapshot(
          collection(db, 'profiles'),
          (snap) => {
            clearModuleError('profiles');
            setProfiles(sortDescByIso(snap.docs.map((d) => d.data() as UserProfile), (x) => x.updated_at));
          },
          reportModuleSnapshotError('profiles', 'Team Profiles', OperationType.LIST, 'profiles'),
        ),
      );
      addSub(
        onSnapshot(
          collection(db, 'access_requests'),
          (snap) => {
            clearModuleError('access_requests');
            setAccessRequests(snap.docs.map((d) => d.data() as AccessRequest));
          },
          reportModuleSnapshotError('access_requests', 'Access Requests', OperationType.LIST, 'access_requests'),
        ),
      );
    } else {
      setProfiles(activeProfile ? [activeProfile] : []);
      setAccessRequests([]);
    }

    return () => {
      for (const u of unsubs) u();
    };
  }, [
    authReady,
    authUser,
    profileLoaded,
    activeUid,
    activeRole,
    activeTeamRole,
    activeSupplierId,
    canViewPayments,
    subRetryNonce,
  ]);

  // Strict route guards: never allow non-staff onto Landed Cost or non-admins onto Settings
  useEffect(() => {
    if (activeProfile && !isStaff && page === 'Landed Cost') {
      setPage('Dashboard');
    }
    if (activeProfile && !isImporterAdmin && page === 'Settings') {
      setPage('Dashboard');
    }
  }, [activeProfile, isStaff, isImporterAdmin, page]);

  useEffect(() => {
    if (!activeUid) {
      setTabLastSeenAt({});
      return;
    }
    setTabLastSeenAt(loadTabLastSeenMap(activeUid));
  }, [activeUid]);

  useEffect(() => {
    if (!activeUid) return;
    const nowIso = new Date().toISOString();
    setTabLastSeenAt((prev) => {
      const next = { ...prev, [page]: nowIso };
      saveTabLastSeenMap(activeUid, next);
      return next;
    });
  }, [activeUid, page, activity.length, messages.length]);

  const viewerLocation = useMemo(
    () => resolveBrowserLocation(clockNow),
    [clockNow],
  );
  const liveTiming = useMemo(
    () => getLiveTimingSummary(activeProfile, suppliers, clockNow, viewerLocation.timezone),
    [activeProfile, suppliers, clockNow, viewerLocation.timezone],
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
    meta?: { previous_status?: string; new_status?: string; quantity_change?: string },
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
      actor_company: isStaff ? 'Global Waves Limited' : suppliers.find((s) => s.id === activeProfile.supplier_id)?.name,
      actor_country: actorLoc.country,
      actor_timezone: actorLoc.timezone,
      actor_local_datetime: localDt,
      supplier_id: derivedSupplierId,
      entity_type: entityType,
      entity_id: entityId,
      entity_ref: entityRef,
      action,
      previous_status: meta?.previous_status,
      new_status: meta?.new_status,
      quantity_change: meta?.quantity_change,
      summary,
    };
    runAsync(() => createActivityInFirestore(entry));
  };

  // Defense-in-depth client filtering + Importer-only private RFQ target price hydration
  const visibleRecords = useMemo(() => {
    if (!activeProfile) return [];
    return records
      .filter((r) => canAccessRecord(activeProfile, r.supplier_id))
      .map((rec) => {
        if (rec.kind !== 'RFQ' || !Array.isArray(rec.rfq_lines)) return rec;
        if (!isStaff) {
          // Defense-in-depth: never expose target prices to suppliers even on legacy RFQ docs
          return {
            ...rec,
            rfq_lines: rec.rfq_lines.map(({ target: _t, ...safeLine }) => safeLine),
          };
        }
        const privateTargets = rfqPrivateTargets[rec.id];
        if (!privateTargets) return rec;
        return {
          ...rec,
          rfq_lines: rec.rfq_lines.map((line) => ({
            ...line,
            target: privateTargets[line.id] !== undefined ? privateTargets[line.id] : line.target,
          })),
        };
      });
  }, [records, activeProfile, isStaff, rfqPrivateTargets]);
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
    () =>
      activeProfile
        ? products.filter(
            (p) =>
              canAccessRecord(activeProfile, p.supplier_id) ||
              Boolean(activeProfile.supplier_id && getProductSupplierIds(p).includes(activeProfile.supplier_id)),
          )
        : [],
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
  const visiblePaymentSubmissions = useMemo(
    () => (activeProfile ? paymentSubmissions.filter((s) => canAccessRecord(activeProfile, s.supplier_id)) : []),
    [paymentSubmissions, activeProfile],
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
  const visibleSupplierCredits = useMemo(
    () => (activeProfile ? supplierCredits.filter((c) => canAccessRecord(activeProfile, c.supplier_id)) : []),
    [supplierCredits, activeProfile],
  );
  const visibleClaimReplacements = useMemo(
    () => (activeProfile ? claimReplacements.filter((r) => canAccessRecord(activeProfile, r.supplier_id)) : []),
    [claimReplacements, activeProfile],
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

  // Atomic Confirmed-PO -> Master Product Catalogue Sync (Importer staff only; never runs on unapproved quotations/Draft POs)
  const syncConfirmedPoToCatalogue = async (po: SFRecord) => {
    if (!activeProfile || !isStaff || !(has('orders') || has('confirm'))) return;
    if (!isConfirmedPurchaseOrder(po) || po.catalogue_synced_at) return;
    if (inFlightCatalogueSyncPoIdsRef.current.has(po.id)) return;

    inFlightCatalogueSyncPoIdsRef.current.add(po.id);
    try {
      const supName = suppliers.find((s) => s.id === po.supplier_id)?.name || po.supplier_id || 'Supplier';
      const result = await syncConfirmedPoToCatalogueTransactionInFirestore({
        po,
        supplierName: supName,
        actorName: activeProfile.name,
        existingCatalogue: products,
      });

      failedCatalogueSyncSignatureRef.current.delete(po.id);
      const summaryParts: string[] = [];
      if (result.createdSkus.length > 0) {
        summaryParts.push(`auto-registered ${result.createdSkus.length} new SKU(s): ${result.createdSkus.join(', ')}`);
      }
      if (result.updatedSkus.length > 0) {
        summaryParts.push(`updated purchase history & supplier SKU mapping for ${result.updatedSkus.length} SKU(s)`);
      }
      if (result.flaggedSpecMismatchSkus.length > 0) {
        summaryParts.push(`flagged specification review on: ${result.flaggedSpecMismatchSkus.join(', ')}`);
      }

      if (summaryParts.length > 0) {
        logActivity(
          'Catalogue',
          po.id,
          po.reference,
          'CONFIRMED_PO_CATALOGUE_SYNC',
          `Confirmed ${po.reference} synced with Master Product Catalogue: ${summaryParts.join('; ')}.`,
          po.supplier_id,
        );
      }
    } catch (err) {
      failedCatalogueSyncSignatureRef.current.set(po.id, po.updated_at || po.id);
      console.warn(`Could not sync Confirmed PO ${po.reference} to Master Catalogue:`, err);
      inFlightCatalogueSyncPoIdsRef.current.delete(po.id);
    }
  };

  const handleRepairPoPlaceholderSku = async (params: {
    poId: string;
    lineId: string;
    targetInternalSku: string;
    linkExistingProductId?: string | null;
  }) => {
    if (!activeProfile || !isStaff || !(has('orders') || has('confirm'))) {
      throw new Error('Only authorised importer users can repair PO Internal SKUs.');
    }
    const targetPo = records.find((r) => r.id === params.poId && r.kind === 'PO');
    if (!targetPo) {
      throw new Error('Purchase Order not found.');
    }
    const supName =
      suppliers.find((s) => s.id === targetPo.supplier_id)?.name || targetPo.supplier_id || 'Supplier';
    const result = await repairPoPlaceholderSkuInFirestore({
      po: targetPo,
      lineId: params.lineId,
      targetInternalSku: params.targetInternalSku,
      linkExistingProductId: params.linkExistingProductId || null,
      supplierName: supName,
      actorName: activeProfile.name,
      existingCatalogue: products,
      allRecords: records,
      isAdmin: isImporterAdmin,
    });
    logActivity(
      'PO',
      targetPo.id,
      targetPo.reference,
      'PO_PLACEHOLDER_SKU_REPAIRED',
      `Repaired placeholder Internal SKU "${result.oldInternalSku}" to "${result.newInternalSku}" on ${targetPo.reference} (line ${result.lineId} preserved) and reconciled Product Catalogue (${result.catalogueMode}).`,
      targetPo.supplier_id,
    );
    notify(
      `Repaired ${targetPo.reference}: "${result.oldInternalSku}" -> ${result.newInternalSku} and reconciled Product Catalogue.`,
    );
  };

  // Safe, conflict-checked automatic repair for existing PO lines with placeholder SKUs ("new" / "New SKU")
  // Runs ONLY after the full Product Catalogue has loaded, and ONLY when the proposed Supplier SKU is free
  // or already belongs to the same product. Any conflict with a different product is left for importer resolution.
  useEffect(() => {
    if (!activeProfile || !isStaff || !productsLoaded || !(has('orders') || has('confirm'))) return;

    const repairCandidates: Array<{ po: SFRecord; lineId: string; proposedSku: string; linkProductId: string | null; sig: string }> = [];
    for (const rec of records) {
      if (rec.kind !== 'PO' || !Array.isArray(rec.po_lines)) continue;
      for (const line of rec.po_lines) {
        if (!isNewSkuPlaceholder(line.internal_sku)) continue;
        const analysis = analyzePoPlaceholderLineSku({
          po: rec,
          line,
          catalogue: products,
        });
        if (analysis.status !== 'ready_free' && analysis.status !== 'ready_same_product') {
          continue;
        }
        const key = `${rec.id}::${line.id}`;
        const sig = `${rec.updated_at || rec.id}::${line.internal_sku}::${analysis.normalizedProposedSku}`;
        if (inFlightPoSkuRepairRef.current.has(key) || attemptedPoSkuRepairSigRef.current.get(key) === sig) {
          continue;
        }
        repairCandidates.push({
          po: rec,
          lineId: line.id,
          proposedSku: analysis.normalizedProposedSku,
          linkProductId: analysis.existingTargetProduct?.id || null,
          sig,
        });
      }
    }

    if (repairCandidates.length === 0) return;

    void (async () => {
      for (const cand of repairCandidates) {
        const key = `${cand.po.id}::${cand.lineId}`;
        inFlightPoSkuRepairRef.current.add(key);
        attemptedPoSkuRepairSigRef.current.set(key, cand.sig);
        try {
          const supName =
            suppliers.find((s) => s.id === cand.po.supplier_id)?.name || cand.po.supplier_id || 'Supplier';
          const result = await repairPoPlaceholderSkuInFirestore({
            po: cand.po,
            lineId: cand.lineId,
            targetInternalSku: cand.proposedSku,
            linkExistingProductId: cand.linkProductId,
            supplierName: supName,
            actorName: activeProfile.name,
            existingCatalogue: products,
            allRecords: records,
            isAdmin: isImporterAdmin,
          });
          logActivity(
            'PO',
            cand.po.id,
            cand.po.reference,
            'PO_PLACEHOLDER_SKU_REPAIRED',
            `Auto-repaired placeholder Internal SKU "${result.oldInternalSku}" to "${result.newInternalSku}" on ${cand.po.reference} (line ${result.lineId} and shipment/claim links preserved; catalogue ${result.catalogueMode}).`,
            cand.po.supplier_id,
          );
        } catch (err) {
          console.warn(`Could not auto-repair placeholder SKU on ${cand.po.reference} (${cand.lineId}):`, err);
        } finally {
          inFlightPoSkuRepairRef.current.delete(key);
        }
      }
    })();
  }, [activeProfile, isStaff, isImporterAdmin, productsLoaded, records, products, suppliers]);

  useEffect(() => {
    if (!activeProfile || !isStaff || !(has('orders') || has('confirm'))) return;
    const unsyncedConfirmedPos = records.filter(
      (r) =>
        isConfirmedPurchaseOrder(r) &&
        !r.catalogue_synced_at &&
        (r.po_lines || []).length > 0 &&
        !(r.po_lines || []).some((l) => isNewSkuPlaceholder(l.internal_sku)) &&
        !inFlightCatalogueSyncPoIdsRef.current.has(r.id) &&
        failedCatalogueSyncSignatureRef.current.get(r.id) !== (r.updated_at || r.id),
    );
    if (unsyncedConfirmedPos.length === 0) return;

    void (async () => {
      for (const po of unsyncedConfirmedPos) {
        await syncConfirmedPoToCatalogue(po);
      }
    })();
  }, [activeProfile, isStaff, records, products, suppliers]);

  // Backfill private_files supplier_id & record_id for attachments uploaded before record binding was enforced
  useEffect(() => {
    if (!activeProfile || !isStaff) return;
    const candidates: Array<{ url?: string | null; recordId: string; supplierId?: string | null }> = [];
    const recSupplierMap = new Map(records.map((r) => [r.id, r.supplier_id]));

    for (const inst of paymentInstallments) {
      for (const img of inst.confirmation_images || []) {
        candidates.push({
          url: img.url,
          recordId: inst.payment_record_id,
          supplierId: inst.supplier_id,
        });
      }
      for (const docAtt of inst.supplier_receipt_docs || []) {
        candidates.push({
          url: docAtt.url,
          recordId: inst.payment_record_id,
          supplierId: inst.supplier_id,
        });
      }
    }
    for (const sub of paymentSubmissions) {
      for (const docAtt of sub.documents || []) {
        candidates.push({
          url: docAtt.url,
          recordId: sub.approved_record_id || sub.payment_record_id || sub.id,
          supplierId: sub.supplier_id,
        });
      }
    }
    for (const rec of records) {
      for (const att of rec.invoice_documents || []) {
        candidates.push({ url: att.url, recordId: rec.id, supplierId: rec.supplier_id });
      }
      for (const att of rec.claim_attachments || []) {
        candidates.push({ url: att.url, recordId: rec.id, supplierId: rec.supplier_id });
      }
      for (const line of rec.rfq_lines || []) {
        if (line.product_image?.url) {
          candidates.push({ url: line.product_image.url, recordId: rec.id, supplierId: rec.supplier_id });
        }
        for (const d of line.supporting_docs || []) {
          candidates.push({ url: d.url, recordId: rec.id, supplierId: rec.supplier_id });
        }
      }
      for (const line of rec.po_lines || []) {
        if (line.product_image?.url) {
          candidates.push({ url: line.product_image.url, recordId: rec.id, supplierId: rec.supplier_id });
        }
      }
    }
    for (const msg of messages) {
      const supId = msg.supplier_id || recSupplierMap.get(msg.record_id);
      for (const att of msg.attachments || []) {
        candidates.push({ url: att.url, recordId: msg.record_id, supplierId: supId });
      }
    }
    for (const prod of products) {
      if (prod.photo?.url) {
        const supId = prod.supplier_id || (prod.supplier_ids || [])[0] || undefined;
        if (supId || prod.id) {
          candidates.push({ url: prod.photo.url, recordId: prod.id, supplierId: supId });
        }
      }
    }

    if (candidates.length > 0) {
      void bindPrivateFilesIfUnboundInFirestore(
        candidates,
        checkedPrivateFileBindingsRef.current,
      );
    }
  }, [activeProfile, isStaff, paymentInstallments, paymentSubmissions, records, messages, products]);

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

    if (
      alertItem &&
      (alertItem.id.startsWith('al-cred-') || /supplier credit/i.test(alertItem.body))
    ) {
      setPage('Supplier Credits');
      return;
    }

    if (recordId.startsWith('prod-') || alertItem?.id.startsWith('al-prod-')) {
      setPage('Products');
      return;
    }

    const rec = recordById(recordId);
    if (!rec) return;
    if (rec.kind === 'RFQ') {
      setActivePOId(null);
      setActiveRFQ(rec);
    } else if (rec.kind === 'PO') {
      setActiveRFQ(null);
      setActivePOId(rec.id);
    } else if (rec.kind === 'Shipment') setActiveShipmentId(rec.id);
    else if (rec.kind === 'Claim') {
      setActiveClaimIdToOpen(rec.id);
      setPage('Claims');
    } else setPage(rec.kind === 'Payment' ? 'Payments' : 'Dashboard');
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
    signingOutRef.current = true;
    for (const unsub of Array.from(activeUnsubsRef.current)) {
      try {
        unsub();
      } catch {
        // ignore listener cleanup errors
      }
    }
    activeUnsubsRef.current.clear();
    try {
      await signOut(auth).catch(() => {});
    } finally {
      signingOutRef.current = false;
    }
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

  // =========================================================================
  // ADMIN-ONLY TEST DATA CLEANUP & CATALOGUE RETENTION (V2.3 — AUTO-SEED DISABLED)
  // =========================================================================

  const handleExecuteAdminCleanup = async (
    candidates: CleanupCandidate[],
  ): Promise<{ deletedCount: number; deletedByCollection: Record<string, number> }> => {
    if (!activeProfile || !isImporterAdmin) {
      throw new Error('Only Importer Administrators can execute permanent test data cleanup.');
    }
    const res = await executeAdminTestDataCleanupInFirestore(candidates);
    const breakdown = Object.entries(res.deletedByCollection)
      .map(([col, count]) => `${col}: ${count}`)
      .join(', ');
    logActivity(
      'Settings',
      'ADMIN_CLEANUP',
      'WORKSPACE',
      'ADMIN_TEST_DATA_CLEANUP',
      `Administrator ${activeProfile.name} permanently removed ${res.deletedCount} confirmed test/demonstration record(s) (${breakdown || 'none'}). Genuine accounts, supplier companies, products, and security audit logs preserved.`,
      '',
    );
    notify(`Removed ${res.deletedCount} confirmed test/demonstration record(s).`);
    return res;
  };

  const handleArchiveProductsBatch = async (
    productIds: string[],
    nextStatus: 'Active' | 'Archived',
  ): Promise<number> => {
    if (!activeProfile || !isImporterAdmin) {
      throw new Error('Only Importer Administrators can batch archive or restore products.');
    }
    const supplierIdsByProductId: Record<string, string[]> = {};
    for (const p of products) {
      supplierIdsByProductId[p.id] = getProductSupplierIds(p);
    }
    const count = await archiveProductsBatchInFirestore(
      productIds,
      nextStatus,
      activeProfile.name,
      supplierIdsByProductId,
    );
    logActivity(
      'Settings',
      'CATALOGUE_RETENTION',
      'CATALOGUE',
      nextStatus === 'Archived' ? 'PRODUCTS_BATCH_ARCHIVED' : 'PRODUCTS_BATCH_RESTORED',
      `${activeProfile.name} set ${count} catalogue product(s) to ${nextStatus} for operational testing readiness.`,
      '',
    );
    notify(`${nextStatus === 'Archived' ? 'Archived' : 'Restored'} ${count} catalogue product(s).`);
    return count;
  };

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

  const handleBulkImportProducts = async (items: CatalogueProduct[]) => {
    const now = new Date().toISOString();
    const existingByNorm = new Map(
      products.map((p) => [normalizeSku(p.normalized_sku || p.internal_sku), p]),
    );
    const newHist: PriceHistoryEntry[] = [];

    try {
      for (const item of items) {
        const norm = normalizeSku(item.internal_sku);
        if (!norm) continue;
        const existing = existingByNorm.get(norm);
        const id = existing?.id || item.id || `prod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const fullProd: CatalogueProduct = {
          ...(existing || {}),
          ...item,
          id,
          internal_sku: existing ? existing.internal_sku : norm,
          normalized_sku: norm,
          status: item.status || existing?.status || 'Active',
          creation_source: existing?.creation_source || item.creation_source || 'CSV Import',
          created_at: existing?.created_at || item.created_at || now,
          updated_at: now,
        };
        await saveProductInFirestore(fullProd, Boolean(existing));
        existingByNorm.set(norm, fullProd);
        if (Number(item.last_unit_price) > 0) {
          newHist.push({
            id: `ph-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            product_id: id,
            internal_sku: fullProd.internal_sku,
            supplier_sku: fullProd.supplier_sku,
            supplier_id: fullProd.supplier_id,
            currency: fullProd.default_currency,
            unit_price: fullProd.last_unit_price,
            source_type: 'Catalogue',
            source_ref: 'CSV Import',
            recorded_at: now,
          });
        }
      }
      if (newHist.length) {
        await createPriceHistoryBatch(newHist);
      }
      logActivity('Catalogue', 'MASTER', 'CATALOGUE', 'BULK_CSV_IMPORT', `Imported/updated ${items.length} product(s) via CSV.`, '');
      notify(`Saved ${items.length} catalogue product(s) to Firestore.`);
    } catch (err) {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    }
  };

  const handleSaveProduct = async (product: CatalogueProduct, isUpdate: boolean) => {
    const now = new Date().toISOString();
    const norm = normalizeSku(product.internal_sku);
    const fullProd: CatalogueProduct = {
      ...product,
      internal_sku: norm,
      normalized_sku: norm,
      status: product.status || 'Active',
      creation_source: product.creation_source || 'Manual',
      created_at: product.created_at || now,
      updated_at: now,
    };

    try {
      await saveProductInFirestore(fullProd, isUpdate);
      if (fullProd.photo?.url) {
        await bindPrivateFilesToRecord([fullProd.photo.url], {
          recordId: fullProd.id,
          supplierId: fullProd.supplier_id || (fullProd.supplier_ids || [])[0] || undefined,
        });
      }
      if (!isUpdate && Number(fullProd.last_unit_price) > 0) {
        await createPriceHistoryBatch([
          {
            id: `ph-${Date.now()}`,
            product_id: fullProd.id,
            internal_sku: fullProd.internal_sku,
            supplier_sku: fullProd.supplier_sku,
            supplier_id: fullProd.supplier_id,
            currency: fullProd.default_currency,
            unit_price: fullProd.last_unit_price,
            source_type: 'Catalogue',
            source_ref: 'Manual Entry',
            recorded_at: now,
          },
        ]);
      }
      logActivity(
        'Catalogue',
        fullProd.id,
        fullProd.internal_sku,
        isUpdate ? 'PRODUCT_UPDATED' : 'PRODUCT_CREATED',
        `${isUpdate ? 'Updated' : 'Added'} ${fullProd.internal_sku} (${fullProd.name}) in Master Product Catalogue.`,
        fullProd.supplier_id || '',
      );
      notify(`${isUpdate ? 'Updated' : 'Saved'} ${fullProd.internal_sku} in Master Product Catalogue.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/already exists/i.test(msg)) {
        notify(msg);
        throw err;
      }
      setFatalError(err instanceof Error ? err : new Error(msg));
    }
  };

  const handleConfirmSupplierSkuIdentity = async (
    product: CatalogueProduct,
    mapping: SupplierSkuMapping,
  ) => {
    if (!activeProfile || !isStaff || !(has('orders') || has('confirm') || has('suppliers'))) {
      throw new Error('Only authorised importer users can confirm Supplier SKU identity.');
    }
    const result = await confirmSupplierSkuIdentityInFirestore({
      productId: product.id,
      supplierId: mapping.supplier_id,
      supplierSku: mapping.supplier_sku,
      sourceRef: mapping.source_ref || null,
      introducedAt: mapping.introduced_at || null,
      actorName: activeProfile.name,
      fallbackMappings: getProductSupplierMappings(product, suppliers),
    });
    logActivity(
      'Catalogue',
      product.id,
      product.internal_sku,
      'SUPPLIER_SKU_IDENTITY_CONFIRMED',
      `Confirmed identity for supplier SKU ${mapping.supplier_sku}${mapping.source_ref ? ` (${mapping.source_ref})` : ''} on ${product.internal_sku} (${product.status}).`,
      mapping.supplier_id || product.supplier_id || '',
    );
    notify(
      `Identity confirmed for ${mapping.supplier_sku} on ${product.internal_sku}.`,
    );
    return result;
  };

  const handleArchiveOrRestoreProduct = async (
    product: CatalogueProduct,
    nextStatus: 'Active' | 'Archived',
  ) => {
    if (!activeProfile) return;
    try {
      await archiveOrRestoreProductInFirestore(
        product.id,
        nextStatus,
        activeProfile.name,
        getProductSupplierIds(product),
      );
      logActivity(
        'Catalogue',
        product.id,
        product.internal_sku,
        nextStatus === 'Archived' ? 'PRODUCT_ARCHIVED' : 'PRODUCT_RESTORED',
        `${nextStatus === 'Archived' ? 'Archived' : 'Restored'} ${product.internal_sku} (${product.name}).`,
        product.supplier_id || '',
      );
      notify(`${nextStatus === 'Archived' ? 'Archived' : 'Restored'} ${product.internal_sku}.`);
    } catch (err) {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    }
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
            // Supplier owns supplier_sku, quoted price, MOQ, lead time, packaging specs & quote notes;
            // Importer owns internal_sku, description, target price, and private specs.
            return {
              ...orig,
              supplier_sku: (l.supplier_sku || '').trim(),
              price: l.price,
              moq: l.moq !== undefined ? l.moq : orig.moq,
              lead_time: l.lead_time !== undefined ? l.lead_time : orig.lead_time,
              est_completion_date:
                l.est_completion_date !== undefined ? l.est_completion_date : orig.est_completion_date,
              carton_dimensions:
                l.carton_dimensions !== undefined ? l.carton_dimensions : orig.carton_dimensions,
              carton_cbm: l.carton_cbm !== undefined ? l.carton_cbm : orig.carton_cbm,
              carton_gross_kg: l.carton_gross_kg !== undefined ? l.carton_gross_kg : orig.carton_gross_kg,
              carton_net_kg: l.carton_net_kg !== undefined ? l.carton_net_kg : orig.carton_net_kg,
              units_per_carton: l.units_per_carton || orig.units_per_carton,
              quotation_notes: l.quotation_notes !== undefined ? l.quotation_notes : orig.quotation_notes,
              hs_code: l.hs_code !== undefined ? l.hs_code : orig.hs_code,
              country_of_origin:
                l.country_of_origin !== undefined ? l.country_of_origin : orig.country_of_origin,
              supporting_docs: l.supporting_docs !== undefined ? l.supporting_docs : orig.supporting_docs,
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
        const rfqAttachmentUrls = mergedLines.flatMap((l) => [
          l.product_image?.url,
          ...(l.supporting_docs || []).map((d) => d.url),
        ]);
        await bindPrivateFilesToRecord(rfqAttachmentUrls, {
          recordId: data.id!,
          supplierId: existingRfq?.supplier_id || data.supplier_id,
        });
        if (isStaff && activeProfile) {
          await saveRfqPrivateTargetsInFirestore(
            data.id!,
            extractRfqTargetsByLineId(mergedLines),
            activeProfile.name,
          );
        }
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
          { previous_status: existingRfq?.status, new_status: data.status },
        );
        notify(`Saved ${data.reference}.`);
      });
    } else {
      const id = `rec-rfq-${Date.now()}`;
      const newStatus = data.status || 'Open';
      const newRec: SFRecord = {
        id,
        kind: 'RFQ',
        reference: data.reference,
        title: data.title,
        supplier_id: data.supplier_id,
        status: newStatus,
        currency: data.currency,
        progress: newStatus === 'Draft' ? 10 : 25,
        amount: amountStr,
        due: data.due,
        details: data.details,
        created_at: now,
        updated_at: now,
        rfq_lines: data.lines,
      };
      runAsync(async () => {
        await createRecordInFirestore(newRec);
        const rfqAttachmentUrls = data.lines.flatMap((l) => [
          l.product_image?.url,
          ...(l.supporting_docs || []).map((d) => d.url),
        ]);
        await bindPrivateFilesToRecord(rfqAttachmentUrls, {
          recordId: id,
          supplierId: data.supplier_id,
        });
        if (isStaff && activeProfile) {
          await saveRfqPrivateTargetsInFirestore(
            id,
            extractRfqTargetsByLineId(data.lines),
            activeProfile.name,
          );
          if (newStatus !== 'Draft') {
            await createAlertInFirestore({
              id: `al-rfq-${Date.now()}`,
              record_id: id,
              supplier_id: data.supplier_id,
              user_id: activeProfile.id,
              body: `New RFQ ${data.reference} (${data.lines.length} SKU line(s)) sent for quotation`,
              seen: false,
              created_at: now,
            });
          }
        }
        logActivity(
          'RFQ',
          id,
          data.reference,
          'RFQ_CREATED',
          `Created ${data.reference} with ${data.lines.length} product line(s) (${newStatus}).`,
          data.supplier_id,
          { new_status: newStatus },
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
    lineOverridesById?: Record<string, RfqLineApprovalOverride>,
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
          !inFlightRfqLineIdsRef.current.has(l.id) &&
          (decision !== 'Approved' || isRfqLineQuoted(l)),
      )
      .map((l) => l.id);

    if (eligibleIds.length === 0) {
      if (decision === 'Approved') {
        notify('Only supplier-quoted lines with a valid unit price can be approved and converted to a Purchase Order.');
      } else {
        notify('Selected line(s) have already been transferred to a Purchase Order.');
      }
      return;
    }

    const eligibleSet = new Set(eligibleIds);
    const resolvedApprovedById = new Map<string, RFQLine>();
    if (decision === 'Approved') {
      for (const l of targetRfq.rfq_lines || []) {
        if (!eligibleSet.has(l.id)) continue;
        const skuRes = applyResolvedRfqLineSkuForApproval(
          l,
          products,
          lineOverridesById?.[l.id],
          isNewSkuPlaceholder(l.internal_sku),
        );
        if (!skuRes.ok) {
          notify(skuRes.error);
          return;
        }
        resolvedApprovedById.set(l.id, skuRes.line);
      }
    }

    const updatedLines = (targetRfq.rfq_lines || []).map((l) => {
      if (!eligibleSet.has(l.id)) return l;
      const baseLine = resolvedApprovedById.get(l.id) || l;
      return {
        ...baseLine,
        approval_status: decision,
        approved_qty: decision === 'Approved' ? baseLine.approved_qty || baseLine.quantity : undefined,
        approved_by: activeProfile.name,
        approved_at: now,
        negotiation_note:
          decision === 'Negotiate'
            ? negotiationNote?.trim() || baseLine.negotiation_note || 'Counter-offer requested by importer'
            : baseLine.negotiation_note,
      };
    });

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
                isPoOpenForRfqConsolidation(r, targetRfq.supplier_id, targetRfq.currency) &&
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
              specifications: l.specifications,
              moq: l.moq,
              lead_time: l.lead_time,
              quantity: l.approved_qty || l.quantity,
              unit: l.unit,
              unit_price: l.price || l.target || '0.00',
              units_per_carton: l.units_per_carton || 1,
              carton_dimensions: l.carton_dimensions,
              carton_cbm: l.carton_cbm || '0.0000',
              carton_gross_kg: l.carton_gross_kg || '0.00',
              carton_net_kg: l.carton_net_kg || '0.00',
              product_image: l.product_image || null,
              hs_code: l.hs_code,
              country_of_origin: l.country_of_origin,
              production_status: 'PO Confirmed',
              ready_qty: '0',
              moved_to_shipments: false,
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

    // Resolve and validate Internal SKUs (replacing "New SKU" placeholders with Supplier SKU / importer override
    // and blocking unresolved placeholders or conflicting catalogue SKUs before transfer).
    const sourceRfqLineById = new Map<string, RFQLine>();
    for (const r of records) {
      if (r.kind !== 'RFQ') continue;
      for (const rl of r.rfq_lines || []) {
        sourceRfqLineById.set(rl.id, rl);
      }
    }

    const resolvedRfqSkuPatchByLineId = new Map<string, { internal_sku: string; product_id?: string | null }>();
    const validatedEligibleLines: Omit<POLine, 'po_id'>[] = [];
    for (const candidate of eligibleLines) {
      const sourceLine = candidate.source_rfq_line_id
        ? sourceRfqLineById.get(candidate.source_rfq_line_id)
        : undefined;
      if (sourceLine) {
        const res = applyResolvedRfqLineSkuForApproval(
          sourceLine,
          products,
          {
            internal_sku: candidate.internal_sku,
            product_id: candidate.product_id,
          },
          isNewSkuPlaceholder(sourceLine.internal_sku),
        );
        if (!res.ok) {
          notify(res.error);
          return;
        }
        resolvedRfqSkuPatchByLineId.set(sourceLine.id, {
          internal_sku: res.line.internal_sku,
          product_id: res.line.product_id ?? null,
        });
        validatedEligibleLines.push({
          ...candidate,
          internal_sku: res.line.internal_sku,
          product_id: res.line.product_id,
        });
      } else {
        if (isNewSkuPlaceholder(candidate.internal_sku)) {
          notify(`Line "${candidate.name}" cannot be consolidated with placeholder Internal SKU "New SKU".`);
          return;
        }
        validatedEligibleLines.push(candidate);
      }
    }

    const now = new Date().toISOString();
    const poId = `rec-po-${Date.now()}`;
    const poLines: POLine[] = validatedEligibleLines.map((l) => ({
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

    usedRfqLineIds.forEach((id) => inFlightRfqLineIdsRef.current.add(id));
    runAsync(async () => {
      try {
        await createRecordInFirestore(newPO);
        for (const rfq of touchedRfqs) {
          const nextLines = (rfq.rfq_lines || []).map((l) => {
            if (!usedRfqLineIds.has(l.id)) return l;
            const resolvedPatch = resolvedRfqSkuPatchByLineId.get(l.id);
            return {
              ...l,
              ...(resolvedPatch
                ? {
                    internal_sku: resolvedPatch.internal_sku,
                    product_id: resolvedPatch.product_id ?? l.product_id,
                  }
                : {}),
              consolidated_po_id: poId,
            };
          });
          const { status: nextStatus, progress: nextProgress } =
            computeNextRfqStatusAndProgress(rfq.status, nextLines, updatedTransferredIds);
          await updateRecordInFirestore(rfq.id, {
            rfq_lines: nextLines,
            status: nextStatus,
            progress: nextProgress,
            updated_at: now,
          });
        }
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
      if (promotedToConfirmed && po && isStaff && (has('orders') || has('confirm'))) {
        await syncConfirmedPoToCatalogue({
          ...po,
          status: 'Confirmed',
          po_lines: updatedLines,
        });
      }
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
        if (isStaff && (has('orders') || has('confirm'))) {
          await syncConfirmedPoToCatalogue({
            ...po,
            status: 'Confirmed',
            po_lines: nextLines,
          });
        }
        await createAlertInFirestore({
          id: `al-po-conf-${Date.now()}`,
          record_id: poId,
          supplier_id: po.supplier_id,
          user_id: activeProfile.id,
          body: `${po.reference} is now Confirmed — both importer and supplier confirmed all ${nextLines.length} line(s).`,
          seen: false,
          created_at: now,
        });
      } else if (confirmed) {
        await createAlertInFirestore({
          id: `al-po-lconf-${Date.now()}`,
          record_id: poId,
          supplier_id: po.supplier_id,
          user_id: activeProfile.id,
          body: `${activeProfile.name} (${party}) confirmed ${lineIds.length} line(s) on ${po.reference}.`,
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

  const handleUpdatePOProduction = (
    poId: string,
    updatedLines: POLine[],
    summaryText: string,
    notifyCounterparty: boolean,
    quantityChange?: string,
  ) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const po = records.find((r) => r.id === poId);
    if (!po) return;
    const shipmentMap = new Map(records.filter((r) => r.kind === 'Shipment').map((s) => [s.id, s]));
    const derived = derivePOHeaderStatus({ ...po, po_lines: updatedLines }, allocations, shipmentMap);

    runAsync(async () => {
      await updateRecordInFirestore(poId, {
        po_lines: updatedLines,
        status: derived.status,
        progress: derived.progress,
        updated_at: now,
      });
      if (notifyCounterparty) {
        await createAlertInFirestore({
          id: `al-po-prod-${Date.now()}`,
          record_id: poId,
          supplier_id: po.supplier_id,
          user_id: activeProfile.id,
          body: `${activeProfile.name} updated production on ${po.reference}: ${summaryText}`,
          seen: false,
          created_at: now,
        });
      }
      logActivity(
        'PO',
        poId,
        po.reference,
        'PO_PRODUCTION_UPDATED',
        summaryText,
        po.supplier_id,
        { previous_status: po.status, new_status: derived.status, quantity_change: quantityChange },
      );
      notify(`Saved production status on ${po.reference} (${derived.status}).`);
    });
  };

  const handleMoveReadyItemsToShipments = (po: SFRecord, readyLineIds: string[]) => {
    if (!activeProfile || readyLineIds.length === 0) return;
    const now = new Date().toISOString();
    const idSet = new Set(readyLineIds);
    const shipmentMap = new Map(records.filter((r) => r.kind === 'Shipment').map((s) => [s.id, s]));

    let movedCount = 0;
    const nextLines = (po.po_lines || []).map((l) => {
      if (!idSet.has(l.id)) return l;
      const bd = getPOLineQuantityBreakdown(l, allocations, shipmentMap);
      const readyQty = Math.max(bd.ready, parsePositiveQty(l.ready_qty));
      if (readyQty <= 0) return l;
      movedCount += 1;
      return {
        ...l,
        ready_qty: String(readyQty),
        production_status:
          bd.allocated > 0
            ? bd.allocated >= bd.ordered
              ? ('Fully Allocated' as const)
              : ('Partially Allocated' as const)
            : ('Ready to Ship' as const),
        moved_to_shipments: true,
        moved_to_shipments_at: now,
      };
    });

    if (movedCount === 0) {
      notify('Enter a ready quantity greater than 0 before moving items to Shipments.');
      return;
    }

    const derived = derivePOHeaderStatus({ ...po, po_lines: nextLines }, allocations, shipmentMap);

    runAsync(async () => {
      await updateRecordInFirestore(po.id, {
        po_lines: nextLines,
        status: derived.status,
        progress: derived.progress,
        updated_at: now,
      });
      await createAlertInFirestore({
        id: `al-po-ready-${Date.now()}`,
        record_id: po.id,
        supplier_id: po.supplier_id,
        user_id: activeProfile.id,
        body: `${activeProfile.name} moved ${movedCount} ready-to-ship SKU line(s) from ${po.reference} into Shipments → Ready to Ship.`,
        seen: false,
        created_at: now,
      });
      logActivity(
        'PO',
        po.id,
        po.reference,
        'ITEMS_MOVED_TO_READY_TO_SHIP',
        `Moved ${movedCount} ready-to-ship SKU line(s) from ${po.reference} to Shipments → Ready to Ship.`,
        po.supplier_id,
        { previous_status: po.status, new_status: derived.status },
      );
      setActivePOId(null);
      setShipmentsTab('ready');
      setPage('Shipments');
      notify(`Moved ${movedCount} ready item(s) from ${po.reference} to Shipments → Ready to Ship.`);
    });
  };

  const handleAddAllocation = async (
    alloc: Omit<ShipmentAllocation, 'id' | 'created_at' | 'created_by'> & { id?: string },
  ): Promise<void> => {
    if (!activeProfile) {
      throw new Error('Step failed (Auth Check): Sign in with an approved account first.');
    }
    const allowedToShip = isStaff ? has('shipping') || has('orders') : canSupplierShip;
    if (!allowedToShip) {
      throw new Error('Step failed (Permission Check): Your account does not have shipping permission.');
    }
    const now = new Date().toISOString();
    const id = alloc.id || `alloc-${Date.now()}`;
    const shp = records.find((r) => r.id === alloc.shipment_id);
    const po = records.find((r) => r.id === alloc.po_id);
    const supId = !isStaff
      ? activeProfile.supplier_id || ''
      : alloc.supplier_id || po?.supplier_id || shp?.supplier_id || '';
    if (!supId) {
      throw new Error('Step failed (Ownership Check): Missing supplier ID on allocation.');
    }

    await allocateReadyItemsTransactionInFirestore({
      newShipment: null,
      targetShipmentId: alloc.shipment_id,
      allocations: [
        {
          ...alloc,
          id,
          supplier_id: supId,
          created_by: activeProfile.name,
          created_at: now,
        },
      ],
      existingAllocations: allocations,
      existingRecordIds: new Set(records.map((r) => r.id)),
      actorSide: isStaff ? 'importer' : 'supplier',
      actorSupplierId: isStaff ? null : supId,
      mergedMultiSupplierIds: isStaff
        ? Array.from(new Set([shp?.supplier_id || supId, ...(shp?.multi_supplier_ids || []), supId].filter(Boolean)))
        : [supId],
      actorDiagnostics: {
        role: activeProfile.role,
        team_role: activeProfile.team_role,
        approval_status: activeProfile.approval_status,
        shipping_perm: activeProfile.permissions?.shipping,
        email_verified: Boolean(authUser?.emailVerified),
      },
    });

    logActivity(
      'Shipment',
      alloc.shipment_id,
      shp?.reference || alloc.shipment_id,
      alloc.freight_mode === 'Air Freight' ? 'AIR_FREIGHT_ALLOCATED' : 'CONTAINER_ALLOCATED',
      `Allocated ${alloc.allocated_qty} units (${alloc.cartons} ctns, ${alloc.cbm} CBM, ${alloc.gross_kg} kg) to ${
        shp?.reference || alloc.freight_mode || 'Booked Shipment'
      }.`,
      supId,
    );
    notify(`Allocated ${alloc.allocated_qty} units to ${shp?.reference || 'booked shipment'}.`);
  };

  const handleDeleteAllocation = (allocationId: string) => {
    if (!activeProfile) return;
    const alloc = allocations.find((a) => a.id === allocationId);
    if (!alloc) return;
    const shp = records.find((r) => r.id === alloc.shipment_id);
    const po = records.find((r) => r.id === alloc.po_id);
    const canRemoveDraft =
      isImporterAdmin ||
      (shp && !isShipmentLockedForEdits(shp) && (isStaff ? has('shipping') || has('orders') : canSupplierShip));
    if (!canRemoveDraft) {
      notify('Confirmed or dispatched container items can only be modified by an Importer Admin.');
      return;
    }

    const now = new Date().toISOString();
    const remainingAllocs = allocations.filter((a) => a.id !== allocationId);
    const shipmentMap = new Map(records.filter((r) => r.kind === 'Shipment').map((s) => [s.id, s]));

    runAsync(async () => {
      await deleteAllocationInFirestore(allocationId, alloc.po_id, alloc.po_line_id);
      if (po && po.po_lines) {
        const nextLines = po.po_lines.map((l) => {
          if (l.id !== alloc.po_line_id) return l;
          const nextLedger = { ...(l.allocated_by_id || {}) };
          delete nextLedger[allocationId];
          const updatedLine = { ...l, allocated_by_id: nextLedger };
          const bd = getPOLineQuantityBreakdown(updatedLine, remainingAllocs, shipmentMap);
          return { ...updatedLine, production_status: bd.effectiveStatus };
        });
        const derived = derivePOHeaderStatus({ ...po, po_lines: nextLines }, remainingAllocs, shipmentMap);
        await updateRecordInFirestore(po.id, {
          po_lines: nextLines,
          status: derived.status,
          progress: derived.progress,
          updated_at: now,
        });
      }
      logActivity(
        'Shipment',
        alloc.shipment_id,
        shp?.reference || alloc.shipment_id,
        'ALLOCATION_REMOVED',
        `Removed freight allocation of ${alloc.allocated_qty} unit(s) from ${shp?.reference || alloc.shipment_id} (released back to Ready to Ship on ${po?.reference || alloc.po_id}).`,
        alloc.supplier_id || shp?.supplier_id || po?.supplier_id,
        { quantity_change: `-${alloc.allocated_qty}` },
      );
      notify(`Removed allocation from ${shp?.reference || 'shipment'} — items returned to Ready to Ship.`);
    });
  };

  const handleTransferAllocation = async (allocationId: string, targetShipmentId: string) => {
    if (!activeProfile) return;
    const alloc = allocations.find((a) => a.id === allocationId);
    if (!alloc) return;
    const srcShp = records.find((r) => r.id === alloc.shipment_id);
    const dstShp = records.find((r) => r.id === targetShipmentId);
    if (!srcShp || !dstShp) return;
    if (isShipmentLockedForEdits(srcShp) || isShipmentLockedForEdits(dstShp)) {
      notify('Items can only be transferred between draft/planning containers.');
      return;
    }

    const poById = new Map(records.filter((r) => r.kind === 'PO').map((p) => [p.id, p]));
    const lineById = new Map<string, POLine>();
    poById.forEach((p) => (p.po_lines || []).forEach((l) => lineById.set(l.id, l)));
    const util = calculateContainerUtilisation(
      dstShp,
      allocations.filter((a) => a.shipment_id === dstShp.id),
      poById,
      lineById,
      [
        {
          po_id: alloc.po_id,
          po_line_id: alloc.po_line_id,
          quantity: parsePositiveQty(alloc.allocated_qty),
          cartons: alloc.cartons,
          cbm: Number(alloc.cbm || 0),
          grossKg: Number(alloc.gross_kg || 0),
          netKg: Number(alloc.net_kg || 0),
        },
      ],
    );
    if (util.isOverloaded) {
      notify(
        `Cannot transfer item: ${dstShp.reference} would exceed capacity (${util.cbmUtilizationPct}% CBM / ${util.weightUtilizationPct}% weight).`,
      );
      return;
    }

    const targetMultiSupIds = Array.from(
      new Set([
        dstShp.supplier_id,
        ...(dstShp.multi_supplier_ids || []),
        alloc.supplier_id || srcShp.supplier_id,
      ].filter(Boolean)),
    );

    runAsync(async () => {
      await transferAllocationInFirestore({
        allocationId,
        targetShipmentId: dstShp.id,
        targetContainerId: dstShp.freight_mode === 'Air Freight' ? null : dstShp.containers?.[0]?.id || null,
        targetFreightMode: dstShp.freight_mode || 'Container',
        resetSourceShipmentId: srcShp.importer_confirmed || srcShp.supplier_confirmed ? srcShp.id : null,
        resetTargetShipmentId: dstShp.importer_confirmed || dstShp.supplier_confirmed ? dstShp.id : null,
        targetMultiSupplierIds: targetMultiSupIds,
      });
      logActivity(
        'Shipment',
        dstShp.id,
        dstShp.reference,
        'ALLOCATION_TRANSFERRED',
        `Transferred ${alloc.allocated_qty} unit(s) from ${srcShp.reference} to ${dstShp.reference}.`,
        dstShp.supplier_id,
      );
      notify(`Moved item from ${srcShp.reference} to ${dstShp.reference}.`);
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

  const handleUpdateShipmentMeta = async (
    shipmentId: string,
    patch: {
      freight_mode: FreightMode;
      vessel: string;
      voyage?: string;
      vessel_imo?: string;
      vessel_mmsi?: string;
      shipping_line?: string;
      booking_ref?: string;
      bill_of_lading?: string;
      seal_no?: string;
      tracking_link?: string;
      carrier_name: string;
      tracking_number: string;
      flight_number: string;
      pol: string;
      pod: string;
      final_destination?: string;
      consignee?: string;
      notify_party?: string;
      etd?: string;
      eta: string;
      atd?: string;
      status: string;
    },
  ): Promise<void> => {
    const now = new Date().toISOString();
    const shp = records.find((r) => r.id === shipmentId);
    const statusChanged = Boolean(shp && shp.status !== patch.status);
    const etaChanged = Boolean(shp && (shp.eta || '') !== (patch.eta || ''));
    const nextProgress =
      patch.status === 'Completed' || patch.status === 'Delivered'
        ? 100
        : patch.status === 'Customs Clearance' || patch.status === 'Arrived'
        ? 85
        : patch.status === 'In Transit'
        ? 70
        : patch.status === 'Ready for Dispatch' || patch.status === 'Loaded'
        ? 55
        : patch.status === 'Confirmed' || patch.status === 'Booking Confirmed'
        ? 45
        : shp?.progress || 25;

    await updateRecordInFirestore(shipmentId, {
      freight_mode: patch.freight_mode,
      vessel: patch.vessel,
      voyage: patch.voyage || '',
      vessel_imo: patch.vessel_imo || '',
      vessel_mmsi: patch.vessel_mmsi || '',
      shipping_line: patch.shipping_line || '',
      booking_ref: patch.booking_ref || '',
      bill_of_lading: patch.bill_of_lading || '',
      seal_no: patch.seal_no || '',
      tracking_link: patch.tracking_link || '',
      carrier_name: patch.carrier_name,
      tracking_number: patch.tracking_number,
      flight_number: patch.flight_number,
      pol: patch.pol,
      pod: patch.pod,
      final_destination: patch.final_destination || '',
      ...(patch.consignee !== undefined ? { consignee: patch.consignee } : {}),
      ...(patch.notify_party !== undefined ? { notify_party: patch.notify_party } : {}),
      etd: patch.etd || '',
      eta: patch.eta,
      atd: patch.atd || '',
      status: patch.status,
      progress: nextProgress,
      updated_at: now,
    });

    // Keep linked PO header statuses synchronized when shipment enters In Transit / Customs / Delivered
    if (statusChanged && shp) {
      const affectedPoIds = Array.from(
        new Set(allocations.filter((a) => a.shipment_id === shipmentId).map((a) => a.po_id)),
      );
      const updatedShipmentMap = new Map(
        records.filter((r) => r.kind === 'Shipment').map((s) => [s.id, s]),
      );
      updatedShipmentMap.set(shipmentId, { ...shp, status: patch.status });
      for (const poId of affectedPoIds) {
        const po = records.find((r) => r.id === poId);
        if (!po || !po.po_lines) continue;
        if (!isStaff && activeProfile?.supplier_id && po.supplier_id !== activeProfile.supplier_id) continue;
        const nextLines = po.po_lines.map((l) => {
          const bd = getPOLineQuantityBreakdown(l, allocations, updatedShipmentMap);
          return { ...l, production_status: bd.effectiveStatus };
        });
        const derived = derivePOHeaderStatus({ ...po, po_lines: nextLines }, allocations, updatedShipmentMap);
        await updateRecordInFirestore(po.id, {
          po_lines: nextLines,
          status: derived.status,
          progress: derived.progress,
          updated_at: now,
        });
      }
    }

    if ((statusChanged || etaChanged) && activeProfile && shp) {
      await createAlertInFirestore({
        id: `al-shp-meta-${Date.now()}`,
        record_id: shipmentId,
        supplier_id: shp.supplier_id,
        user_id: activeProfile.id,
        body: `${shp.reference} updated to ${patch.status}${patch.vessel ? ` · Vessel ${patch.vessel}` : ''}${
          patch.eta ? ` · ETA ${patch.eta}` : ''
        }.`,
        seen: false,
        created_at: now,
      });
    }

    logActivity(
      'Shipment',
      shipmentId,
      shp?.reference || shipmentId,
      patch.freight_mode === 'Air Freight' ? 'AIR_TRACKING_UPDATED' : 'VESSEL_ETA_UPDATED',
      patch.freight_mode === 'Air Freight'
        ? `Updated Air Freight ${shp?.reference}: Carrier ${patch.carrier_name || 'TBD'}, Tracking/AWB ${
            patch.tracking_number || 'TBD'
          }, Flight ${patch.flight_number || '—'}, ETA ${patch.eta || 'TBD'}, Status ${patch.status}.`
        : `Updated Sea Shipment ${shp?.reference}: Vessel ${patch.vessel || 'TBD'}${
            patch.voyage ? ` / Voy ${patch.voyage}` : ''
          }, B/L ${patch.bill_of_lading || 'TBD'}, ETA ${patch.eta || 'TBD'}, Status ${patch.status}.`,
      shp?.supplier_id,
      { previous_status: shp?.status, new_status: patch.status },
    );
    notify(
      patch.status === 'In Transit'
        ? `Marked ${shp?.reference || 'shipment'} In Transit.`
        : patch.freight_mode === 'Air Freight'
        ? 'Updated Air Freight carrier & tracking details.'
        : 'Updated Sea Container shipping, vessel & ETA details.',
    );
  };

  const handleConsolidatePOItemsToFreight = async (payload: FreightConsolidationPayload): Promise<void> => {
    if (!activeProfile) {
      throw new Error('Step failed (Auth Check): Sign in with an approved account to continue.');
    }
    const allowedToShip = isStaff ? has('shipping') || has('orders') : canSupplierShip;
    if (!allowedToShip) {
      throw new Error(
        'Step failed (Permission Check): Your account does not have shipping permission. Ask the importer administrator to enable "Manage shipments" in Team & Roles.',
      );
    }
    if (payload.target_mode === 'new' && isStaff) {
      throw new Error(
        'Step failed (Portal Restriction): Shipment bookings are created by the assigned supplier in the Supplier Portal. Use "Add to Booked Shipment" to allocate ready PO items into an existing booking.',
      );
    }
    const effectiveSupplierId = !isStaff ? activeProfile.supplier_id || '' : payload.supplier_id;
    if (!effectiveSupplierId) {
      throw new Error('Step failed (Validation): Supplier company is missing.');
    }
    const now = new Date().toISOString();
    const isAir = payload.freight_mode === 'Air Freight';

    const poById = new Map(records.filter((r) => r.kind === 'PO').map((p) => [p.id, p]));
    const allPOLinesMap = new Map<string, POLine>();
    poById.forEach((p) => (p.po_lines || []).forEach((l) => allPOLinesMap.set(l.id, l)));

    // Strictly enforce supplier ownership before writing to Firestore
    if (!isStaff) {
      for (const item of payload.items) {
        const po = poById.get(item.po_id);
        if (!po || po.supplier_id !== effectiveSupplierId) {
          throw new Error('Step failed (Ownership Check): You can only allocate ready quantities from your own company’s Purchase Orders.');
        }
      }
      if (payload.target_mode === 'existing' && payload.existing_shipment_id) {
        const existingShp = records.find((r) => r.id === payload.existing_shipment_id);
        if (!existingShp || existingShp.supplier_id !== effectiveSupplierId) {
          throw new Error('Step failed (Ownership Check): You can only allocate items into your own company’s booked shipments.');
        }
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
    const multiSupIds = !isStaff
      ? [effectiveSupplierId]
      : Array.from(
          new Set(
            [effectiveSupplierId, ...(payload.multi_supplier_ids || []), ...payload.items.map((i) => i.supplier_id)].filter(
              Boolean,
            ),
          ),
        );

    const existingRecordIds = new Set(records.map((r) => r.id));

    if (payload.target_mode === 'new' && payload.new_shipment) {
      targetShipmentId = payload.booking_id || `rec-shp-${Date.now()}`;
      targetRef =
        (payload.new_shipment.reference || '').trim() ||
        `SHP-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`;
      const cleanTitle =
        (payload.new_shipment.title || '').trim() ||
        `New ${payload.freight_mode} Booking — ${targetRef}`;
      const containerType = payload.new_shipment.container_type || (isAir ? 'Air Freight' : '40ft HQ');
      const spec = CONTAINER_CAPACITY_SPECS[containerType] || CONTAINER_CAPACITY_SPECS['40ft HQ'];
      const maxCbm = payload.new_shipment.max_cbm || spec.defaultMaxCbm;
      const maxKg = payload.new_shipment.max_kg || spec.defaultMaxKg;
      const newContainerId = !isAir ? `cnt-${targetShipmentId.replace(/^rec-shp-/, '')}` : null;
      targetContainerId = newContainerId;

      const newContainers: ContainerRecord[] = !isAir
        ? [
            {
              id: newContainerId!,
              shipment_id: targetShipmentId,
              container_no: (payload.new_shipment.container_no || '').trim() || 'TBD-CNT-001',
              size: payload.new_shipment.container_size || containerType,
              container_type: containerType,
              seal_no: payload.new_shipment.seal_no || '',
              max_cbm: maxCbm,
              max_kg: maxKg,
            },
          ]
        : [];

      const firstPoId = payload.items[0]?.po_id || null;
      const detailsText = `Booked ${containerType} created by ${activeProfile.name}. Ready for PO item allocation.`;
      newShipmentRecord = {
        id: targetShipmentId,
        kind: 'Shipment',
        reference: targetRef,
        title: cleanTitle,
        supplier_id: effectiveSupplierId,
        multi_supplier_ids: multiSupIds,
        status: 'Booked',
        currency: payload.new_shipment.currency || 'USD',
        progress: 25,
        amount: payload.new_shipment.freight_cost || '0.00',
        eta: payload.new_shipment.eta || undefined,
        etd: payload.new_shipment.etd || undefined,
        atd: payload.new_shipment.atd || undefined,
        freight_mode: payload.freight_mode,
        container_type: containerType,
        shipping_method: payload.new_shipment.shipping_method,
        freight_forwarder: payload.new_shipment.freight_forwarder || undefined,
        shipping_line: payload.new_shipment.shipping_line || undefined,
        booking_ref: payload.new_shipment.booking_ref || undefined,
        seal_no: payload.new_shipment.seal_no || undefined,
        voyage: payload.new_shipment.voyage || undefined,
        freight_quote_ref: payload.new_shipment.freight_quote_ref || undefined,
        max_cbm: maxCbm,
        max_kg: maxKg,
        vessel: !isAir ? payload.new_shipment.vessel || 'Vessel TBD' : undefined,
        carrier_name: isAir ? payload.new_shipment.carrier_name || 'Air Cargo Carrier' : undefined,
        tracking_number: isAir ? payload.new_shipment.tracking_number || '' : undefined,
        flight_number: isAir ? payload.new_shipment.flight_number || '' : undefined,
        pol: payload.new_shipment.pol,
        pod: payload.new_shipment.pod,
        final_destination: payload.new_shipment.final_destination || undefined,
        consignee: 'Global Waves Limited',
        notify_party: 'Global Waves Limited — Import Logistics',
        sf21_purchase_order: firstPoId || undefined,
        containers: newContainers,
        details: payload.new_shipment.notes || detailsText,
        created_at: now,
        updated_at: now,
      };
    } else {
      const existing = records.find((r) => r.id === targetShipmentId);
      targetRef = existing?.reference || targetShipmentId;
      if (isAir) targetContainerId = null;
    }

    // Check container capacity utilisation before submitting
    const targetShpForCheck = newShipmentRecord || records.find((r) => r.id === targetShipmentId);
    if (targetShpForCheck && payload.items.length > 0) {
      const util = calculateContainerUtilisation(
        targetShpForCheck,
        newShipmentRecord ? [] : allocations.filter((a) => a.shipment_id === targetShipmentId),
        poById,
        allPOLinesMap,
        payload.items.map((it) => ({
          po_id: it.po_id,
          po_line_id: it.po_line_id,
          quantity: parsePositiveQty(it.quantity),
          cartons: it.cartons,
          cbm: Number(it.cbm || 0),
          grossKg: Number(it.gross_kg || 0),
          netKg: Number(it.net_kg || 0),
        })),
      );
      if (util.isOverloaded) {
        throw new Error(
          `Step failed (Capacity Check): Shipment capacity exceeded (${util.cbmUtilizationPct}% volume / ${util.weightUtilizationPct}% weight). Reduce quantities or choose another booked shipment.`,
        );
      }
    }

    const baseKey = payload.submission_key || `sub-${Date.now()}`;
    const createdAllocs: Array<ShipmentAllocation & { supplier_id: string }> = payload.items.map((item, idx) => ({
      id: `alloc-${baseKey}-${idx}`,
      shipment_id: targetShipmentId,
      supplier_id: !isStaff ? effectiveSupplierId : item.supplier_id || effectiveSupplierId,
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

    // Execute conflict-safe, retry-safe save; any error is rethrown so the modal keeps selections open and shows which step failed
    if (createdAllocs.length > 0) {
      await allocateReadyItemsTransactionInFirestore({
        newShipment: newShipmentRecord,
        targetShipmentId,
        allocations: createdAllocs,
        existingAllocations: allocations,
        existingRecordIds,
        actorSide: isStaff ? 'importer' : 'supplier',
        actorSupplierId: isStaff ? null : effectiveSupplierId,
        mergedMultiSupplierIds: multiSupIds,
        actorDiagnostics: {
          role: activeProfile.role,
          team_role: activeProfile.team_role,
          approval_status: activeProfile.approval_status,
          shipping_perm: activeProfile.permissions?.shipping,
          email_verified: Boolean(authUser?.emailVerified),
        },
      });
    } else if (newShipmentRecord) {
      await createShipmentBookingInFirestore({
        shipment: newShipmentRecord,
        actorSide: isStaff ? 'importer' : 'supplier',
        actorSupplierId: isStaff ? null : effectiveSupplierId,
        existingRecordIds,
        actorDiagnostics: {
          role: activeProfile.role,
          team_role: activeProfile.team_role,
          approval_status: activeProfile.approval_status,
          shipping_perm: activeProfile.permissions?.shipping,
          email_verified: Boolean(authUser?.emailVerified),
        },
      });
    }

    // Secondary non-blocking updates after primary atomic write succeeds
    if (payload.source_quote_id && newShipmentRecord) {
      void updateFreightQuoteInFirestore(payload.source_quote_id, {
        booked_shipment_id: targetShipmentId,
        updated_at: now,
      }).catch(() => {});
    }
    if (newShipmentRecord) {
      void createAlertInFirestore({
        id: `al-shp-book-${Date.now()}`,
        record_id: targetShipmentId,
        supplier_id: effectiveSupplierId,
        user_id: activeProfile.id,
        body: `New ${payload.freight_mode} booking ${targetRef} created by ${activeProfile.name} (Status: Booked).`,
        seen: false,
        created_at: now,
      }).catch(() => {});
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
        ? `Added ${payload.items.length} ready PO line(s) to booked ${payload.freight_mode} ${targetRef} (${cargoSummary.totalUnits} units, ${cargoSummary.totalCartons} ctns, ${cargoSummary.grossKgText} kg GW / ${cargoSummary.netKgText} kg NW, ${cargoSummary.cbmText} CBM${
            isAir ? `, Chargeable ${cargoSummary.chargeableKgText} kg` : ''
          }).`
        : `Created new ${payload.freight_mode} booking ${targetRef} (${payload.new_shipment?.pol || 'Origin'} → ${payload.new_shipment?.pod || 'Destination'}).`,
      effectiveSupplierId,
      { new_status: 'Booked', quantity_change: payload.items.length > 0 ? `+${cargoSummary.totalUnits} units` : undefined },
    );
    setFreightConsolidatorConfig(null);
    setActivePOId(null);
    setShipmentsTab('planning');
    setPage('Shipments');
    setActiveShipmentId(targetShipmentId);
    notify(
      payload.items.length > 0
        ? `Added ${payload.items.length} PO item(s) to booked ${payload.freight_mode} ${targetRef}: ${cargoSummary.totalUnits} units · ${cargoSummary.totalCartons} ctns · ${cargoSummary.grossKgText} kg · ${cargoSummary.cbmText} CBM.`
        : `Created ${payload.freight_mode} booking ${targetRef} (Booked). You can now add ready PO items to it.`,
    );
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
    const allPOs = records.filter((r) => r.kind === 'PO');
    const poLines = allPOs.flatMap((p) => p.po_lines || []);
    const shpAllocs = allocations.filter((a) => a.shipment_id === shipment.id);
    const result = await buildDraftBillOfLadingXlsx({
      shipment,
      supplier,
      suppliers,
      containers: shipment.containers || [],
      allocations: shpAllocs,
      poLines,
      purchaseOrders: allPOs,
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

    if (confirmed) {
      const poById = new Map(records.filter((r) => r.kind === 'PO').map((p) => [p.id, p]));
      const lineById = new Map<string, POLine>();
      poById.forEach((p) => (p.po_lines || []).forEach((l) => lineById.set(l.id, l)));
      const util = calculateContainerUtilisation(
        existingShp,
        allocations.filter((a) => a.shipment_id === shipmentId),
        poById,
        lineById,
      );
      if (util.isOverloaded) {
        notify(
          `Cannot confirm container ${existingShp.reference}: capacity overloaded (${util.cbmUtilizationPct}% volume / ${util.weightUtilizationPct}% weight).`,
        );
        return;
      }
    }

    const nextImpConfirmed = party === 'importer' ? confirmed : Boolean(existingShp.importer_confirmed);
    const nextSupConfirmed = party === 'supplier' ? confirmed : Boolean(existingShp.supplier_confirmed);
    const bothConfirmed = nextImpConfirmed && nextSupConfirmed;
    const nextStatus = bothConfirmed
      ? 'Confirmed'
      : nextImpConfirmed && !nextSupConfirmed
      ? 'Awaiting Supplier Confirmation'
      : !nextImpConfirmed && nextSupConfirmed
      ? 'Awaiting Importer Confirmation'
      : 'Draft';

    const patch =
      party === 'importer'
        ? {
            importer_confirmed: confirmed,
            importer_confirmed_by: confirmed ? activeProfile.name : '',
            importer_confirmed_at: confirmed ? now : '',
            status: isShipmentInDraftPlanning(existingShp) || existingShp.status === 'Confirmed' ? nextStatus : existingShp.status,
            progress: bothConfirmed ? Math.max(existingShp.progress || 25, 45) : existingShp.progress || 25,
            updated_at: now,
          }
        : {
            supplier_confirmed: confirmed,
            supplier_confirmed_by: confirmed ? activeProfile.name : '',
            supplier_confirmed_at: confirmed ? now : '',
            status: isShipmentInDraftPlanning(existingShp) || existingShp.status === 'Confirmed' ? nextStatus : existingShp.status,
            progress: bothConfirmed ? Math.max(existingShp.progress || 25, 45) : existingShp.progress || 25,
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
        `${confirmed ? 'Confirmed' : 'Revoked'} ${party} container details on ${existingShp.reference} (${patch.status}).`,
        existingShp.supplier_id,
        { previous_status: existingShp.status, new_status: patch.status },
      );
      if (bothConfirmed) {
        await registerDraftBLForShipment(nextShp);
        await createAlertInFirestore({
          id: `al-bl-${Date.now()}`,
          record_id: shipmentId,
          supplier_id: existingShp.supplier_id,
          user_id: activeProfile.id,
          body: `Both parties confirmed ${existingShp.reference} — Status Confirmed & Draft Excel Bill of Lading (.xlsx) generated in Custom Docs`,
          seen: false,
          created_at: now,
        });
        notify(`Both parties confirmed ${existingShp.reference}. Container is now Confirmed and Draft Excel B/L generated!`);
      } else {
        if (confirmed) {
          await createAlertInFirestore({
            id: `al-shp-conf-${Date.now()}`,
            record_id: shipmentId,
            supplier_id: existingShp.supplier_id,
            user_id: activeProfile.id,
            body: `${activeProfile.name} confirmed ${party} container details on ${existingShp.reference} (${patch.status}).`,
            seen: false,
            created_at: now,
          });
        }
        notify(`${party === 'importer' ? 'Importer' : 'Supplier'} container confirmation updated (${patch.status}).`);
      }
    });
  };

  const handleTogglePackingVerified = async (shipmentId: string, verified: boolean) => {
    if (!activeProfile) return;
    const now = new Date().toISOString();
    const shp = records.find((r) => r.id === shipmentId);
    if (!shp) return;
    runAsync(async () => {
      await updateRecordInFirestore(shipmentId, {
        packing_verified_by_supplier: verified,
        packing_verified_at: verified ? now : '',
        updated_at: now,
      });
      if (verified) {
        await createAlertInFirestore({
          id: `al-pack-${Date.now()}`,
          record_id: shipmentId,
          supplier_id: shp.supplier_id,
          user_id: activeProfile.id,
          body: `${activeProfile.name} verified packing weights, cartons & CBM on ${shp.reference}.`,
          seen: false,
          created_at: now,
        });
      }
      logActivity(
        'Shipment',
        shipmentId,
        shp.reference,
        verified ? 'PACKING_VERIFIED' : 'PACKING_UNVERIFIED',
        `${verified ? 'Verified' : 'Unverified'} packing weights, cartons & CBM on ${shp.reference}.`,
        shp.supplier_id,
      );
      notify(verified ? `Packing details verified for ${shp.reference}.` : `Packing verification cleared.`);
    });
  };

  const handleConfirmGoodsReceived = async (shipmentId: string, lines: ReceivingLineDraft[]) => {
    const canReceive = isStaff && (isImporterAdmin || has('shipping') || has('orders') || has('confirm'));
    if (!activeProfile || !canReceive) {
      throw new Error('Only authorised Importer staff can confirm goods received and mark shipments delivered.');
    }
    const shp = records.find((r) => r.id === shipmentId);
    if (!shp || lines.length === 0) {
      throw new Error('No allocated cargo lines were found to confirm for this shipment.');
    }
    const now = new Date().toISOString();
    const affectedPoIds = new Set(lines.map((l) => l.poId));
    const affectedPOs = records.filter((r) => r.kind === 'PO' && affectedPoIds.has(r.id));
    const allShipments = records.filter((r) => r.kind === 'Shipment');
    const totalRecv = lines.reduce((s, l) => s + l.receivedQty, 0);
    const totalIssues = lines.reduce((s, l) => s + l.damagedQty + l.missingQty + l.wrongItemQty, 0);
    const actEntry = buildActivityEntry(
      'Shipment',
      shipmentId,
      shp.reference,
      'GOODS_RECEIVED_CONFIRMED',
      `Confirmed goods received for ${shp.reference}: ${totalRecv} good unit(s) received${
        totalIssues > 0 ? `, ${totalIssues} discrepancy unit(s) logged` : ''
      }.`,
      shp.supplier_id,
      now,
    );
    if (!actEntry) {
      throw new Error('Unable to record activity audit entry for goods receiving.');
    }

    const res = await recordShipmentReceivingBatchInFirestore({
      shipmentId,
      receiverName: activeProfile.name,
      receivingLines: lines,
      affectedPOs,
      allAllocations: allocations,
      allShipments,
      alert: {
        id: `al-recv-${Date.now()}`,
        record_id: shipmentId,
        supplier_id: shp.supplier_id,
        user_id: activeProfile.id,
        body: `Goods received confirmed on ${shp.reference} (${totalRecv} units${
          totalIssues > 0 ? `, ${totalIssues} discrepancies` : ''
        }).`,
        seen: false,
        created_at: now,
      },
      activity: actEntry,
    });
    notify(
      res.completedPoRefs.length > 0
        ? `Goods received confirmed for ${shp.reference}. Completed PO(s): ${res.completedPoRefs.join(', ')}.`
        : `Goods received confirmed for ${shp.reference}. Linked POs remain open for remaining undelivered items.`,
    );
  };

  const handleRaiseClaimFromReceiving = (payload: {
    poId: string;
    supplierId: string;
    sku: string;
    productName: string;
    damagedQty: number;
    missingQty: number;
    wrongQty: number;
    shipmentRef: string;
  }) => {
    const po = records.find((r) => r.id === payload.poId);
    const line = (po?.po_lines || []).find((l) => l.internal_sku === payload.sku);
    const issueQty = payload.damagedQty + payload.missingQty + payload.wrongQty;
    const estAmt = line ? (issueQty * Number(line.unit_price || 0)).toFixed(2) : '0.00';
    const category =
      payload.damagedQty > 0
        ? 'Damaged Goods'
        : payload.missingQty > 0
        ? 'Short Shipment'
        : 'Wrong Item';
    handleRaiseClaimTicket({
      reference: `CLM-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`,
      title: `${payload.sku} · ${payload.productName} (${payload.shipmentRef})`,
      supplier_id: payload.supplierId,
      linked_record_id: payload.poId,
      claim_sku: payload.sku,
      claim_product_name: payload.productName,
      claim_category: category,
      priority: 'High',
      currency: po?.currency || 'USD',
      amount: estAmt,
      details: `Raised directly from Goods Receiving on ${payload.shipmentRef}: Damaged=${payload.damagedQty}, Missing=${payload.missingQty}, Wrong Item=${payload.wrongQty}.`,
      attachments: [],
    });
    setActiveShipmentId(null);
    setPage('Claims');
  };

  // =========================================================================
  // IMPORTER-ONLY LANDED COST CALCULATOR HANDLERS (STRICTLY CONFIDENTIAL)
  // =========================================================================

  const handleSaveLandedCostSheet = async (sheet: LandedCostSheet) => {
    if (!activeProfile || !isStaff) return;
    await saveLandedCostSheetInFirestore(sheet);
    logActivity(
      'LandedCost',
      sheet.shipment_id,
      sheet.shipment_ref,
      'LANDED_COST_SHEET_SAVED',
      `Updated Landed Cost configuration for ${sheet.shipment_ref} (Basis: ${sheet.quantity_basis}, Status: ${sheet.status}).`,
      '',
    );
    notify(`Saved Landed Cost settings for ${sheet.shipment_ref}.`);
  };

  const handleSaveShipmentExpense = async (expense: ShipmentExpense, isUpdate: boolean) => {
    if (!activeProfile || !isStaff) return;
    await saveShipmentExpenseInFirestore(expense, isUpdate);
    logActivity(
      'LandedCost',
      expense.shipment_id,
      expense.shipment_ref,
      isUpdate ? 'LANDED_COST_EXPENSE_UPDATED' : 'LANDED_COST_EXPENSE_ADDED',
      `${isUpdate ? 'Updated' : 'Added'} ${expense.stage} expense "${expense.custom_category || expense.category}" (${expense.currency} ${expense.amount} = NZD ${expense.nzd_amount}) on ${expense.shipment_ref}.`,
      '',
    );
    notify(`${isUpdate ? 'Updated' : 'Added'} expense on ${expense.shipment_ref}.`);
  };

  const handleDeleteShipmentExpense = async (expenseId: string, shipmentRef: string) => {
    if (!activeProfile || !isStaff) return;
    await deleteShipmentExpenseInFirestore(expenseId);
    logActivity(
      'LandedCost',
      expenseId,
      shipmentRef,
      'LANDED_COST_EXPENSE_DELETED',
      `Deleted shipment expense from ${shipmentRef}.`,
      '',
    );
    notify(`Removed expense from ${shipmentRef}.`);
  };

  const handleFinaliseLandedCostSheet = async (params: {
    sheet: LandedCostSheet;
    historyEntries: SkuLandedCostHistoryEntry[];
  }) => {
    if (!activeProfile || !isStaff) return;
    const now = new Date().toISOString();
    const actEntry = buildActivityEntry(
      'LandedCost',
      params.sheet.shipment_id,
      params.sheet.shipment_ref,
      'LANDED_COST_FINALISED',
      `Finalised & locked Landed Cost for ${params.sheet.shipment_ref} (Rev ${params.sheet.finalised_revision || 1}) across ${params.historyEntries.length} SKU(s).`,
      '',
      now,
    );
    if (!actEntry) return;
    await finaliseLandedCostBatchInFirestore({
      sheet: params.sheet,
      historyEntries: params.historyEntries,
      activity: actEntry,
    });
    notify(`Finalised & locked Landed Cost for ${params.sheet.shipment_ref}. SKU Cost History updated.`);
  };

  const handleUploadCustomDoc = async (
    docInput: Omit<CustomDocument, 'id' | 'uploaded_by' | 'uploaded_role' | 'uploaded_at' | 'review_status'>,
  ): Promise<void> => {
    if (!activeProfile || isStaff) {
      throw new Error('Custom documents can only be uploaded from the Supplier Portal.');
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

    await createCustomDocInFirestore(entry);
    void createAlertInFirestore({
      id: `al-doc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      record_id: docInput.record_id,
      supplier_id: docInput.supplier_id,
      user_id: activeProfile.id,
      body: `${activeProfile.name} uploaded ${docInput.doc_category}${
        docInput.custom_category_description ? ` (${docInput.custom_category_description})` : ''
      } — ${docInput.filename} for ${rec?.reference || docInput.record_id}`,
      seen: false,
      created_at: now,
    }).catch(() => {});
    logActivity(
      'Document',
      docInput.record_id,
      rec?.reference || docInput.record_id,
      'CUSTOM_DOC_UPLOADED',
      `Uploaded ${docInput.doc_category}${
        docInput.custom_category_description ? ` (${docInput.custom_category_description})` : ''
      } (${docInput.filename}).`,
      docInput.supplier_id,
    );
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

  const buildActivityEntry = (
    entityType: ActivityEntry['entity_type'],
    entityId: string,
    entityRef: string,
    action: string,
    summary: string,
    explicitSupplierId?: string | null,
    nowIsoOverride?: string,
  ): (ActivityEntry & { supplier_id: string }) | null => {
    if (!activeProfile) return null;
    const nowIso = nowIsoOverride || new Date().toISOString();
    const actorLoc = resolveUserLocation(activeProfile, suppliers);
    const localDt = formatDateTimeInTimezone(nowIso, actorLoc.timezone);
    const derivedSupplierId =
      explicitSupplierId !== undefined
        ? explicitSupplierId || ''
        : records.find((r) => r.id === entityId)?.supplier_id ||
          products.find((p) => p.id === entityId)?.supplier_id ||
          activeProfile.supplier_id ||
          '';

    return {
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      happened_at: nowIso,
      actor_id: activeProfile.id,
      actor_name: (activeProfile.name || activeProfile.email || 'User').trim().slice(0, 120) || 'User',
      actor_role: ROLE_NAMES[activeProfile.team_role] || 'Member',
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
  };

  const handleRaiseClaimTicket = (payload: {
    reference: string;
    title: string;
    supplier_id: string;
    linked_record_id?: string;
    claim_sku?: string;
    claim_product_name?: string;
    claim_category: string;
    priority: 'Low' | 'Medium' | 'High' | 'Critical';
    currency: CurrencyCode;
    amount: string;
    details: string;
    attachments: MediaAttachment[];
  }) => {
    if (!activeProfile) return;
    if (!isStaff || (!isImporterAdmin && !has('claims'))) {
      notify('Only authorised Importer staff can raise claim tickets.');
      return;
    }
    const targetSupplierId = payload.supplier_id || '';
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
      claim_sku: payload.claim_sku ? payload.claim_sku.trim().slice(0, 80) : undefined,
      claim_product_name: payload.claim_product_name ? payload.claim_product_name.trim().slice(0, 200) : undefined,
      claim_attachments: payload.attachments,
      details: payload.details.trim().slice(0, 4000),
      created_at: now,
      updated_at: now,
    };

    runAsync(async () => {
      await createRecordInFirestore(newClaim);
      await bindPrivateFilesToRecord(
        payload.attachments.map((att) => att.url),
        { recordId: id, supplierId: targetSupplierId },
      );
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
      await bindPrivateFilesToRecord(
        attachments.map((att) => att.url),
        { recordId: claimId, supplierId: supId },
      );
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

  const handleUpdateClaimStatus = async (
    claimId: string,
    status: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    const now = new Date().toISOString();
    const rec = records.find((r) => r.id === claimId);
    if (!rec || !activeProfile) {
      return { ok: false, error: 'Claim record or active user session not found.' };
    }
    if (!isStaff) {
      if (isClosedClaimStatus(rec.status)) {
        return { ok: false, error: 'This claim is already resolved/closed and cannot be modified by the supplier.' };
      }
      if (isClosedClaimStatus(status)) {
        return { ok: false, error: 'Only the importer can confirm and resolve a claim.' };
      }
      if (!has('claims')) {
        return { ok: false, error: 'Your account does not have permission to update claims.' };
      }
      if (rec.supplier_id !== activeProfile.supplier_id) {
        return { ok: false, error: 'You can only update claims assigned to your own supplier company.' };
      }
    } else if (!isImporterAdmin && !has('claims')) {
      return { ok: false, error: 'Your account does not have permission to update claim statuses.' };
    }

    if (isClosedClaimStatus(status) && !rec.claim_outcome) {
      return {
        ok: false,
        error:
          'Cannot resolve claim yet — waiting for the supplier to submit the final outcome (Credit Added, Replacement Issued, or Declined).',
      };
    }

    if (inFlightClaimIdsRef.current.has(claimId)) {
      return { ok: false, error: 'A claim update is already in progress. Please wait a moment.' };
    }
    inFlightClaimIdsRef.current.add(claimId);

    try {
      const nextProgress = computeClaimProgress(status);
      const actorName = (activeProfile.name || activeProfile.email || 'User').trim().slice(0, 120);
      const claimPatch: Record<string, unknown> = {
        status,
        progress: nextProgress,
        updated_at: now,
      };
      let creditIdToUpdate: string | null = null;
      let creditPatch: Record<string, unknown> | null = null;
      let replacementIdToUpdate: string | null = null;
      let replacementPatch: Record<string, unknown> | null = null;

      if (isStaff && isClosedClaimStatus(status)) {
        claimPatch.claim_importer_confirmed_by = actorName;
        claimPatch.claim_importer_confirmed_at = now;
        if (rec.claim_outcome === 'Credit Added') {
          creditIdToUpdate = deterministicCreditId(claimId);
          creditPatch = {
            status: 'Confirmed',
            confirmed_by: actorName,
            confirmed_at: now,
            updated_at: now,
          };
        } else if (rec.claim_outcome === 'Replacement Issued') {
          claimPatch.claim_replacement_status = 'Received';
          replacementIdToUpdate = deterministicReplacementId(claimId);
          replacementPatch = {
            status: 'Received',
            received_by: actorName,
            received_at: now,
            updated_at: now,
          };
        }
      } else if (isStaff && status === 'Reopened') {
        if (rec.claim_outcome === 'Credit Added') {
          creditIdToUpdate = deterministicCreditId(claimId);
          creditPatch = {
            status: 'Pending Confirmation',
            updated_at: now,
          };
        }
      } else if (rec.claim_outcome === 'Replacement Issued' && (status === 'Replacement Pending' || status === 'Replacement In Transit')) {
        claimPatch.claim_replacement_status = status;
        replacementIdToUpdate = deterministicReplacementId(claimId);
        replacementPatch = {
          status,
          updated_at: now,
        };
      }

      const activityEntry = buildActivityEntry(
        'Claim',
        claimId,
        rec.reference,
        isClosedClaimStatus(status) ? 'CLAIM_RESOLVED' : 'CLAIM_STATUS_UPDATED',
        `Updated claim ${rec.reference} status from "${rec.status}" to "${status}".`,
        rec.supplier_id,
        now,
      );
      if (!activityEntry) {
        return { ok: false, error: 'Unable to build audit entry for active user.' };
      }

      await updateClaimWorkflowBatchInFirestore({
        claimId,
        claimPatch,
        creditIdToUpdate,
        creditPatch,
        replacementIdToUpdate,
        replacementPatch,
        alert: {
          id: `al-clm-st-${Date.now()}`,
          record_id: claimId,
          supplier_id: rec.supplier_id,
          user_id: activeProfile.id,
          body: `Claim ${rec.reference}: Status updated to "${status}" by ${actorName}.`,
          seen: false,
          created_at: now,
        },
        activity: activityEntry,
      });

      notify(
        isClosedClaimStatus(status)
          ? `Claim ${rec.reference} confirmed and resolved with outcome "${rec.claim_outcome}".`
          : `Claim ${rec.reference} status updated to ${status}.`,
      );
      return { ok: true };
    } catch (err) {
      return { ok: false, error: formatClaimActionError(err) };
    } finally {
      inFlightClaimIdsRef.current.delete(claimId);
    }
  };

  const handleRecordClaimOutcome = async (
    claimId: string,
    payload: {
      outcome: ClaimOutcome;
      outcome_amount?: string;
      outcome_currency?: CurrencyCode;
      outcome_ref?: string;
      outcome_notes?: string;
      replacement_po_id?: string | null;
      replacement_shipment_id?: string | null;
    },
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!activeProfile || isStaff) {
      return { ok: false, error: 'Only an approved supplier user can submit the final claim outcome.' };
    }
    if (!has('claims')) {
      return {
        ok: false,
        error:
          'Your account does not have the "Manage or respond to claims" permission. Ask the importer administrator to enable it in Team & Roles.',
      };
    }
    const rec = records.find((r) => r.id === claimId);
    if (!rec) {
      return { ok: false, error: 'Claim ticket not found. Please refresh the page and try again.' };
    }
    if (rec.supplier_id !== activeProfile.supplier_id) {
      return { ok: false, error: 'You can only update claims assigned to your own supplier company.' };
    }
    if (isClosedClaimStatus(rec.status)) {
      return { ok: false, error: 'This claim is already resolved and its outcome can no longer be edited.' };
    }
    if (inFlightClaimIdsRef.current.has(claimId)) {
      return { ok: false, error: 'Outcome submission is already in progress. Duplicate submission prevented.' };
    }

    const ordersAndShipmentsForSup = visibleRecords.filter(
      (r) => (r.kind === 'PO' || r.kind === 'Shipment') && r.supplier_id === rec.supplier_id,
    );
    const itemInfo = extractClaimItemInfo(rec, visibleProducts, ordersAndShipmentsForSup);
    const validation = validateClaimOutcomeInput(payload, rec.currency, itemInfo);
    if (!validation.ok) {
      return { ok: false, error: validation.error };
    }

    const normalized = validation.data;
    const now = new Date().toISOString();
    const outcomeActorName = (activeProfile.name || activeProfile.email || 'Supplier').trim().slice(0, 120);

    // Resolve selected PO and Shipment for Replacement Issued
    const selectedPo = normalized.replacementPoId
      ? ordersAndShipmentsForSup.find((r) => r.kind === 'PO' && r.id === normalized.replacementPoId) || null
      : itemInfo.po_id
      ? ordersAndShipmentsForSup.find((r) => r.kind === 'PO' && r.id === itemInfo.po_id) || null
      : null;

    const selectedShipment = normalized.replacementShipmentId
      ? ordersAndShipmentsForSup.find((r) => r.kind === 'Shipment' && r.id === normalized.replacementShipmentId) || null
      : null;

    const { claimStatus, replacementStatus } = resolveNextStatusAfterSupplierOutcome(
      normalized.outcome,
      selectedShipment,
    );

    const shipmentRefDisplay =
      normalized.outcome === 'Replacement Issued'
        ? selectedShipment
          ? selectedShipment.reference
          : normalized.outcomeRef || PENDING_SHIPMENT_LABEL
        : normalized.outcomeRef;

    const claimPatch: Record<string, unknown> = {
      status: claimStatus,
      progress: computeClaimProgress(claimStatus),
      claim_sku: normalized.internalSku,
      claim_product_name: normalized.productName,
      claim_outcome: normalized.outcome,
      claim_outcome_amount: normalized.amountStr,
      claim_outcome_currency: normalized.currency,
      claim_outcome_ref:
        normalized.outcome === 'Replacement Issued'
          ? shipmentRefDisplay.slice(0, 120)
          : normalized.outcomeRef,
      claim_outcome_notes: normalized.outcomeNotes,
      claim_outcome_by: outcomeActorName,
      claim_outcome_by_id: activeProfile.id,
      claim_outcome_at: now,
      claim_replacement_po_id: normalized.outcome === 'Replacement Issued' ? selectedPo?.id || null : null,
      claim_replacement_shipment_id:
        normalized.outcome === 'Replacement Issued' ? selectedShipment?.id || null : null,
      claim_replacement_status:
        normalized.outcome === 'Replacement Issued' ? replacementStatus || 'Replacement Pending' : null,
      updated_at: now,
    };

    const creditId = deterministicCreditId(claimId);
    const replId = deterministicReplacementId(claimId);

    const creditRecord: SupplierCreditRecord | null =
      normalized.outcome === 'Credit Added'
        ? {
            id: creditId,
            claim_id: claimId,
            claim_ref: rec.reference,
            supplier_id: rec.supplier_id,
            po_id: selectedPo?.id || itemInfo.po_id || null,
            po_ref: selectedPo?.reference || itemInfo.po_ref || '',
            internal_sku: normalized.internalSku,
            product_name: normalized.productName,
            currency: normalized.currency,
            amount: normalized.amountStr,
            credit_ref: normalized.outcomeRef,
            notes: normalized.outcomeNotes,
            status: 'Pending Confirmation',
            submitted_by: outcomeActorName,
            submitted_by_id: activeProfile.id,
            submitted_at: now,
            updated_at: now,
          }
        : null;

    const replacementRecord: ClaimReplacementRecord | null =
      normalized.outcome === 'Replacement Issued'
        ? {
            id: replId,
            claim_id: claimId,
            claim_ref: rec.reference,
            supplier_id: rec.supplier_id,
            internal_sku: normalized.internalSku,
            product_name: normalized.productName,
            quantity: normalized.replacementQty,
            linked_po_id: selectedPo?.id || null,
            linked_po_ref: selectedPo?.reference || '',
            linked_shipment_id: selectedShipment?.id || null,
            shipment_ref: shipmentRefDisplay.slice(0, 120),
            status: replacementStatus || 'Replacement Pending',
            affects_po_payable: false,
            notes: normalized.outcomeNotes,
            submitted_by: outcomeActorName,
            submitted_by_id: activeProfile.id,
            submitted_at: now,
            updated_at: now,
          }
        : null;

    const outcomeSummaryLabel =
      normalized.outcome === 'Credit Added'
        ? `${normalized.currency} ${normalized.amountStr} credit added (linked to Supplier Credits)`
        : normalized.outcome === 'Replacement Issued'
        ? `${normalized.replacementQty} unit${normalized.replacementQty === 1 ? '' : 's'} of ${normalized.internalSku} (${shipmentRefDisplay}; no PO payable increase)`
        : `Declined — "${normalized.outcomeNotes.slice(0, 140)}"`;

    const activityEntry = buildActivityEntry(
      'Claim',
      claimId,
      rec.reference,
      'SUPPLIER_OUTCOME_SUBMITTED',
      `Supplier ${outcomeActorName} (${activeProfile.id}) submitted outcome "${normalized.outcome}": ${outcomeSummaryLabel}. Claim moved to "${claimStatus}".`,
      rec.supplier_id,
      now,
    );
    if (!activityEntry) {
      return { ok: false, error: 'Unable to record audit trail for active user.' };
    }

    inFlightClaimIdsRef.current.add(claimId);
    try {
      await submitClaimOutcomeBatchInFirestore({
        claimId,
        claimPatch,
        creditRecord,
        replacementRecord,
        supersedeCreditId: normalized.outcome !== 'Credit Added' ? creditId : null,
        cancelReplacementId: normalized.outcome !== 'Replacement Issued' ? replId : null,
        alert: {
          id: `al-clm-out-${Date.now()}`,
          record_id: claimId,
          supplier_id: rec.supplier_id,
          user_id: activeProfile.id,
          body: `Claim ${rec.reference}: Supplier submitted "${normalized.outcome}" — ${outcomeSummaryLabel}. Status: ${claimStatus}.`,
          seen: false,
          created_at: now,
        },
        activity: activityEntry,
      });

      notify(
        `Final outcome "${normalized.outcome}" saved for ${rec.reference}. Status is now "${claimStatus}" awaiting importer confirmation.`,
      );
      return { ok: true };
    } catch (err) {
      return { ok: false, error: formatClaimActionError(err) };
    } finally {
      inFlightClaimIdsRef.current.delete(claimId);
    }
  };

  const handleConfirmClaimOutcome = async (
    claimId: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!activeProfile || !isStaff) {
      return { ok: false, error: 'Only importer staff can confirm and resolve a claim outcome.' };
    }
    if (!isImporterAdmin && !has('claims')) {
      return { ok: false, error: 'Your account does not have permission to confirm claim outcomes.' };
    }
    return handleUpdateClaimStatus(claimId, 'Resolved');
  };

  const handleDisputeOrReopenClaim = async (
    claimId: string,
    disputeNote: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!activeProfile || !isStaff) {
      return { ok: false, error: 'Only importer staff can dispute or reopen a claim.' };
    }
    if (!isImporterAdmin && !has('claims')) {
      return { ok: false, error: 'Your account does not have permission to reopen claims.' };
    }
    const rec = records.find((r) => r.id === claimId);
    if (!rec) {
      return { ok: false, error: 'Claim record not found.' };
    }
    const cleanNote = disputeNote.trim().slice(0, 2000);
    if (rec.claim_outcome === 'Declined' && cleanNote.length < 3) {
      return { ok: false, error: 'Please enter a short reason for disputing or reopening this declined claim.' };
    }
    if (inFlightClaimIdsRef.current.has(claimId)) {
      return { ok: false, error: 'A claim update is already in progress. Please wait.' };
    }

    const now = new Date().toISOString();
    const actorName = (activeProfile.name || activeProfile.email || 'Importer').trim().slice(0, 120);
    const activityEntry = buildActivityEntry(
      'Claim',
      claimId,
      rec.reference,
      'CLAIM_DISPUTED_REOPENED',
      `Importer ${actorName} (${activeProfile.id}) ${
        rec.claim_outcome === 'Declined' ? 'disputed the declined decision and reopened' : 'reopened'
      } claim ${rec.reference}${cleanNote ? `: "${cleanNote}"` : ''}.`,
      rec.supplier_id,
      now,
    );
    if (!activityEntry) {
      return { ok: false, error: 'Unable to record audit entry for active user.' };
    }

    inFlightClaimIdsRef.current.add(claimId);
    try {
      await updateClaimWorkflowBatchInFirestore({
        claimId,
        claimPatch: {
          status: 'Reopened',
          progress: computeClaimProgress('Reopened'),
          claim_dispute_note: cleanNote,
          updated_at: now,
        },
        creditIdToUpdate: rec.claim_outcome === 'Credit Added' ? deterministicCreditId(claimId) : null,
        creditPatch:
          rec.claim_outcome === 'Credit Added'
            ? { status: 'Pending Confirmation', updated_at: now }
            : null,
        alert: {
          id: `al-clm-reopen-${Date.now()}`,
          record_id: claimId,
          supplier_id: rec.supplier_id,
          user_id: activeProfile.id,
          body: `Claim ${rec.reference}: Importer ${actorName} ${
            rec.claim_outcome === 'Declined' ? 'disputed decision & reopened' : 'reopened'
          } this claim${cleanNote ? ` — "${cleanNote.slice(0, 120)}"` : ''}.`,
          seen: false,
          created_at: now,
        },
        activity: activityEntry,
      });

      notify(`Claim ${rec.reference} reopened and supplier notified.`);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: formatClaimActionError(err) };
    } finally {
      inFlightClaimIdsRef.current.delete(claimId);
    }
  };

  const handleAllocateReplacementShipment = async (
    claimId: string,
    shipmentId: string | null,
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!activeProfile) {
      return { ok: false, error: 'Active user session required.' };
    }
    const rec = records.find((r) => r.id === claimId && r.kind === 'Claim');
    if (!rec) {
      return { ok: false, error: 'Claim ticket not found.' };
    }
    if (!isStaff) {
      if (rec.supplier_id !== activeProfile.supplier_id) {
        return { ok: false, error: 'You can only update replacements on your own supplier claims.' };
      }
      if (!has('claims')) {
        return { ok: false, error: 'Your account does not have permission to update claims.' };
      }
    } else if (!isImporterAdmin && !has('claims')) {
      return { ok: false, error: 'Your account does not have permission to update claim replacements.' };
    }
    if (isClosedClaimStatus(rec.status)) {
      return { ok: false, error: 'Resolved claims cannot have their replacement shipment changed.' };
    }
    if (rec.claim_outcome !== 'Replacement Issued') {
      return { ok: false, error: 'Shipments can only be allocated to Replacement Issued claims.' };
    }
    if (inFlightClaimIdsRef.current.has(claimId)) {
      return { ok: false, error: 'An update is already in progress for this claim.' };
    }

    const shipment = shipmentId
      ? visibleRecords.find((r) => r.kind === 'Shipment' && r.id === shipmentId && r.supplier_id === rec.supplier_id) ||
        null
      : null;

    if (shipmentId && !shipment) {
      return { ok: false, error: 'Selected shipment does not exist or belongs to a different supplier.' };
    }
    if (shipment && !isEligibleReplacementShipment(shipment, rec.supplier_id)) {
      return {
        ok: false,
        error: `Shipment ${shipment.reference} (${shipment.status}) is already ${shipment.status} and cannot receive new replacement allocations.`,
      };
    }

    const nextReplStatus =
      shipment && isShipmentInTransitStatus(shipment.status)
        ? ('Replacement In Transit' as const)
        : ('Replacement Pending' as const);
    const shipmentRefLabel = shipment ? shipment.reference : PENDING_SHIPMENT_LABEL;
    const now = new Date().toISOString();
    const actorName = (activeProfile.name || activeProfile.email || 'User').trim().slice(0, 120) || 'User';
    const existingRepl = claimReplacements.find(
      (r) => r.claim_id === claimId && r.status !== 'Cancelled',
    );
    const itemInfo = extractClaimItemInfo(
      rec,
      visibleProducts,
      visibleRecords.filter((r) => (r.kind === 'PO' || r.kind === 'Shipment') && r.supplier_id === rec.supplier_id),
    );
    const parsedQty = Math.max(
      1,
      Math.round(Number(existingRepl?.quantity || rec.claim_outcome_amount || 1)),
    );

    const activityEntry = buildActivityEntry(
      'Claim',
      claimId,
      rec.reference,
      'REPLACEMENT_SHIPMENT_ALLOCATED',
      `${actorName} (${activeProfile.id}) ${
        shipment ? `allocated replacement units to shipment ${shipment.reference}` : 'set replacement shipment to Pending Shipment Allocation'
      } (${nextReplStatus}; no PO payable increase).`,
      rec.supplier_id,
      now,
    );
    if (!activityEntry) {
      return { ok: false, error: 'Unable to record audit entry.' };
    }

    inFlightClaimIdsRef.current.add(claimId);
    try {
      await updateClaimWorkflowBatchInFirestore({
        claimId,
        claimPatch: {
          status: nextReplStatus,
          progress: computeClaimProgress(nextReplStatus),
          claim_replacement_shipment_id: shipment?.id || null,
          claim_replacement_status: nextReplStatus,
          claim_outcome_ref: shipmentRefLabel.slice(0, 120),
          updated_at: now,
        },
        replacementIdToUpdate: deterministicReplacementId(claimId),
        replacementPatch: {
          linked_shipment_id: shipment?.id || null,
          shipment_ref: shipmentRefLabel.slice(0, 120),
          status: nextReplStatus,
          affects_po_payable: false,
          updated_at: now,
        },
        replacementFallback: {
          id: deterministicReplacementId(claimId),
          claim_id: claimId,
          claim_ref: rec.reference,
          supplier_id: rec.supplier_id,
          internal_sku: existingRepl?.internal_sku || itemInfo.internal_sku,
          product_name: existingRepl?.product_name || itemInfo.product_name,
          quantity: parsedQty,
          linked_po_id: existingRepl?.linked_po_id || rec.claim_replacement_po_id || itemInfo.po_id || null,
          linked_po_ref: existingRepl?.linked_po_ref || itemInfo.po_ref || '',
          linked_shipment_id: shipment?.id || null,
          shipment_ref: shipmentRefLabel.slice(0, 120),
          status: nextReplStatus,
          affects_po_payable: false,
          notes: rec.claim_outcome_notes || '',
          submitted_by: actorName,
          submitted_by_id: activeProfile.id,
          submitted_at: now,
          updated_at: now,
        },
        alert: {
          id: `al-clm-repl-${Date.now()}`,
          record_id: claimId,
          supplier_id: rec.supplier_id,
          user_id: activeProfile.id,
          body: `Claim ${rec.reference}: Replacement ${
            shipment ? `allocated to shipment ${shipment.reference}` : 'set to Pending Shipment Allocation'
          } (${nextReplStatus}).`,
          seen: false,
          created_at: now,
        },
        activity: activityEntry,
      });

      notify(
        shipment
          ? `Replacement on ${rec.reference} linked to shipment ${shipment.reference} (${nextReplStatus}).`
          : `Replacement on ${rec.reference} set to Pending Shipment Allocation.`,
      );
      return { ok: true };
    } catch (err) {
      return { ok: false, error: formatClaimActionError(err) };
    } finally {
      inFlightClaimIdsRef.current.delete(claimId);
    }
  };

  const handleRecordPayment = async (payload: RecordPaymentFormPayload): Promise<void> => {
    if (!activeProfile) throw new Error('Not signed in.');
    const now = new Date().toISOString();
    const res = await recordPaymentTransactionInFirestore({
      idempotencyKey: payload.idempotency_key,
      createNewInvoice: payload.create_new_invoice,
      newInvoiceReference: payload.new_invoice_reference,
      newInvoiceTitle: payload.new_invoice_title,
      newInvoiceDueDate: payload.new_invoice_due_date,
      newInvoiceDate: payload.new_invoice_date,
      newInvoiceTotalAmount: payload.new_invoice_total_amount,
      poId: payload.po_id || null,
      supplierId: payload.supplier_id,
      paymentRef: payload.payment_ref,
      paidOn: payload.paid_on,
      method: payload.method,
      currency: payload.currency,
      receivedAmount: payload.amount,
      allocations: payload.allocations,
      overpaymentDecision: payload.overpayment_decision,
      notes: payload.notes,
      confirmationImages: payload.confirmation_images,
      supplierReceiptDocs: payload.supplier_receipt_docs,
      actorId: activeProfile.id,
      actorName: activeProfile.name,
      sourceSubmissionId: payload.source_submission_id || null,
      legacyActiveInstallments: visiblePaymentInstallments,
    });

    const urlsToBind = [
      ...(payload.confirmation_images || []).map((f) => f.url),
      ...(payload.supplier_receipt_docs || []).map((f) => f.url),
    ].filter(Boolean);
    if (urlsToBind.length > 0) {
      await bindPrivateFilesToRecord(urlsToBind, {
        recordId: res.primaryPaymentRecordId,
        supplierId: payload.supplier_id,
      });
    }

    if (res.duplicate) {
      notify(`Payment ${payload.payment_ref} was already recorded (duplicate prevented).`);
      return;
    }

    const creditNote =
      res.unallocatedCreditId && Number(res.unallocatedAmount) > 0
        ? ` Unallocated excess ${payload.currency} ${res.unallocatedAmount} saved as supplier credit.`
        : '';

    await createAlertInFirestore({
      id: `al-pay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      record_id: res.primaryPaymentRecordId,
      supplier_id: payload.supplier_id,
      user_id: activeProfile.id,
      body: `Verified payment ${payload.payment_ref} (${payload.currency} ${payload.amount}, applied ${res.appliedAmount}) on ${res.primaryReference}.${creditNote}`,
      seen: false,
      created_at: now,
    });
    logActivity(
      'Payment',
      res.primaryPaymentRecordId,
      res.primaryReference,
      'PAYMENT_RECORDED',
      `Recorded verified payment ${payload.payment_ref}: ${payload.currency} ${payload.amount} received (${res.appliedAmount} applied, ${res.unallocatedAmount} unallocated) across ${payload.allocations.length || 1} invoice(s).${creditNote}`,
      payload.supplier_id,
    );
    notify(`Recorded verified payment ${payload.payment_ref}.`);
  };

  const handleApplyCreditPayment = (payload: {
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
    const createNew = Boolean(payload.create_new_record || !payload.payment_record_id);
    const parent = payload.payment_record_id
      ? records.find((r) => r.id === payload.payment_record_id)
      : undefined;
    const po = payload.po_id ? records.find((r) => r.id === payload.po_id) : undefined;
    runAsync(async () => {
      await handleRecordPayment({
        idempotency_key: `credit_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        create_new_invoice: createNew,
        new_invoice_reference: createNew ? payload.new_reference : undefined,
        new_invoice_title: createNew ? payload.new_title : undefined,
        new_invoice_due_date: createNew ? payload.paid_on : undefined,
        new_invoice_total_amount: createNew ? payload.total_due_amount || payload.amount : undefined,
        po_id: payload.po_id || parent?.sf21_purchase_order || undefined,
        supplier_id: payload.supplier_id,
        payment_ref: payload.payment_ref,
        paid_on: payload.paid_on,
        method: payload.method || 'Credit Note Offset',
        currency: payload.currency,
        amount: payload.amount,
        allocations: [
          {
            payment_record_id: createNew ? '__NEW_INVOICE__' : payload.payment_record_id!,
            invoice_ref: createNew ? payload.new_reference : parent?.reference,
            po_id: payload.po_id || parent?.sf21_purchase_order || null,
            po_ref: po?.reference,
            amount: payload.amount,
          },
        ],
        notes: payload.notes,
        confirmation_images: payload.confirmation_images || [],
      });
    });
  };

  const handleConfirmPaymentReceipt = async (installmentId: string): Promise<void> => {
    if (!activeProfile) throw new Error('Not signed in.');
    const now = new Date().toISOString();
    const target = paymentInstallments.find((i) => i.id === installmentId);
    await confirmPaymentInstallmentInFirestore(installmentId, activeProfile.name, now);
    if (target) {
      await createAlertInFirestore({
        id: `al-pay-conf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        record_id: target.payment_record_id,
        supplier_id: target.supplier_id,
        user_id: activeProfile.id,
        body: `${activeProfile.name} confirmed receipt of payment ${target.payment_ref} (${target.currency} ${target.amount})`,
        seen: false,
        created_at: now,
      });
      logActivity(
        'Payment',
        target.payment_record_id,
        target.payment_ref,
        'PAYMENT_RECEIPT_CONFIRMED',
        `Supplier confirmed receipt of ${target.currency} ${target.amount} (${target.payment_ref}). Status-only confirmation; no duplicate payment posted.`,
        target.supplier_id,
      );
      notify(`Confirmed receipt of ${target.payment_ref}.`);
    }
  };

  const handleSubmitSupplierPaymentUpload = async (
    payload: SupplierPaymentUploadPayload,
  ): Promise<void> => {
    if (!activeProfile) throw new Error('Not signed in.');
    const supplierId = isStaff ? '' : activeProfile.supplier_id || '';
    if (!supplierId) {
      throw new Error('Only supplier accounts with an assigned company can submit supplier payment documents.');
    }
    const now = new Date().toISOString();

    // Direct attach of a supplier receipt to an already-recorded verified payment (no duplicate payment posted)
    if (
      payload.submission_type === 'payment_receipt' &&
      payload.attach_directly_to_transaction &&
      payload.target_installment_id
    ) {
      const targetInst = visiblePaymentInstallments.find(
        (i) => i.id === payload.target_installment_id,
      );
      if (!targetInst) {
        throw new Error('Selected payment transaction was not found.');
      }
      const res = await attachSupplierReceiptToTransactionInFirestore({
        installmentId: targetInst.id,
        documents: payload.documents,
        actorName: activeProfile.name,
      });
      await bindPrivateFilesToRecord(
        payload.documents.map((d) => d.url),
        { recordId: targetInst.payment_record_id, supplierId },
      );
      await createAlertInFirestore({
        id: `al-pay-rcpt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        record_id: targetInst.payment_record_id,
        supplier_id: supplierId,
        user_id: activeProfile.id,
        body: `${activeProfile.name} attached ${res.attachedCount || payload.documents.length} receipt file(s) to existing payment ${targetInst.payment_ref}.`,
        seen: false,
        created_at: now,
      });
      logActivity(
        'Payment',
        targetInst.payment_record_id,
        targetInst.payment_ref,
        'PAYMENT_RECEIPT_ATTACHED',
        `Attached ${res.attachedCount || payload.documents.length} supplier receipt file(s) to existing transaction ${targetInst.payment_ref} (no new payment posted).`,
        supplierId,
      );
      notify(`Attached receipt file(s) to ${targetInst.payment_ref}.`);
      return;
    }

    const submissionId = `psub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const submission: PaymentSubmission = {
      id: submissionId,
      supplier_id: supplierId,
      submission_type: payload.submission_type,
      status: 'Pending Review',
      po_id: payload.po_id || null,
      po_ref: payload.po_ref,
      payment_record_id: payload.payment_record_id || null,
      invoice_ref: payload.invoice_ref,
      target_installment_id: payload.target_installment_id || null,
      reference: payload.reference.trim(),
      title: payload.title?.trim(),
      currency: payload.currency,
      amount: payload.amount,
      invoice_date: payload.invoice_date,
      due_date: payload.due_date,
      payment_date: payload.payment_date,
      payment_method: payload.payment_method,
      notes: payload.notes,
      extraction_status: payload.extraction_status,
      extraction_summary: payload.extraction_summary,
      extracted_fields: payload.extracted_fields,
      documents: payload.documents,
      submitted_by: activeProfile.name,
      submitted_by_id: activeProfile.id,
      submitted_at: now,
      idempotency_key: payload.idempotency_key,
    };

    const res = await createPaymentSubmissionInFirestore({
      submission,
      idempotencyKey: payload.idempotency_key,
    });
    await bindPrivateFilesToRecord(
      payload.documents.map((d) => d.url),
      { recordId: payload.payment_record_id || res.submissionId, supplierId },
    );

    if (res.duplicate) {
      notify(`Upload ${payload.reference} was already submitted (duplicate prevented).`);
      return;
    }

    await createAlertInFirestore({
      id: `al-psub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      record_id: payload.payment_record_id || payload.po_id || res.submissionId,
      supplier_id: supplierId,
      user_id: activeProfile.id,
      body: `${activeProfile.name} submitted ${payload.submission_type} ${payload.reference} (${payload.currency} ${payload.amount}) for Importer review.`,
      seen: false,
      created_at: now,
    });
    logActivity(
      'Payment',
      payload.payment_record_id || res.submissionId,
      payload.reference,
      'PAYMENT_UPLOAD_SUBMITTED',
      `Supplier submitted ${payload.submission_type} ${payload.reference} (${payload.currency} ${payload.amount}, ${payload.documents.length} file(s)) awaiting Importer approval.`,
      supplierId,
    );
    notify(`Submitted ${payload.submission_type} ${payload.reference} for Importer review.`);
  };

  const handleApproveInvoiceSubmission = async (
    payload: ApproveInvoiceSubmissionPayload,
  ): Promise<void> => {
    if (!activeProfile) throw new Error('Not signed in.');
    const sub = visiblePaymentSubmissions.find((s) => s.id === payload.submission_id);
    if (!sub) throw new Error('Supplier upload submission not found.');
    const now = new Date().toISOString();

    const existingInvoiceRefsForSupplier = visibleRecords
      .filter((r) => r.kind === 'Payment' && r.supplier_id === sub.supplier_id)
      .map((r) => r.reference);

    const res = await approveSupplierInvoiceSubmissionInFirestore({
      submissionId: payload.submission_id,
      reference: payload.reference,
      title: payload.title,
      poId: payload.po_id || null,
      currency: payload.currency,
      amount: payload.amount,
      invoiceDate: payload.invoice_date,
      dueDate: payload.due_date,
      notes: payload.notes,
      actorName: activeProfile.name,
      existingInvoiceRefsForSupplier,
    });

    if (sub.documents?.length) {
      await bindPrivateFilesToRecord(
        sub.documents.map((d) => d.url),
        { recordId: res.paymentRecordId, supplierId: sub.supplier_id },
      );
    }

    if (res.alreadyApproved) {
      notify(`Invoice ${payload.reference} was already approved.`);
      return;
    }

    await createAlertInFirestore({
      id: `al-inv-app-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      record_id: res.paymentRecordId,
      supplier_id: sub.supplier_id,
      user_id: activeProfile.id,
      body: `Importer approved supplier invoice ${payload.reference} (${payload.currency} ${payload.amount}) into Payment Due.`,
      seen: false,
      created_at: now,
    });
    logActivity(
      'Payment',
      res.paymentRecordId,
      payload.reference,
      'INVOICE_APPROVED',
      `Approved supplier invoice ${payload.reference} (${payload.currency} ${payload.amount}) from submission ${sub.id}.`,
      sub.supplier_id,
    );
    notify(`Approved invoice ${payload.reference} into Payment Due.`);
  };

  const handleAttachReceiptSubmission = async (payload: {
    submission_id?: string;
    installment_id: string;
    documents: MediaAttachment[];
    review_notes?: string;
  }): Promise<void> => {
    if (!activeProfile) throw new Error('Not signed in.');
    const targetInst = visiblePaymentInstallments.find((i) => i.id === payload.installment_id);
    if (!targetInst) throw new Error('Target payment transaction not found.');
    const now = new Date().toISOString();

    const res = await attachSupplierReceiptToTransactionInFirestore({
      installmentId: payload.installment_id,
      documents: payload.documents,
      actorName: activeProfile.name,
      submissionId: payload.submission_id || null,
      reviewNotes: payload.review_notes,
    });

    if (payload.documents.length > 0) {
      await bindPrivateFilesToRecord(
        payload.documents.map((d) => d.url),
        { recordId: targetInst.payment_record_id, supplierId: targetInst.supplier_id },
      );
    }

    await createAlertInFirestore({
      id: `al-rcpt-att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      record_id: targetInst.payment_record_id,
      supplier_id: targetInst.supplier_id,
      user_id: activeProfile.id,
      body: `Attached supplier receipt document(s) to existing payment ${targetInst.payment_ref} (no duplicate payment created).`,
      seen: false,
      created_at: now,
    });
    logActivity(
      'Payment',
      targetInst.payment_record_id,
      targetInst.payment_ref,
      'PAYMENT_RECEIPT_ATTACHED',
      `Attached ${res.attachedCount || payload.documents.length} receipt file(s) to payment ${targetInst.payment_ref}.`,
      targetInst.supplier_id,
    );
    notify(`Attached receipt to ${targetInst.payment_ref}.`);
  };

  const handleRejectPaymentSubmission = async (
    submissionId: string,
    reviewNotes: string,
  ): Promise<void> => {
    if (!activeProfile) throw new Error('Not signed in.');
    const sub = visiblePaymentSubmissions.find((s) => s.id === submissionId);
    const now = new Date().toISOString();
    await rejectPaymentSubmissionInFirestore({
      submissionId,
      actorName: activeProfile.name,
      reviewNotes,
    });
    if (sub) {
      await createAlertInFirestore({
        id: `al-psub-rej-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        record_id: sub.payment_record_id || sub.po_id || sub.id,
        supplier_id: sub.supplier_id,
        user_id: activeProfile.id,
        body: `Importer rejected ${sub.submission_type} ${sub.reference}: ${reviewNotes}`,
        seen: false,
        created_at: now,
      });
      logActivity(
        'Payment',
        sub.payment_record_id || sub.id,
        sub.reference,
        'PAYMENT_UPLOAD_REJECTED',
        `Rejected supplier ${sub.submission_type} ${sub.reference}: ${reviewNotes}`,
        sub.supplier_id,
      );
    }
    notify('Submission marked rejected.');
  };

  const handleReversePayment = async (installmentId: string, reason: string): Promise<void> => {
    if (!activeProfile) throw new Error('Not signed in.');
    const now = new Date().toISOString();
    const res = await reversePaymentTransactionInFirestore({
      installmentId,
      reason,
      actorName: activeProfile.name,
      legacyActiveInstallments: visiblePaymentInstallments,
    });
    const primaryInvId = res.affectedInvoiceIds[0] || installmentId;
    await createAlertInFirestore({
      id: `al-pay-rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      record_id: primaryInvId,
      supplier_id: res.supplierId,
      user_id: activeProfile.id,
      body: `Payment ${res.paymentRef} was reversed by ${activeProfile.name}. Reason: ${reason}`,
      seen: false,
      created_at: now,
    });
    logActivity(
      'Payment',
      primaryInvId,
      res.paymentRef,
      'PAYMENT_REVERSED',
      `Reversed verified payment ${res.paymentRef}. Reason: ${reason}. Affected invoices recalculated immediately.`,
      res.supplierId,
    );
    notify(`Reversed payment ${res.paymentRef} and recalculated invoice balance(s).`);
  };

  const handleReconcileOverpayment = async (payload: {
    payment_record_id: string;
    excess_amount: string;
    create_unallocated_credit: boolean;
    note: string;
  }): Promise<void> => {
    if (!activeProfile) throw new Error('Not signed in.');
    const rec = visibleRecords.find((r) => r.id === payload.payment_record_id);
    if (!rec) throw new Error('Invoice record not found.');
    const now = new Date().toISOString();
    const res = await reconcileOverpaidInvoiceInFirestore({
      paymentRecordId: payload.payment_record_id,
      excessAmount: payload.excess_amount,
      createUnallocatedCredit: payload.create_unallocated_credit,
      note: payload.note,
      actorId: activeProfile.id,
      actorName: activeProfile.name,
    });
    await createAlertInFirestore({
      id: `al-pay-rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      record_id: rec.id,
      supplier_id: rec.supplier_id,
      user_id: activeProfile.id,
      body: `Overpayment on ${rec.reference} (${rec.currency} ${payload.excess_amount}) reconciled by ${activeProfile.name}.${res.creditId ? ' Unallocated credit created.' : ''}`,
      seen: false,
      created_at: now,
    });
    logActivity(
      'Payment',
      rec.id,
      rec.reference,
      'PAYMENT_OVERPAYMENT_RECONCILED',
      `Reconciled overpayment of ${rec.currency} ${payload.excess_amount} on ${rec.reference} (original ledger preserved). Note: ${payload.note}`,
      rec.supplier_id,
    );
    notify(`Reconciled overpayment on ${rec.reference}.`);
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
        <div className="sf-card w-full max-w-md p-8 text-center space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EFF6FF] text-[#1660F6]">
            <Building2 className="h-6 w-6" />
          </div>
          <div className="text-xs font-semibold text-[#1660F6]">Global Waves Limited</div>
          <h1 className="text-xl font-bold text-[#0F172A]">SupplyFlow – Global Waves Limited</h1>
          <p className="text-sm text-[#64748B]">Verifying your Google account and workspace access...</p>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 2. GOOGLE SIGN-IN SCREEN (NO DEMO LOGIN)
  // =========================================================================
  if (!authUser) {
    return (
      <div className="sf-shell min-h-screen bg-[#0B1A33] text-[#0F172A] flex items-center justify-center p-6">
        <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-8 flex flex-col justify-between space-y-6 shadow-xl">
            <div className="space-y-5">
              <div className="border-b border-[#EEF2F6] pb-5">
                <div className="flex items-center gap-3">
                  <svg className="h-9 w-9 shrink-0" viewBox="0 0 36 36" fill="none" aria-hidden="true">
                    <path d="M18 3L31 10.5V25.5L18 33L5 25.5V10.5L18 3Z" fill="#1660F6" fillOpacity="0.2" stroke="#38BDF8" strokeWidth="1.8" />
                    <path d="M18 3L31 10.5L18 18L5 10.5L18 3Z" fill="#38BDF8" />
                    <path d="M18 18V33L31 25.5V10.5L18 18Z" fill="#1660F6" />
                    <path d="M18 18V33L5 25.5V10.5L18 18Z" fill="#60A5FA" fillOpacity="0.65" />
                  </svg>
                  <div>
                    <div className="text-xs font-semibold text-[#1660F6]">Global Waves Limited</div>
                    <h1 className="text-xl font-bold text-[#0F172A] leading-tight">SupplyFlow</h1>
                  </div>
                </div>
                <p className="mt-3 text-sm text-[#64748B]">
                  Sign in with your Google account to access purchasing, shipments, customs documents, payments, and supplier collaboration.
                </p>
              </div>

              {authError && <SFBanner tone="error">{authError}</SFBanner>}

              <button
                type="button"
                disabled={authBusy}
                onClick={() => void handleGoogleSignIn()}
                className="w-full inline-flex items-center justify-center gap-3 rounded-xl bg-[#1660F6] px-4 py-3 text-sm font-semibold text-white hover:bg-[#1250D4] disabled:opacity-50 transition-colors cursor-pointer shadow-xs"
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

            <div className="pt-4 border-t border-[#EEF2F6] text-xs text-[#64748B] space-y-1">
              <div className="font-semibold text-[#0F172A] flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 text-[#1660F6]" /> Administrator-Approved Access
              </div>
              <p>
                New accounts submit an access request first. Importer Administration assigns your role and supplier access.
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#122546] text-white p-8 space-y-5 shadow-xl">
            <div className="border-b border-white/10 pb-4">
              <h2 className="text-lg font-bold text-white">Workspace Portals</h2>
              <p className="text-xs text-slate-300 mt-1">
                Importer (max 5 seats) · Supplier / Exporter (max 5 seats)
              </p>
            </div>
            <div className="divide-y divide-white/10 text-xs">
              <div className="py-3.5 first:pt-0 space-y-1">
                <div className="font-semibold text-blue-300">Importer Portal (Administration)</div>
                <p className="text-slate-300 leading-relaxed">
                  Full oversight of Catalogue, RFQs, PO consolidation, Sea/Air Freight, Landed Cost, Customs, Payments, Claims, and Team approvals (NZ Timing).
                </p>
              </div>
              <div className="py-3.5 space-y-1">
                <div className="font-semibold text-white">Employee Portal (Purchasing &amp; Accounts)</div>
                <p className="text-slate-300 leading-relaxed">
                  Role-based access across purchasing, logistics, customs review, and payments (NZ Timing).
                </p>
              </div>
              <div className="py-3.5 last:pb-0 space-y-1">
                <div className="font-semibold text-emerald-300">Supplier Portal (Private per Company)</div>
                <p className="text-slate-300 leading-relaxed">
                  Each supplier accesses only its own RFQs, Purchase Orders, Shipments, Customs Docs, Payments, and Claims (China Yiwu Timing).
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
        <div className="sf-card w-full max-w-2xl p-8 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#EEF2F6] pb-4">
            <div>
              <div className="text-xs font-semibold text-[#1660F6]">Global Waves Limited · Access Control</div>
              <h1 className="mt-1 text-2xl font-bold text-[#0F172A]">Administrator Approval Required</h1>
              <p className="mt-1 text-xs text-[#64748B]">
                Signed in as <strong className="font-mono-tabular text-[#0F172A]">{authUser.email}</strong>
              </p>
            </div>
            <SFButton variant="secondary" onClick={() => void handleLogout()}>
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </SFButton>
          </div>

          {isDeclined ? (
            <SFBanner tone="error" title="Access Request Declined">
              <p>{ownRequest?.review_note || 'Your Google account does not have an approved SupplyFlow profile.'}</p>
              <p className="mt-1 text-[#475569]">
                Contact Global Waves Limited Importer Administration if you believe this was in error.
              </p>
            </SFBanner>
          ) : (
            <>
              {isPending ? (
                <SFBanner tone="warning" title="Waiting for Administrator Review">
                  Your request is saved. Once Importer Administration approves your profile, this screen will unlock automatically.
                </SFBanner>
              ) : (
                <SFBanner tone="info" title="Request Workspace Access">
                  Submit your details below for Importer Administration approval. Your role and supplier company will be assigned after review.
                </SFBanner>
              )}

              <form onSubmit={(e) => void handleSubmitAccessRequest(e)} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block text-xs font-semibold text-[#334155]">
                    Full Name *
                    <input
                      required
                      value={reqName}
                      onChange={(e) => setReqName(e.target.value)}
                      placeholder="Your full name"
                      className="mt-1.5 w-full rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-sm text-[#0F172A]"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-[#334155]">
                    Organization Side *
                    <select
                      value={reqSide}
                      onChange={(e) => {
                        const next = e.target.value as 'importer' | 'supplier';
                        setReqSide(next);
                        setReqCountry(next === 'supplier' ? 'China (Yiwu)' : 'New Zealand');
                      }}
                      className="mt-1.5 w-full rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-sm text-[#0F172A]"
                    >
                      <option value="importer">Importer Side (Global Waves Limited)</option>
                      <option value="supplier">Exporter / Supplier Side</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block text-xs font-semibold text-[#334155]">
                    Company / Department
                    <input
                      value={reqCompanyNote}
                      onChange={(e) => setReqCompanyNote(e.target.value)}
                      placeholder={reqSide === 'supplier' ? 'e.g. Pacific Rim Manufacturing Ltd' : 'e.g. Purchasing Desk'}
                      className="mt-1.5 w-full rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-sm text-[#0F172A]"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-[#334155]">
                    Country &amp; Timezone *
                    <select
                      value={reqCountry}
                      onChange={(e) => setReqCountry(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-sm text-[#0F172A]"
                    >
                      {COUNTRY_LOCATIONS.map((loc) => (
                        <option key={loc.country} value={loc.country}>
                          {loc.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {authError && <p className="text-xs font-medium text-[#B91C1C]">{authError}</p>}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <span className="text-xs text-[#64748B]">
                    Access stays locked until an administrator approves your profile.
                  </span>
                  <SFButton type="submit" disabled={reqSaving}>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {reqSaving ? 'Submitting...' : isPending ? 'Update Request' : 'Submit Access Request'}
                  </SFButton>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    );
  }

  // Guard: Verified email required by Firestore rules
  if (!authUser.emailVerified) {
    return (
      <div className="sf-shell min-h-screen bg-[#EEF3FA] text-[#0F172A] flex items-center justify-center p-6">
        <div className="sf-card w-full max-w-lg p-7 space-y-5">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FEFCE8] text-[#CA8A04]">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-bold text-[#0F172A]">Email Verification Required</h1>
              <p className="text-xs text-[#475569] leading-relaxed">
                Your Google account (<strong className="font-mono-tabular text-[#0F172A]">{authUser.email}</strong>) must have a verified email address before SupplyFlow – Global Waves Limited can open secure database access.
              </p>
            </div>
          </div>
          <div className="flex justify-end">
            <SFButton variant="secondary" onClick={() => void handleLogout()}>
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </SFButton>
          </div>
        </div>
      </div>
    );
  }

  // Guard: Approved supplier account must be linked to a valid Supplier Company ID
  if (activeProfile.role === 'supplier' && !activeProfile.supplier_id) {
    return (
      <div className="sf-shell min-h-screen bg-[#EEF3FA] text-[#0F172A] flex items-center justify-center p-6">
        <div className="sf-card w-full max-w-lg p-7 space-y-5">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FEFCE8] text-[#CA8A04]">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <div className="text-xs font-semibold text-[#1660F6]">Supplier Portal · Account Configuration</div>
              <h1 className="text-lg font-bold text-[#0F172A]">Supplier Company Link Required</h1>
              <p className="text-xs text-[#475569] leading-relaxed">
                Your account (<strong className="font-mono-tabular text-[#0F172A]">{authUser.email}</strong>) is approved as a Supplier user, but no Supplier Company ID is currently assigned to your profile. Please ask Global Waves Limited Importer Administration to link your profile to your supplier company in <strong>Team &amp; Roles</strong>.
              </p>
            </div>
          </div>
          <div className="flex justify-end">
            <SFButton variant="secondary" onClick={() => void handleLogout()}>
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </SFButton>
          </div>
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
  const handleDownloadCustomDocFromPO = async (docItem: CustomDocument) => {
    const rec = visibleRecordById.get(docItem.record_id);
    if (docItem.doc_category === 'Draft Bill of Lading' && rec && rec.kind === 'Shipment') {
      const allPOs = visibleRecords.filter((r) => r.kind === 'PO');
      const poLines = allPOs.flatMap((p) => p.po_lines || []);
      const shpAllocs = allocations.filter((a) => a.shipment_id === rec.id);
      const result = await buildDraftBillOfLadingXlsx({
        shipment: rec,
        supplier: suppliers.find((s) => s.id === rec.supplier_id),
        suppliers,
        containers: rec.containers || [],
        allocations: shpAllocs,
        poLines,
        purchaseOrders: allPOs,
      });
      triggerBytesDownload(
        result.filename,
        result.bytes,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      return;
    }
    if (docItem.data_url) {
      await triggerAuthorizedDownload(docItem.data_url, docItem.filename, { recordId: docItem.record_id });
      return;
    }
    const content = `SupplyFlow – Global Waves Limited Custom Document\nTitle: ${docItem.doc_title}\nCategory: ${docItem.doc_category}${
      docItem.custom_category_description ? ` (${docItem.custom_category_description})` : ''
    }\nRecord: ${rec?.reference || docItem.record_id}\nUploaded By: ${docItem.uploaded_by}\nUploaded At: ${docItem.uploaded_at}\n`;
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = docItem.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const canAccessSupplierCredits = isStaff
    ? has('payment_view') || has('payment_write') || has('claims') || isImporterAdmin
    : true;
  const unreadAlerts = visibleAlerts.filter((a) => !a.seen);
  const tabNotifications = computeTabNotifications({
    currentUserId: activeProfile.id,
    isStaff,
    activePage: page,
    records: visibleRecords,
    allocations,
    customDocs: visibleCustomDocs,
    paymentInstallments: visiblePaymentInstallments,
    paymentSubmissions: visiblePaymentSubmissions,
    freightQuotes: visibleFreightQuotes,
    supplierCredits: visibleSupplierCredits,
    alerts: visibleAlerts,
    messages: visibleMessages,
    activity: visibleActivity,
    products: visibleProducts,
    accessRequests,
    lastVisitedAtByPage: tabLastSeenAt,
  });

  const sidebarItems: Array<{
    id: NavPage;
    label: string;
    icon: React.ReactNode;
    show: boolean;
    badge?: number;
    hasNewActivity?: boolean;
    actionCount?: number;
    tooltip?: string;
  }> = [
    {
      id: 'Dashboard',
      label: 'Dashboard',
      icon: <LayoutDashboard className="h-4 w-4" />,
      show: true,
      ...tabNotifications.Dashboard,
    },
    {
      id: 'Products',
      label: isStaff ? 'Product Catalogue' : 'My Products',
      icon: <Boxes className="h-4 w-4" />,
      show: true,
      ...tabNotifications.Products,
    },
    {
      id: 'RFQs',
      label: isStaff ? 'RFQs' : 'RFQs to Quote',
      icon: <ClipboardList className="h-4 w-4" />,
      show: isStaff || has('quote'),
      ...tabNotifications.RFQs,
    },
    {
      id: 'Purchase Orders',
      label: 'Purchase Orders',
      icon: <ShoppingCart className="h-4 w-4" />,
      show: isStaff ? has('orders') || has('production') || has('confirm') || has('shipping') : true,
      ...tabNotifications['Purchase Orders'],
    },
    {
      id: 'Shipments',
      label: 'Shipments',
      icon: <Ship className="h-4 w-4" />,
      show: isStaff ? has('shipping') || isImporterAdmin : canSupplierShip,
      ...tabNotifications.Shipments,
    },
    {
      id: 'Landed Cost',
      label: 'Landed Cost',
      icon: <Calculator className="h-4 w-4" />,
      show: isStaff,
      ...tabNotifications['Landed Cost'],
    },
    {
      id: 'Custom Docs',
      label: 'Customs',
      icon: <FileCheck2 className="h-4 w-4" />,
      show: isStaff ? has('customs') || has('shipping') || isImporterAdmin : has('customs') || true,
      ...tabNotifications['Custom Docs'],
    },
    {
      id: 'Payments',
      label: 'Payments',
      icon: <Wallet className="h-4 w-4" />,
      show: isStaff ? has('payment_view') || has('payment_write') : has('payment_confirm') || true,
      ...tabNotifications.Payments,
    },
    {
      id: 'Claims',
      label: 'Claims',
      icon: <ShieldCheck className="h-4 w-4" />,
      show: has('claims') || isImporterAdmin || true,
      ...tabNotifications.Claims,
    },
    {
      id: 'Supplier Credits',
      label: 'Supplier Credits',
      icon: <BadgeDollarSign className="h-4 w-4" />,
      show: canAccessSupplierCredits,
      ...tabNotifications['Supplier Credits'],
    },
    {
      id: 'Suppliers',
      label: 'Suppliers',
      icon: <Truck className="h-4 w-4" />,
      show: isStaff && has('suppliers'),
      ...tabNotifications.Suppliers,
    },
    {
      id: 'Activity History',
      label: 'Activity Log',
      icon: <Activity className="h-4 w-4" />,
      show: true,
      ...tabNotifications['Activity History'],
    },
    {
      id: 'Alerts',
      label: 'Messages & Alerts',
      icon: <MessageSquare className="h-4 w-4" />,
      show: true,
      ...tabNotifications.Alerts,
    },
    {
      id: 'Team',
      label: 'Team & Roles',
      icon: <Users className="h-4 w-4" />,
      show: isImporterAdmin,
      ...tabNotifications.Team,
    },
    {
      id: 'Settings',
      label: 'Settings & Data',
      icon: <Settings className="h-4 w-4" />,
      show: isImporterAdmin,
      ...tabNotifications.Settings,
    },
    {
      id: 'Deliverables & Zip',
      label: 'Exports & Zip',
      icon: <Archive className="h-4 w-4" />,
      show: activeProfile.role === 'importer',
      ...tabNotifications['Deliverables & Zip'],
    },
  ];

  // Global Quick Search Results (Products + supplier SKU mappings, RFQs/POs + line SKUs, Shipments, Claims, Suppliers)
  // Strictly scoped to visibleRecords, visibleProducts, and visibleSuppliers with supplier mapping isolation.
  const quickSearchTerm = globalSearch.trim().toLowerCase();
  const quickSearchResults = quickSearchTerm
    ? buildGlobalSearchMatches({
        query: globalSearch,
        visibleRecords,
        visibleProducts,
        visibleSuppliers,
        supplierName,
        isStaff,
        viewerSupplierId: activeProfile.supplier_id,
      }).map((match) => ({
        id: match.id,
        label: match.label,
        sub: match.sub,
        action: () => {
          setGlobalSearch('');
          setGlobalSearchOpen(false);
          if (match.entityType === 'record') {
            const r = visibleRecords.find((rec) => rec.id === match.entityId);
            if (!r) return;
            if (r.kind === 'RFQ') {
              setActivePOId(null);
              setActiveRFQ(r);
            } else if (r.kind === 'PO') {
              setActiveRFQ(null);
              setActivePOId(r.id);
            } else if (r.kind === 'Shipment') setActiveShipmentId(r.id);
            else if (r.kind === 'Payment') setPage('Payments');
            else {
              setActiveClaimIdToOpen(r.id);
              setPage('Claims');
            }
          } else if (match.entityType === 'product') {
            setCatalogueInitialSearch(match.label);
            setCatalogueInitialProductId(match.entityId);
            setPage('Products');
          } else {
            setPage(isStaff ? 'Suppliers' : 'Dashboard');
          }
        },
      }))
    : [];

  const filteredTableRecords = (kind: SFRecord['kind']) => {
    const q = searchQuery.toLowerCase().trim();
    return visibleRecords
      .filter((r) => r.kind === kind)
      .filter((r) => {
        if (kind === 'Shipment') {
          if (shipmentModeFilter !== 'All' && (r.freight_mode || 'Container') !== shipmentModeFilter) {
            return false;
          }
          if (shipmentsTab !== 'ready' && shipmentsTab !== 'quotes') {
            return getShipmentWorkflowTab(r) === shipmentsTab;
          }
        }
        if (kind === 'RFQ' && rfqStatusFilter !== 'All') {
          const flags = classifyRfqWorkflowFlags(r, transferredRfqLineIds);
          if (rfqStatusFilter === 'Awaiting Quotation') return flags.needsSupplierQuote;
          if (rfqStatusFilter === 'Awaiting Approval') return flags.needsImporterApproval;
          if (rfqStatusFilter === 'Ready to Consolidate') return flags.readyToConsolidate;
          if (rfqStatusFilter === 'Converted') return flags.isConverted;
          if (rfqStatusFilter === 'Draft') return flags.isDraft;
        }
        if (kind === 'PO' && poStatusFilter !== 'All') {
          return r.status === poStatusFilter;
        }
        return true;
      })
      .filter((r) => !q || matchRecordSearch(r, q, supplierName(r.supplier_id)).matched);
  };

  const orgDisplayTitle = isStaff ? 'Global Waves Limited' : supplierName(activeProfile.supplier_id || '');
  const portalBadgeLabel = !isStaff
    ? 'Supplier Portal'
    : isImporterAdmin
    ? 'Importer Portal'
    : 'Employee Portal';
  const userInitial = (activeProfile.name || 'U').trim().charAt(0).toUpperCase();
  const visibleNavItems = sidebarItems.filter((item) => item.show);

  return (
    <div className="sf-shell min-h-screen flex flex-col bg-[#0B1A33] text-[#0F172A]">
      {/* Dark Midnight Navy Full-Width Top Bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 md:gap-4 bg-[#0B1A33] px-3.5 md:px-5 h-16 shrink-0">
        {/* Left: Mobile Drawer Toggle + Brand */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open navigation menu"
            className="md:hidden flex h-9 w-9 items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Menu className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setActivePOId(null);
              setActiveRFQ(null);
              setPage('Dashboard');
            }}
            title="SupplyFlow – Global Waves Limited"
            className="flex items-center gap-3 text-left shrink-0 cursor-pointer"
          >
            <svg className="h-9 w-9 shrink-0" viewBox="0 0 36 36" fill="none" aria-hidden="true">
              <path d="M18 3L31 10.5V25.5L18 33L5 25.5V10.5L18 3Z" fill="#1660F6" fillOpacity="0.25" stroke="#38BDF8" strokeWidth="1.8" />
              <path d="M18 3L31 10.5L18 18L5 10.5L18 3Z" fill="#38BDF8" />
              <path d="M18 18V33L31 25.5V10.5L18 18Z" fill="#1660F6" />
              <path d="M18 18V33L5 25.5V10.5L18 18Z" fill="#60A5FA" fillOpacity="0.65" />
            </svg>
            <div className="min-w-0 leading-tight">
              <div className="text-[18px] font-bold tracking-tight text-white">SupplyFlow</div>
              <div className="text-[11px] text-slate-300 truncate max-w-[165px]">{orgDisplayTitle}</div>
            </div>
          </button>
        </div>

        {/* Center Global Search Bar */}
        <div className="relative flex-1 max-w-xl hidden sm:block">
          <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-[#94A3B8]" />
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
            className="w-full rounded-xl bg-white pl-10 pr-16 py-2 text-xs font-medium text-[#0F172A] placeholder:text-[#94A3B8] border border-transparent focus:border-[#60A5FA]"
          />
          <span className="pointer-events-none absolute right-2.5 top-1.5 rounded-md bg-[#F1F5F9] border border-[#E2E8F0] px-1.5 py-0.5 text-[10px] font-mono-tabular font-semibold text-[#64748B]">
            Ctrl + K
          </span>

          {globalSearchOpen && quickSearchTerm.length > 0 && (
            <div className="absolute left-0 right-0 top-11 z-40 rounded-xl border border-[#E2E8F0] bg-white shadow-xl overflow-hidden">
              {quickSearchResults.length > 0 ? (
                <div className="divide-y divide-[#F1F5F9] max-h-72 overflow-y-auto">
                  {quickSearchResults.map((res) => (
                    <button
                      key={res.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        res.action();
                      }}
                      className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-[#EFF6FF] cursor-pointer"
                    >
                      <span className="font-mono-tabular text-xs font-bold text-[#1660F6]">{res.label}</span>
                      <span className="text-xs text-[#475569] truncate">{res.sub}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="px-4 py-4 text-xs text-[#64748B] text-center">
                  No records match &ldquo;{globalSearch}&rdquo;
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Controls: Live Timing, Alerts Bell, Messages, Profile & Sign Out */}
        <div className="flex items-center gap-2.5 md:gap-3 shrink-0">
          <div
            className="hidden xl:inline-flex items-center gap-1.5 text-[11px] text-slate-300 pr-2.5 border-r border-white/15 whitespace-nowrap"
            title={`Active display timing: ${liveTiming.timingName}`}
          >
            <Clock className="h-3.5 w-3.5 text-[#60A5FA]" />
            <span>{liveTiming.shortLabel}:</span>
            <span className="font-mono-tabular text-white font-medium">{liveTiming.formattedNow}</span>
          </div>

          <button
            type="button"
            onClick={() => {
              setActivePOId(null);
              setActiveRFQ(null);
              setPage('Alerts');
            }}
            title="Notifications"
            className="relative flex h-9 w-9 items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Bell className="h-4 w-4" />
            {unreadAlerts.length > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#EF4444] px-1 text-[10px] font-bold font-mono-tabular text-white">
                {unreadAlerts.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setActivePOId(null);
              setActiveRFQ(null);
              setPage('Alerts');
            }}
            title="Messages"
            className="relative flex h-9 w-9 items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <MessageSquare className="h-4 w-4" />
            {visibleMessages.length > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#EF4444] px-1 text-[10px] font-bold font-mono-tabular text-white">
                {visibleMessages.length}
              </span>
            )}
          </button>

          <div className="hidden sm:block h-6 w-px bg-white/15" />

          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#1660F6] text-sm font-bold text-white shrink-0">
              {userInitial}
            </div>
            <div className="hidden md:block leading-tight">
              <div className="text-xs font-semibold text-white truncate max-w-[125px]">{activeProfile.name}</div>
              <div className="text-[11px] text-slate-300 truncate max-w-[135px]">
                {ROLE_NAMES[activeProfile.team_role]}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              title="Sign out"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/15 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile / Tablet Slide-Over Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMobileNavOpen(false)}
            className="fixed inset-0 bg-[#0B1A33]/65 backdrop-blur-[1px]"
          />
          <aside className="relative z-10 flex w-[272px] max-w-[85vw] flex-col bg-[#0B1A33] text-slate-200 px-3.5 py-4 shadow-2xl overflow-y-auto">
            <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-white/10">
              <div className="flex items-center gap-2.5 min-w-0">
                <Building2 className="h-4 w-4 text-[#60A5FA] shrink-0" />
                <span className="text-sm font-bold text-white truncate">{portalBadgeLabel}</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close menu"
                className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Mobile Global Search inside drawer */}
            <div className="relative mb-3 sm:hidden">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#94A3B8]" />
              <input
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search SKU, RFQ, PO, Supplier..."
                className="w-full rounded-lg bg-white pl-8 pr-3 py-1.5 text-xs text-[#0F172A] placeholder:text-[#94A3B8]"
              />
              {quickSearchTerm.length > 0 && (
                <div className="mt-1.5 rounded-lg border border-white/15 bg-white divide-y divide-[#F1F5F9] max-h-48 overflow-y-auto">
                  {quickSearchResults.length > 0 ? (
                    quickSearchResults.map((res) => (
                      <button
                        key={res.id}
                        type="button"
                        onClick={() => {
                          res.action();
                          setMobileNavOpen(false);
                        }}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[#EFF6FF]"
                      >
                        <span className="font-mono-tabular text-xs font-bold text-[#1660F6]">{res.label}</span>
                        <span className="text-[11px] text-[#475569] truncate">{res.sub}</span>
                      </button>
                    ))
                  ) : (
                    <div className="px-3 py-2.5 text-xs text-[#64748B]">No matches found.</div>
                  )}
                </div>
              )}
            </div>

            <nav className="flex flex-col gap-1 flex-1">
              {visibleNavItems.map((item) => {
                const isActive = activePO
                  ? item.id === 'Purchase Orders'
                  : activeRFQ
                  ? item.id === 'RFQs'
                  : page === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActivePOId(null);
                      setActiveRFQ(null);
                      setPage(item.id);
                      setSearchQuery('');
                      setMobileNavOpen(false);
                    }}
                    className={`flex items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-[13px] transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#1660F6] text-white font-semibold'
                        : 'text-slate-200 font-medium hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <span className={isActive ? 'text-white' : 'text-slate-400'}>{item.icon}</span>
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge !== undefined && (
                      <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#EF4444] px-1.5 text-[10px] font-bold font-mono-tabular text-white">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="mt-4 pt-3 border-t border-white/10 text-[11px] text-slate-300 space-y-1">
              <div className="font-medium text-white truncate">{activeProfile.name}</div>
              <div>{ROLE_NAMES[activeProfile.team_role]}</div>
              <div className="font-mono-tabular text-slate-400">
                {liveTiming.shortLabel}: {liveTiming.formattedNow}
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Body Row: Desktop Collapsible Midnight Navy Sidebar + Rounded Light Blue-Grey Canvas */}
      <div className="flex-1 flex flex-col md:flex-row min-h-0">
        <aside
          className={`hidden md:flex ${
            sidebarCollapsed ? 'md:w-[74px]' : 'md:w-[228px]'
          } shrink-0 bg-[#0B1A33] text-slate-200 flex-col justify-between px-3 pb-4 pt-1 transition-all duration-200`}
        >
          <div className="space-y-3">
            {/* Portal Context Box */}
            <div
              className={`flex items-center ${
                sidebarCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3.5'
              } py-2.5 rounded-xl bg-[#1660F6] text-white shadow-xs`}
              title={portalBadgeLabel}
            >
              <Building2 className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && (
                <span className="text-[13px] font-semibold tracking-tight truncate">{portalBadgeLabel}</span>
              )}
            </div>

            {/* Sidebar Navigation */}
            <nav className="flex flex-col gap-0.5">
              {visibleNavItems.map((item) => {
                const isActive = activePO
                  ? item.id === 'Purchase Orders'
                  : activeRFQ
                  ? item.id === 'RFQs'
                  : page === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={item.tooltip ? `${item.label} (${item.tooltip})` : item.label}
                    onClick={() => {
                      setActivePOId(null);
                      setActiveRFQ(null);
                      setPage(item.id);
                      setSearchQuery('');
                    }}
                    className={`relative flex items-center ${
                      sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3.5'
                    } gap-2.5 rounded-xl py-2.5 text-[13px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isActive
                        ? 'bg-[#1660F6] text-white font-semibold shadow-xs'
                        : 'text-slate-200/90 font-medium hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <span className="inline-flex items-center gap-3 min-w-0">
                      <span className={isActive ? 'text-white' : 'text-slate-400'}>{item.icon}</span>
                      {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                    </span>
                    {sidebarCollapsed && item.badge !== undefined && (
                      <span
                        className={`absolute right-1.5 top-1.5 h-2 w-2 rounded-full ${
                          item.hasNewActivity ? 'bg-amber-400' : 'bg-[#EF4444]'
                        }`}
                      />
                    )}
                    {!sidebarCollapsed && item.badge !== undefined && (
                      <span className="inline-flex items-center gap-1 shrink-0">
                        {item.hasNewActivity && (
                          <span
                            className="h-2 w-2 rounded-full bg-amber-400 ring-2 ring-[#0B1A33]"
                            aria-label="New portal activity"
                          />
                        )}
                        <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#EF4444] px-1.5 text-[10px] font-bold font-mono-tabular text-white">
                          {item.badge}
                        </span>
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center justify-end pt-3 mt-4 border-t border-white/10">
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

        {/* Rounded Cool Light Blue-Grey Main Content Canvas */}
        <main className="flex-1 min-w-0 bg-[#EEF3FA] md:rounded-tl-[20px] px-4 py-5 md:px-7 md:py-6 lg:px-8 lg:py-7 overflow-y-auto">
          <div className="max-w-[1440px] mx-auto space-y-6">
            {(() => {
              const activeModuleErrs = Object.entries(moduleErrors).filter(
                ([key]) => !(page === 'Products' && (key === 'products' || key === 'supplier_products')),
              );
              if (activeModuleErrs.length === 0) return null;
              return (
                <SFBanner
                  tone="warning"
                  title={`Some workspace data could not be loaded (${activeModuleErrs.map(([, v]) => v.label).join(', ')})`}
                  action={
                    <SFButton
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setModuleErrors({});
                        setSubRetryNonce((n) => n + 1);
                      }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" /> Retry
                    </SFButton>
                  }
                >
                  {activeModuleErrs[0][1].message}
                </SFBanner>
              );
            })()}
            {activePO ? (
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
                onClose={() => {
                  setActivePOId(null);
                  setPage('Purchase Orders');
                }}
                onUpdateLines={handleUpdatePOLines}
                onConfirmLines={handleConfirmPOLines}
                onUpdateProduction={handleUpdatePOProduction}
                onMoveReadyToShipments={handleMoveReadyItemsToShipments}
                onOpenConsolidateFreight={(po, preselectedIds) => {
                  setFreightConsolidatorConfig({
                    initialPO: po,
                    initialLineIds: preselectedIds,
                    initialTargetMode: 'existing',
                    lockMode: 'existing',
                  });
                }}
                onOpenShipment={(shpId) => setActiveShipmentId(shpId)}
                onOpenCustomDoc={(docId, recId) => openCustomDocsForRecord(recId, docId)}
                onDownloadCustomDoc={handleDownloadCustomDocFromPO}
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
                onRepairPlaceholderSku={handleRepairPoPlaceholderSku}
              />
            ) : activeRFQ ? (() => {
              const liveRfq =
                activeRFQ === 'new'
                  ? null
                  : visibleRecords.find((r) => r.id === activeRFQ.id) ||
                    records.find((r) => r.id === activeRFQ.id) ||
                    activeRFQ;
              const rfqLinkedPos = getRfqLinkedPOs(liveRfq, visibleRecords);
              return (
                <RFQModal
                  rfq={liveRfq}
                  suppliers={visibleSuppliers}
                  catalogue={visibleProducts}
                  priceHistory={priceHistory}
                  skuLandedCostHistory={isStaff ? skuCostHistory : []}
                  transferredPoRefByLineId={transferredPoRefByRfqLineId}
                  linkedPos={rfqLinkedPos}
                  activity={visibleActivity}
                  viewerTimezone={viewerLocation.timezone}
                  isStaff={isStaff}
                  canWrite={has('orders')}
                  canApprove={has('approve')}
                  canQuote={has('quote')}
                  currentUserName={activeProfile.name}
                  onClose={() => {
                    setActiveRFQ(null);
                    setPage('RFQs');
                  }}
                  onOpenPO={(poId) => {
                    setActiveRFQ(null);
                    setActivePOId(poId);
                  }}
                  onOpenConsolidator={
                    isStaff && has('approve') ? () => setShowConsolidator(true) : undefined
                  }
                  onSaveRFQ={handleSaveRFQ}
                  onApproveLines={handleApproveRFQLines}
                />
              );
            })() : (
              <>
            {page === 'Dashboard' && (
              <DashboardView
                isStaff={isStaff}
                isImporterAdmin={isImporterAdmin}
                permissions={permissions}
                activeSupplierId={activeProfile.supplier_id}
                viewerTimezone={viewerLocation.timezone}
                canCreateRfq={has('orders')}
                canApprove={has('approve')}
                orgTitle={orgDisplayTitle}
                records={visibleRecords}
                catalogue={visibleProducts}
                suppliers={visibleSuppliers}
                allocations={allocations}
                customDocs={visibleCustomDocs}
                paymentInstallments={visiblePaymentInstallments}
                claimReplacements={visibleClaimReplacements}
                landedCostSheets={isStaff ? landedCostSheets : []}
                activity={visibleActivity}
                alerts={visibleAlerts}
                onNavigate={(nextPage) => setPage(nextPage)}
                onOpenShipmentsTab={(tab) => {
                  setShipmentsTab(tab);
                  setPage('Shipments');
                }}
                onNewRFQ={() => {
                  setActivePOId(null);
                  setActiveRFQ('new');
                }}
                onOpenConsolidator={() => setShowConsolidator(true)}
                onOpenRFQ={(rfq) => {
                  setActivePOId(null);
                  setActiveRFQ(rfq);
                }}
                onOpenPO={(poId) => {
                  setActiveRFQ(null);
                  setActivePOId(poId);
                }}
                onOpenShipment={(shpId) => setActiveShipmentId(shpId)}
                onOpenCustomDoc={(docId, recId) => {
                  if (docId) setActiveCustomDocId(docId);
                  if (recId) setCustomDocRecordFilterId(recId);
                  setPage('Custom Docs');
                }}
                onOpenClaim={(claimId) => {
                  setActiveClaimIdToOpen(claimId);
                  setPage('Claims');
                }}
              />
            )}

          {page === 'Products' && (
            <CatalogueView
              catalogue={visibleProducts}
              suppliers={visibleSuppliers}
              priceHistory={priceHistory}
              records={visibleRecords}
              allocations={allocations}
              skuLandedCostHistory={isStaff ? skuCostHistory : []}
              isStaff={isStaff}
              isAdmin={isImporterAdmin}
              viewerSupplierId={activeProfile.supplier_id || null}
              canWrite={isStaff && (has('orders') || has('confirm') || has('suppliers'))}
              initialSearch={catalogueInitialSearch}
              initialProductId={catalogueInitialProductId}
              onConsumeInitialSearch={() => setCatalogueInitialSearch('')}
              onConsumeInitialProductId={() => setCatalogueInitialProductId(null)}
              loadError={moduleErrors.products?.message || moduleErrors.supplier_products?.message || null}
              isLoading={!productsLoaded && !moduleErrors.products && !moduleErrors.supplier_products}
              onRetry={() => {
                clearModuleError('products');
                clearModuleError('supplier_products');
                setProductsLoaded(false);
                setSubRetryNonce((n) => n + 1);
              }}
              onSaveProduct={handleSaveProduct}
              onConfirmSupplierSkuIdentity={handleConfirmSupplierSkuIdentity}
              onBulkImportProducts={handleBulkImportProducts}
              onArchiveOrRestoreProduct={handleArchiveOrRestoreProduct}
            />
          )}

          {page === 'RFQs' && (() => {
            const accessibleRfqs = visibleRecords.filter(
              (r) =>
                r.kind === 'RFQ' &&
                (isStaff || !activeProfile.supplier_id || r.supplier_id === activeProfile.supplier_id),
            );
            const rfqMetrics = computeRfqListMetrics(accessibleRfqs, transferredRfqLineIds);
            const filteredRfqs = filterAndSortRfqs(accessibleRfqs, {
              search: rfqSearchQuery,
              statusFilter: rfqStatusFilter,
              isStaff,
              activeSupplierId: activeProfile.supplier_id,
              supplierNameById: supplierName,
              transferredLineIds: transferredRfqLineIds,
            });
            const hasActiveRfqFilters = Boolean(rfqSearchQuery.trim()) || rfqStatusFilter !== 'All';
            const toggleRfqCardFilter = (target: RFQListFilterStatus) => {
              setRfqStatusFilter((prev) => (prev === target ? 'All' : target));
            };

            return (
              <div className="space-y-6">
                <PageHeader
                  title={isStaff ? 'RFQs' : 'RFQs to Quote'}
                  subtitle={
                    isStaff
                      ? 'Request quotes, review supplier pricing and SKUs, approve lines, and consolidate into Purchase Orders.'
                      : 'Review incoming quote requests assigned to your company, submit pricing and packaging, and track approval.'
                  }
                  actions={
                    <>
                      {isStaff && has('approve') && (
                        <SFButton variant="outlineBlue" onClick={() => setShowConsolidator(true)}>
                          <span>Consolidate to PO</span>
                          {rfqMetrics.readyToConsolidateLineCount > 0 && (
                            <span className="rounded-md bg-[#1660F6] px-1.5 py-0.5 text-[10px] font-bold font-mono-tabular text-white">
                              {rfqMetrics.readyToConsolidateLineCount} held
                            </span>
                          )}
                        </SFButton>
                      )}
                      {isStaff && has('orders') && (
                        <SFButton
                          onClick={() => {
                            setActivePOId(null);
                            setActiveRFQ('new');
                          }}
                        >
                          <Plus className="h-3.5 w-3.5" /> New RFQ
                        </SFButton>
                      )}
                    </>
                  }
                />

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <SummaryCard
                    label="Awaiting Quotation"
                    value={rfqMetrics.awaitingQuotationCount}
                    sublabel={
                      rfqMetrics.awaitingQuotationCount === 0
                        ? 'No open quotation requests'
                        : rfqMetrics.awaitingQuotationCount === 1
                        ? '1 RFQ with open quotation'
                        : `${rfqMetrics.awaitingQuotationCount} RFQs with open quotation`
                    }
                    icon={<ClipboardList className="h-5 w-5" />}
                    tone="blue"
                    onClick={() => toggleRfqCardFilter('Awaiting Quotation')}
                    className={
                      rfqStatusFilter === 'Awaiting Quotation'
                        ? 'ring-2 ring-[#1660F6]/40 border-[#1660F6]'
                        : ''
                    }
                  />
                  <SummaryCard
                    label="Awaiting Approval"
                    value={rfqMetrics.awaitingApprovalLineCount}
                    sublabel={
                      rfqMetrics.awaitingApprovalLineCount === 0
                        ? 'All quoted lines reviewed'
                        : `${rfqMetrics.awaitingApprovalLineCount} quoted line${
                            rfqMetrics.awaitingApprovalLineCount === 1 ? '' : 's'
                          } across ${rfqMetrics.awaitingApprovalRfqCount} RFQ${
                            rfqMetrics.awaitingApprovalRfqCount === 1 ? '' : 's'
                          }`
                    }
                    icon={<Clock className="h-5 w-5" />}
                    tone={rfqMetrics.awaitingApprovalLineCount > 0 ? 'amber' : 'slate'}
                    onClick={() => toggleRfqCardFilter('Awaiting Approval')}
                    className={
                      rfqStatusFilter === 'Awaiting Approval'
                        ? 'ring-2 ring-[#1660F6]/40 border-[#1660F6]'
                        : ''
                    }
                  />
                  <SummaryCard
                    label="Ready to Consolidate"
                    value={rfqMetrics.readyToConsolidateLineCount}
                    sublabel={
                      rfqMetrics.readyToConsolidateLineCount === 0
                        ? 'No lines held'
                        : `${rfqMetrics.readyToConsolidateLineCount} approved line${
                            rfqMetrics.readyToConsolidateLineCount === 1 ? '' : 's'
                          } across ${rfqMetrics.readyToConsolidateRfqCount} RFQ${
                            rfqMetrics.readyToConsolidateRfqCount === 1 ? '' : 's'
                          }`
                    }
                    icon={<ShoppingCart className="h-5 w-5" />}
                    tone={rfqMetrics.readyToConsolidateLineCount > 0 ? 'emerald' : 'slate'}
                    onClick={() => toggleRfqCardFilter('Ready to Consolidate')}
                    className={
                      rfqStatusFilter === 'Ready to Consolidate'
                        ? 'ring-2 ring-[#1660F6]/40 border-[#1660F6]'
                        : ''
                    }
                  />
                </div>

                <SurfaceCard>
                  <TableToolbar
                    searchValue={rfqSearchQuery}
                    onSearchChange={setRfqSearchQuery}
                    searchPlaceholder={
                      isStaff
                        ? 'Search RFQs by ref, SKU, title, or supplier...'
                        : 'Search RFQs by ref, SKU, or title...'
                    }
                  >
                    <select
                      value={rfqStatusFilter}
                      onChange={(e) => setRfqStatusFilter(e.target.value as RFQListFilterStatus)}
                      aria-label="Filter RFQs by status"
                      className="rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-xs font-medium text-[#334155]"
                    >
                      <option value="All">All Statuses</option>
                      <option value="Awaiting Quotation">Awaiting Quotation</option>
                      <option value="Awaiting Approval">Awaiting Approval</option>
                      <option value="Ready to Consolidate">Ready to Consolidate</option>
                      <option value="Converted">Converted</option>
                      {isStaff && <option value="Draft">Draft</option>}
                    </select>
                    {hasActiveRfqFilters && (
                      <SFButton
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setRfqSearchQuery('');
                          setRfqStatusFilter('All');
                        }}
                      >
                        Clear filters
                      </SFButton>
                    )}
                  </TableToolbar>

                  <div className="sf-table-scroll">
                    <table className="w-full text-left border-collapse text-[13px]">
                      <thead>
                        <tr>
                          <th className="px-5 py-3.5">Reference</th>
                          <th className="px-4 py-3.5">Title</th>
                          {isStaff && <th className="px-4 py-3.5">Supplier</th>}
                          <th className="px-4 py-3.5">Respond By</th>
                          <th className="px-4 py-3.5 text-right">Approved / Total</th>
                          <th className="px-4 py-3.5 text-right">Quoted Total</th>
                          <th className="px-4 py-3.5">Status</th>
                          <th className="px-5 py-3.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRfqs.map((rfq) => {
                          const flags = classifyRfqWorkflowFlags(rfq, transferredRfqLineIds);
                          const quotedTotal = getRfqQuotedTotalDisplay(rfq);
                          const linkedPos = getRfqLinkedPOs(rfq, visibleRecords);
                          const nextAction = getRfqRowNextAction(rfq, {
                            isStaff,
                            canQuote: has('quote'),
                            canApprove: has('approve'),
                            transferredLineIds: transferredRfqLineIds,
                            linkedPos,
                          });

                          return (
                            <tr
                              key={rfq.id}
                              onClick={() => {
                                setActivePOId(null);
                                setActiveRFQ(rfq);
                              }}
                              className="cursor-pointer hover:bg-[#F8FAFC] transition-colors"
                            >
                              <td className="px-5 py-3.5 font-mono-tabular font-semibold text-[#0F172A] whitespace-nowrap">
                                {rfq.reference}
                              </td>
                              <td className="px-4 py-3.5 font-medium text-[#0F172A]">{rfq.title}</td>
                              {isStaff && (
                                <td className="px-4 py-3.5 text-[#475569]">
                                  {supplierName(rfq.supplier_id)}
                                </td>
                              )}
                              <td className="px-4 py-3.5 font-mono-tabular text-[#475569] whitespace-nowrap">
                                {formatCalendarDate(rfq.due)}
                              </td>
                              <td className="px-4 py-3.5 text-right font-mono-tabular text-[#334155] whitespace-nowrap">
                                <span>
                                  {flags.approvedLines} / {flags.totalLines}
                                </span>
                                {flags.awaitingApprovalLines > 0 && (
                                  <span className="ml-2 text-[11px] font-semibold text-[#A16207]">
                                    {flags.awaitingApprovalLines} to review
                                  </span>
                                )}
                                {flags.heldLines > 0 && (
                                  <span className="ml-2 text-[11px] font-semibold text-[#1660F6]">
                                    {flags.heldLines} held
                                  </span>
                                )}
                              </td>
                              <td
                                className={`px-4 py-3.5 text-right font-mono-tabular whitespace-nowrap ${
                                  quotedTotal.hasQuote
                                    ? 'font-semibold text-[#0F172A]'
                                    : 'text-[#94A3B8]'
                                }`}
                              >
                                {quotedTotal.text}
                              </td>
                              <td className="px-4 py-3.5 whitespace-nowrap">
                                <StatusBadge status={flags.displayStatus} />
                              </td>
                              <td
                                className="px-5 py-3.5 text-right whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <SFButton
                                  size="sm"
                                  variant={nextAction.variant}
                                  onClick={() => {
                                    if (nextAction.kind === 'view_po' && nextAction.targetPoId) {
                                      setActiveRFQ(null);
                                      setActivePOId(nextAction.targetPoId);
                                    } else {
                                      setActivePOId(null);
                                      setActiveRFQ(rfq);
                                    }
                                  }}
                                >
                                  {nextAction.label}
                                </SFButton>
                              </td>
                            </tr>
                          );
                        })}
                        {filteredRfqs.length === 0 && (
                          <tr>
                            <td colSpan={isStaff ? 8 : 7}>
                              <EmptyState
                                icon={<ClipboardList className="h-5 w-5" />}
                                title="No RFQs match this filter"
                                description={
                                  hasActiveRfqFilters
                                    ? 'Try clearing your search or status filter to view all accessible RFQs.'
                                    : isStaff
                                    ? 'Create a new RFQ to request pricing and packaging specs from a supplier.'
                                    : 'No quote requests have been assigned to your company yet.'
                                }
                              />
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </SurfaceCard>
              </div>
            );
          })()}

          {page === 'Purchase Orders' && (() => {
            const allPos = visibleRecords.filter((r) => r.kind === 'PO');
            const confirmedPos = allPos.filter((p) => p.status === 'Confirmed').length;
            const inProdPos = allPos.filter((p) => p.status === 'In Production').length;
            const readyLinesTotal = getReadyToShipItems(allPos, allocations).length;
            const filteredPos = filteredTableRecords('PO');

            return (
              <div className="space-y-6">
                <PageHeader
                  title="Purchase Orders"
                  subtitle="Manage order lines, item confirmations, freight allocation, and PDF/CSV exports."
                  actions={
                    <>
                      {(isStaff ? has('shipping') || has('orders') : canSupplierShip) && (
                        <SFButton
                          variant="outlineBlue"
                          onClick={() =>
                            setFreightConsolidatorConfig({
                              initialPO: null,
                              initialLineIds: [],
                              initialTargetMode: 'existing',
                              lockMode: 'existing',
                            })
                          }
                        >
                          <Ship className="h-3.5 w-3.5" /> Add to Booked Shipment
                        </SFButton>
                      )}
                      {isStaff && has('approve') && (
                        <SFButton onClick={() => setShowConsolidator(true)}>
                          <Plus className="h-3.5 w-3.5" />
                          <span>Create PO from RFQs</span>
                          {heldConsolidationCount > 0 && (
                            <span className="rounded-md bg-white/20 px-1.5 py-0.5 text-[10px] font-bold font-mono-tabular text-white">
                              {heldConsolidationCount} held
                            </span>
                          )}
                        </SFButton>
                      )}
                    </>
                  }
                />

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <SummaryCard
                    label="Total Purchase Orders"
                    value={allPos.length}
                    sublabel={`${confirmedPos} confirmed · ${inProdPos} in production`}
                    icon={<ShoppingCart className="h-5 w-5" />}
                    tone="blue"
                  />
                  <SummaryCard
                    label="Ready to Ship Lines"
                    value={readyLinesTotal}
                    sublabel={readyLinesTotal > 0 ? 'Available for container/air booking' : 'No unallocated ready lines'}
                    icon={<Package className="h-5 w-5" />}
                    tone={readyLinesTotal > 0 ? 'emerald' : 'slate'}
                    onClick={() => {
                      setShipmentsTab('ready');
                      setPage('Shipments');
                    }}
                  />
                  <SummaryCard
                    label="Completed Orders"
                    value={allPos.filter((p) => p.status === 'Completed').length}
                    sublabel="Fully received or resolved"
                    icon={<CheckCircle2 className="h-5 w-5" />}
                    tone="slate"
                    onClick={() => setPoStatusFilter('Completed')}
                  />
                </div>

                <SurfaceCard>
                  <TableToolbar
                    searchValue={searchQuery}
                    onSearchChange={setSearchQuery}
                    searchPlaceholder="Search PO ref, SKU, product, or supplier..."
                  >
                    <select
                      value={poStatusFilter}
                      onChange={(e) =>
                        setPoStatusFilter(e.target.value as 'All' | 'In Production' | 'Confirmed' | 'Completed')
                      }
                      aria-label="Filter Purchase Orders by status"
                      className="rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-xs font-medium text-[#334155]"
                    >
                      <option value="All">All Statuses</option>
                      <option value="In Production">In Production</option>
                      <option value="Confirmed">Confirmed</option>
                      <option value="Completed">Completed</option>
                    </select>
                  </TableToolbar>

                  <div className="sf-table-scroll">
                    <table className="w-full text-left border-collapse text-[13px]">
                      <thead>
                        <tr>
                          <th className="px-5 py-3.5">Reference</th>
                          <th className="px-4 py-3.5">Title</th>
                          <th className="px-4 py-3.5">Supplier</th>
                          <th className="px-4 py-3.5 text-right">Lines</th>
                          <th className="px-4 py-3.5 text-right">Order Total</th>
                          <th className="px-4 py-3.5">ETA</th>
                          <th className="px-4 py-3.5">Customs Docs</th>
                          <th className="px-4 py-3.5">Status</th>
                          <th className="px-5 py-3.5 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredPos.map((po) => {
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
                            allocQtyByLine.set(
                              a.po_line_id,
                              (allocQtyByLine.get(a.po_line_id) || 0) + (Number.isFinite(q) && q > 0 ? q : 0),
                            );
                          }
                          const poLines = po.po_lines || [];
                          const unallocatedLineCount = poLines.filter((l) => {
                            const ord = Number.parseFloat(String(l.quantity || '0').replace(/,/g, '').trim());
                            const safeOrd = Number.isFinite(ord) && ord > 0 ? ord : 0;
                            return safeOrd - (allocQtyByLine.get(l.id) || 0) > 0;
                          }).length;
                          const fullyAllocated = poLines.length > 0 && unallocatedLineCount === 0;
                          return (
                            <tr key={po.id}>
                              <td className="px-5 py-3.5 font-mono-tabular font-semibold text-[#0F172A] whitespace-nowrap">
                                {po.reference}
                              </td>
                              <td className="px-4 py-3.5 font-medium text-[#0F172A]">{po.title}</td>
                              <td className="px-4 py-3.5 text-[#475569]">{supplierName(po.supplier_id)}</td>
                              <td className="px-4 py-3.5 text-right font-mono-tabular text-[#475569]">
                                {poLines.length}
                              </td>
                              <td className="px-4 py-3.5 text-right font-mono-tabular font-semibold text-[#0F172A] whitespace-nowrap">
                                {po.currency} {Number(po.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                              </td>
                              <td className="px-4 py-3.5 font-mono-tabular text-[#64748B] whitespace-nowrap">
                                {po.eta || po.due || '—'}
                              </td>
                              <td className="px-4 py-3.5 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => openCustomDocsForRecord(po.id)}
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                                    poFixCount > 0
                                      ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:bg-[#FEE2E2]'
                                      : poDocs.length > 0
                                      ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1660F6] hover:bg-[#DBEAFE]'
                                      : 'border-[#E2E8F0] bg-white text-[#64748B] hover:bg-[#F8FAFC]'
                                  }`}
                                >
                                  <FolderOpen className="h-3 w-3" />
                                  <span>
                                    {poDocs.length} {poDocs.length === 1 ? 'Doc' : 'Docs'}
                                  </span>
                                  {poFixCount > 0 && <span>· {poFixCount} Fix</span>}
                                </button>
                              </td>
                              <td className="px-4 py-3.5 whitespace-nowrap">
                                <StatusBadge status={po.status} />
                              </td>
                              <td className="px-5 py-3.5 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-2">
                                  {(isStaff ? has('shipping') || has('orders') : canSupplierShip) && poLines.length > 0 && (() => {
                                    const readyLineIds = poLines
                                      .filter((l) => getPOLineQuantityBreakdown(l, poAllocs).remainingReadyQty > 0)
                                      .map((l) => l.id);
                                    if (readyLineIds.length === 0 && !fullyAllocated) return null;
                                    return (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setFreightConsolidatorConfig({
                                            initialPO: po,
                                            initialLineIds: readyLineIds,
                                            initialTargetMode: 'existing',
                                            lockMode: 'existing',
                                          })
                                        }
                                        title={
                                          fullyAllocated
                                            ? 'All items on this PO are already allocated to a shipment'
                                            : `${readyLineIds.length} Ready to Ship line(s) available to add to a booked shipment`
                                        }
                                        className={
                                          fullyAllocated
                                            ? 'rounded-lg border border-[#BBF7D0] bg-[#ECFDF5] px-2.5 py-1.5 text-xs font-semibold text-[#15803D] hover:bg-[#DCFCE7] whitespace-nowrap cursor-pointer'
                                            : 'rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1.5 text-xs font-semibold text-[#1660F6] hover:bg-[#DBEAFE] whitespace-nowrap cursor-pointer'
                                        }
                                      >
                                        {fullyAllocated ? 'Allocated' : 'Allocate Shipment'}
                                      </button>
                                    );
                                  })()}
                                  <SFButton size="sm" variant="outlineBlue" onClick={() => setActivePOId(po.id)}>
                                    Open
                                  </SFButton>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {filteredPos.length === 0 && (
                          <tr>
                            <td colSpan={9}>
                              <EmptyState
                                icon={<ShoppingCart className="h-5 w-5" />}
                                title="No Purchase Orders match this filter"
                                description="Adjust your search query or status filter to view orders."
                              />
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </SurfaceCard>
              </div>
            );
          })()}

          {page === 'Shipments' && (() => {
            const allShipmentsList = visibleRecords.filter((r) => r.kind === 'Shipment');
            const readyCount = getReadyToShipItems(
              visibleRecords.filter((r) => r.kind === 'PO'),
              allocations,
            ).length;
            const inTransitCount = allShipmentsList.filter((s) => getShipmentWorkflowTab(s) === 'in_transit').length;
            const customsCount = allShipmentsList.filter((s) => getShipmentWorkflowTab(s) === 'customs').length;
            const deliveredCount = allShipmentsList.filter((s) => getShipmentWorkflowTab(s) === 'delivered').length;

            const tabDefs: Array<{ key: ShipmentsWorkflowTab; label: string; count: number }> = [
              { key: 'ready', label: 'Ready to Ship', count: readyCount },
              {
                key: 'planning',
                label: 'Container Planning',
                count: allShipmentsList.filter((s) => getShipmentWorkflowTab(s) === 'planning').length,
              },
              {
                key: 'confirmed',
                label: 'Confirmed / Dispatch',
                count: allShipmentsList.filter((s) => getShipmentWorkflowTab(s) === 'confirmed').length,
              },
              { key: 'in_transit', label: 'In Transit', count: inTransitCount },
              { key: 'customs', label: 'Customs Clearance', count: customsCount },
              { key: 'delivered', label: 'Delivered', count: deliveredCount },
              {
                key: 'history',
                label: 'History',
                count: allShipmentsList.filter((s) => getShipmentWorkflowTab(s) === 'history').length,
              },
              {
                key: 'quotes',
                label: isStaff ? 'Freight Quotes' : 'Container Quotes',
                count: visibleFreightQuotes.length,
              },
            ];

            return (
              <div className="space-y-6">
                <PageHeader
                  title="Shipments & Freight"
                  subtitle={
                    isStaff
                      ? 'Consolidate ready PO items into containers or air freight, track ETAs, and verify customs documents.'
                      : 'Submit Sea Container & Air Freight booking quotes, allocate ready items, and track shipments.'
                  }
                  actions={
                    canSupplierShip ? (
                      <SFButton
                        onClick={() =>
                          setFreightConsolidatorConfig({
                            initialPO: null,
                            initialLineIds: [],
                            initialTargetMode: 'new',
                            lockMode: 'new',
                            prefillFromQuote: null,
                          })
                        }
                      >
                        <Plus className="h-3.5 w-3.5" /> Create Booking
                      </SFButton>
                    ) : undefined
                  }
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <SummaryCard
                    label="Ready to Ship"
                    value={`${readyCount} ${readyCount === 1 ? 'line' : 'lines'}`}
                    icon={<Package className="h-5 w-5" />}
                    tone={readyCount > 0 ? 'emerald' : 'slate'}
                    onClick={() => setShipmentsTab('ready')}
                  />
                  <SummaryCard
                    label="In Transit"
                    value={inTransitCount}
                    icon={<Ship className="h-5 w-5" />}
                    tone="blue"
                    onClick={() => setShipmentsTab('in_transit')}
                  />
                  <SummaryCard
                    label="Customs Clearance"
                    value={customsCount}
                    icon={<FileCheck2 className="h-5 w-5" />}
                    tone={customsCount > 0 ? 'amber' : 'slate'}
                    onClick={() => setShipmentsTab('customs')}
                  />
                  <SummaryCard
                    label="Delivered"
                    value={deliveredCount}
                    icon={<CheckCircle2 className="h-5 w-5" />}
                    tone="emerald"
                    onClick={() => setShipmentsTab('delivered')}
                  />
                </div>

                <UnderlineTabs tabs={tabDefs} activeKey={shipmentsTab} onChange={setShipmentsTab} />

                {shipmentsTab === 'ready' ? (
                  <ReadyToShipPanel
                    purchaseOrders={visibleRecords.filter((r) => r.kind === 'PO')}
                    shipments={allShipmentsList}
                    allocations={allocations}
                    suppliers={visibleSuppliers}
                    isStaff={isStaff}
                    canManageShipments={isStaff ? has('shipping') || has('orders') : canSupplierShip}
                    onCreateBooking={
                      canSupplierShip
                        ? () => {
                            setFreightConsolidatorConfig({
                              initialPO: null,
                              initialLineIds: [],
                              initialShipment: null,
                              initialTargetMode: 'new',
                              lockMode: 'new',
                              prefillFromQuote: null,
                            });
                          }
                        : undefined
                    }
                    onAddItemsToBookedShipment={(shipment, items) => {
                      const qtyMap: Record<string, string> = {};
                      items.forEach((it) => {
                        qtyMap[it.lineId] = it.qty;
                      });
                      setFreightConsolidatorConfig({
                        initialPO: items[0]?.po || null,
                        initialLineIds: items.map((i) => i.lineId),
                        initialQtyByLineId: qtyMap,
                        initialShipment: shipment,
                        initialTargetMode: 'existing',
                        lockMode: 'existing',
                        prefillFromQuote: null,
                      });
                    }}
                    onOpenPO={(po) => setActivePOId(po.id)}
                  />
                ) : shipmentsTab === 'quotes' ? (
                  <FreightQuotesView
                    quotes={visibleFreightQuotes}
                    purchaseOrders={visibleRecords.filter((r) => r.kind === 'PO')}
                    shipments={allShipmentsList}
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
                              initialTargetMode: 'new',
                              lockMode: 'new',
                              prefillFromQuote: q,
                            })
                        : undefined
                    }
                    onOpenShipment={(shpId) => {
                      const target = visibleRecords.find((r) => r.id === shpId);
                      setShipmentsTab(target ? getShipmentWorkflowTab(target) : 'planning');
                      setActiveShipmentId(shpId);
                    }}
                  />
                ) : (
                  <SurfaceCard>
                    <TableToolbar
                      searchValue={searchQuery}
                      onSearchChange={setSearchQuery}
                      searchPlaceholder="Search shipment ref, container, vessel, or AWB..."
                    >
                      <select
                        value={shipmentModeFilter}
                        onChange={(e) => setShipmentModeFilter(e.target.value as 'All' | FreightMode)}
                        aria-label="Filter by freight mode"
                        className="rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-xs font-medium text-[#334155]"
                      >
                        <option value="All">All Freight Modes</option>
                        <option value="Container">Sea Containers</option>
                        <option value="Air Freight">Air Freight</option>
                      </select>
                    </TableToolbar>

                    <div className="sf-table-scroll">
                      <table className="w-full text-left border-collapse text-[13px]">
                        <thead>
                          <tr>
                            <th className="px-5 py-3.5">Reference</th>
                            <th className="px-4 py-3.5">Shipment &amp; Supplier</th>
                            <th className="px-4 py-3.5">Container / AWB</th>
                            <th className="px-4 py-3.5">Route</th>
                            <th className="px-4 py-3.5 text-right">Cargo Totals</th>
                            <th className="px-4 py-3.5">ETA</th>
                            <th className="px-4 py-3.5">Customs Docs</th>
                            <th className="px-4 py-3.5">Status</th>
                            <th className="px-5 py-3.5 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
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
                              <tr key={shp.id}>
                                <td className="px-5 py-3.5 whitespace-nowrap">
                                  <div className="font-mono-tabular font-semibold text-[#0F172A]">{shp.reference}</div>
                                  <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-[#64748B]">
                                    {isAir ? (
                                      <Plane className="h-3 w-3 text-[#1660F6]" />
                                    ) : (
                                      <Ship className="h-3 w-3 text-[#1660F6]" />
                                    )}
                                    <span>{isAir ? 'Air Freight' : 'Sea Container'}</span>
                                  </div>
                                </td>
                                <td className="px-4 py-3.5">
                                  <div className="font-medium text-[#0F172A]">{shp.title}</div>
                                  <div className="text-xs text-[#64748B]">{supplierName(shp.supplier_id)}</div>
                                </td>
                                <td className="px-4 py-3.5 font-mono-tabular text-xs">
                                  {isAir ? (
                                    <div className="space-y-0.5">
                                      <div className="font-semibold text-[#0F172A]">{shp.carrier_name || 'Carrier TBD'}</div>
                                      <div className="text-[#475569]">AWB: {shp.tracking_number || 'Pending'}</div>
                                      {shp.flight_number && <div className="text-[#94A3B8]">Flight: {shp.flight_number}</div>}
                                    </div>
                                  ) : cnts.length > 0 ? (
                                    <div className="space-y-1">
                                      {cnts.map((c) => {
                                        const cntTrack = getMarineTrafficContainerUrl(c.container_no);
                                        return (
                                          <div key={c.id} className="flex items-center gap-1.5 whitespace-nowrap">
                                            <span className="font-semibold text-[#0F172A]">{c.container_no}</span>
                                            <span className="text-[#94A3B8]">· {c.size}</span>
                                            {cntTrack && (
                                              <a
                                                href={cntTrack}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-0.5 text-[11px] font-sans font-semibold text-[#1660F6] hover:underline"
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
                                    <span className="text-[#94A3B8]">No containers</span>
                                  )}
                                </td>
                                <td className="px-4 py-3.5 text-[#0F172A] whitespace-nowrap">
                                  <div>{isAir ? shp.carrier_name || 'Air Cargo' : shp.vessel || 'Vessel TBD'}</div>
                                  {(shp.pol || shp.pod) && (
                                    <div className="text-xs text-[#64748B]">
                                      {shp.pol || 'Origin'} → {shp.pod || 'Destination'}
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-3.5 text-right font-mono-tabular text-xs whitespace-nowrap">
                                  {shpAllocs.length > 0 ? (
                                    <div>
                                      <div className="font-semibold text-[#0F172A]">
                                        {unitsSum.toLocaleString()} units · {cartonsSum} ctns
                                      </div>
                                      <div className="text-[#64748B]">
                                        {gwSum.toFixed(2)} kg · {cbmSum.toFixed(4)} CBM
                                      </div>
                                    </div>
                                  ) : (
                                    <span className="font-sans text-xs font-medium text-[#1660F6]">
                                      Booked · Ready to allocate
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
                                        ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:bg-[#FEE2E2]'
                                        : shpDocs.length > 0
                                        ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1660F6] hover:bg-[#DBEAFE]'
                                        : 'border-[#E2E8F0] bg-white text-[#64748B] hover:bg-[#F8FAFC]'
                                    }`}
                                  >
                                    <FolderOpen className="h-3 w-3" />
                                    <span>
                                      {shpDocs.length} {shpDocs.length === 1 ? 'Doc' : 'Docs'}
                                    </span>
                                    {shpFixCount > 0 && <span>· {shpFixCount} Fix</span>}
                                  </button>
                                </td>
                                <td className="px-4 py-3.5 whitespace-nowrap">
                                  <StatusBadge status={shp.status} />
                                </td>
                                <td className="px-5 py-3.5 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-2">
                                    {!isAir && vesselTrackUrl && (
                                      <a
                                        href={vesselTrackUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1.5 text-xs font-semibold text-[#1660F6] hover:bg-[#DBEAFE]"
                                      >
                                        Track Vessel <ExternalLink className="h-3 w-3" />
                                      </a>
                                    )}
                                    {isAir && airTrackUrl && (
                                      <a
                                        href={airTrackUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1.5 text-xs font-semibold text-[#1660F6] hover:bg-[#DBEAFE]"
                                      >
                                        Track AWB <ExternalLink className="h-3 w-3" />
                                      </a>
                                    )}
                                    {(isStaff ? has('shipping') || has('orders') : canSupplierShip) &&
                                      isShipmentEligibleForAllocation(shp) && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setFreightConsolidatorConfig({
                                              initialPO: null,
                                              initialLineIds: [],
                                              initialShipment: shp,
                                              initialTargetMode: 'existing',
                                              lockMode: 'existing',
                                              prefillFromQuote: null,
                                            })
                                          }
                                          className="inline-flex items-center gap-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1.5 text-xs font-semibold text-[#1660F6] hover:bg-[#DBEAFE] cursor-pointer"
                                        >
                                          <Package className="h-3 w-3" /> Add Ready Items
                                        </button>
                                      )}
                                    <SFButton size="sm" variant="outlineBlue" onClick={() => setActiveShipmentId(shp.id)}>
                                      Open
                                    </SFButton>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                          {filteredTableRecords('Shipment').length === 0 && (
                            <tr>
                              <td colSpan={9}>
                                <EmptyState
                                  icon={<Ship className="h-5 w-5" />}
                                  title="No shipments in this stage"
                                  description="Switch tabs or adjust your freight mode filter to inspect other shipments."
                                />
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </SurfaceCard>
                )}
              </div>
            );
          })()}

          {page === 'Suppliers' && isStaff && (() => {
            const q = supplierSearch.trim().toLowerCase();
            const filteredSups = visibleSuppliers.filter(
              (s) =>
                !q ||
                s.name.toLowerCase().includes(q) ||
                (s.country || '').toLowerCase().includes(q) ||
                (s.email || '').toLowerCase().includes(q),
            );
            return (
              <div className="space-y-6">
                <PageHeader
                  title="Suppliers"
                  subtitle="Manage approved factories, supplier contact emails, and linked portal companies."
                  actions={
                    has('suppliers') ? (
                      <SFButton
                        onClick={() => {
                          setSupForm({ name: '', country: '', email: '' });
                          setShowSupplierForm('new');
                        }}
                      >
                        <Plus className="h-3.5 w-3.5" /> Add Supplier
                      </SFButton>
                    ) : undefined
                  }
                />

                <SurfaceCard>
                  <TableToolbar
                    searchValue={supplierSearch}
                    onSearchChange={setSupplierSearch}
                    searchPlaceholder="Search supplier name, location, or email..."
                  >
                    <span className="text-xs font-medium text-[#64748B] font-mono-tabular">
                      {filteredSups.length} of {visibleSuppliers.length} suppliers
                    </span>
                  </TableToolbar>
                  <div className="sf-table-scroll">
                    <table className="w-full text-left border-collapse text-[13px]">
                      <thead>
                        <tr>
                          <th className="px-5 py-3.5">Supplier Name</th>
                          <th className="px-4 py-3.5">Location</th>
                          <th className="px-4 py-3.5">Contact Email</th>
                          <th className="px-5 py-3.5 text-right">Last Updated</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredSups.map((s) => (
                          <tr key={s.id}>
                            <td className="px-5 py-3.5 font-semibold text-[#0F172A]">{s.name}</td>
                            <td className="px-4 py-3.5 text-[#475569]">{s.country || '—'}</td>
                            <td className="px-4 py-3.5 font-mono-tabular text-[#475569]">{s.email || '—'}</td>
                            <td className="px-5 py-3.5 text-right font-mono-tabular text-xs text-[#64748B] whitespace-nowrap">
                              {s.updated_at ? formatViewerTime(s.updated_at) : '—'}
                            </td>
                          </tr>
                        ))}
                        {filteredSups.length === 0 && (
                          <tr>
                            <td colSpan={4}>
                              <EmptyState
                                icon={<Truck className="h-5 w-5" />}
                                title="No suppliers match your search"
                              />
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </SurfaceCard>
              </div>
            );
          })()}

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
              supplierCredits={visibleSupplierCredits}
              suppliers={visibleSuppliers}
              installments={visiblePaymentInstallments}
              submissions={visiblePaymentSubmissions}
              paymentActivities={visibleActivity.filter((a) => a.entity_type === 'Payment')}
              isStaff={isStaff}
              canWritePayment={has('payment_write')}
              canConfirmPayment={has('payment_confirm')}
              canUploadSupplierDocs={
                !isStaff && (has('payment_confirm') || has('files') || has('customs'))
              }
              lockedSupplierId={isStaff ? null : activeProfile.supplier_id}
              viewerTimezone={viewerLocation.timezone}
              onRecordPayment={handleRecordPayment}
              onConfirmPaymentReceipt={handleConfirmPaymentReceipt}
              onSubmitSupplierUpload={handleSubmitSupplierPaymentUpload}
              onApproveInvoiceSubmission={handleApproveInvoiceSubmission}
              onAttachReceiptSubmission={handleAttachReceiptSubmission}
              onRejectSubmission={handleRejectPaymentSubmission}
              onReversePayment={handleReversePayment}
              onReconcileOverpayment={handleReconcileOverpayment}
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
              supplierCredits={visibleSupplierCredits}
              claimReplacements={visibleClaimReplacements}
              claimActivities={visibleActivity.filter((a) => a.entity_type === 'Claim')}
              isStaff={isStaff}
              canRaiseClaim={isStaff && (isImporterAdmin || has('claims'))}
              canRecordOutcome={!isStaff && has('claims')}
              canAllocateReplacement={isStaff ? isImporterAdmin || has('claims') : has('claims')}
              canChat={has('chat')}
              viewerTimezone={viewerLocation.timezone}
              initialClaimId={activeClaimIdToOpen}
              onClearInitialClaim={() => setActiveClaimIdToOpen(null)}
              lockedSupplierId={isStaff ? null : activeProfile.supplier_id}
              onRaiseClaimTicket={handleRaiseClaimTicket}
              onSendClaimMessage={handleSendClaimMessage}
              onUpdateClaimStatus={handleUpdateClaimStatus}
              onRecordClaimOutcome={handleRecordClaimOutcome}
              onConfirmClaimOutcome={handleConfirmClaimOutcome}
              onDisputeOrReopenClaim={handleDisputeOrReopenClaim}
              onAllocateReplacementShipment={handleAllocateReplacementShipment}
              onOpenSupplierCredits={canAccessSupplierCredits ? () => setPage('Supplier Credits') : undefined}
            />
          )}

          {page === 'Supplier Credits' && canAccessSupplierCredits && (
            <SupplierCreditsView
              claims={visibleRecords.filter((r) => r.kind === 'Claim')}
              supplierCredits={visibleSupplierCredits}
              payments={visibleRecords.filter((r) => r.kind === 'Payment')}
              purchaseOrders={visibleRecords.filter((r) => r.kind === 'PO')}
              suppliers={visibleSuppliers}
              installments={visiblePaymentInstallments}
              isStaff={isStaff}
              canWritePayment={has('payment_write')}
              viewerTimezone={viewerLocation.timezone}
              onApplyCreditPayment={handleApplyCreditPayment}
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

          {page === 'Activity History' && (() => {
            const entityTypes = Array.from(new Set(visibleActivity.map((a) => a.entity_type).filter(Boolean))).sort();
            const q = activitySearch.trim().toLowerCase();
            const filteredActivity = visibleActivity.filter((a) => {
              if (activityEntityFilter !== 'All' && a.entity_type !== activityEntityFilter) return false;
              if (!q) return true;
              return (
                (a.actor_name || '').toLowerCase().includes(q) ||
                (a.entity_ref || '').toLowerCase().includes(q) ||
                (a.action || '').toLowerCase().includes(q) ||
                (a.summary || '').toLowerCase().includes(q)
              );
            });

            return (
              <div className="space-y-6">
                <PageHeader
                  title="Activity Log"
                  subtitle={
                    <>
                      Every update records the user, timestamp, and local country time. Showing times in{' '}
                      <strong className="text-[#0F172A]">{viewerLocation.timingName}</strong>.
                    </>
                  }
                />

                <SurfaceCard>
                  <TableToolbar
                    searchValue={activitySearch}
                    onSearchChange={setActivitySearch}
                    searchPlaceholder="Search by user, record ref, action, or summary..."
                  >
                    <select
                      value={activityEntityFilter}
                      onChange={(e) => setActivityEntityFilter(e.target.value)}
                      aria-label="Filter activity by module"
                      className="rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-xs font-medium text-[#334155]"
                    >
                      <option value="All">All Modules</option>
                      {entityTypes.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </TableToolbar>

                  <div className="sf-table-scroll">
                    <table className="w-full text-left border-collapse text-[13px]">
                      <thead>
                        <tr>
                          <th className="px-5 py-3.5">Local Time ({liveTiming.shortLabel})</th>
                          <th className="px-4 py-3.5">User</th>
                          <th className="px-4 py-3.5">Country &amp; Local Time</th>
                          <th className="px-4 py-3.5">Record</th>
                          <th className="px-4 py-3.5">Action</th>
                          <th className="px-5 py-3.5">Details</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredActivity.map((a) => (
                          <tr key={a.id}>
                            <td className="px-5 py-3.5 font-mono-tabular text-xs text-[#64748B] whitespace-nowrap">
                              {formatViewerTime(a.happened_at)}
                            </td>
                            <td className="px-4 py-3.5 whitespace-nowrap">
                              <div className="font-semibold text-[#0F172A]">{a.actor_name}</div>
                              <div className="text-[11px] text-[#94A3B8]">{a.actor_role}</div>
                            </td>
                            <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                              <div className="font-medium text-[#0F172A]">{a.actor_country || '—'}</div>
                              <div className="font-mono-tabular text-[11px] text-[#64748B]">
                                {a.actor_local_datetime ||
                                  (a.actor_timezone
                                    ? formatDateTimeInTimezone(a.happened_at, a.actor_timezone)
                                    : formatViewerTime(a.happened_at))}
                              </div>
                            </td>
                            <td className="px-4 py-3.5 font-mono-tabular text-xs font-semibold text-[#334155] whitespace-nowrap">
                              {a.entity_ref || a.entity_type}
                            </td>
                            <td className="px-4 py-3.5 whitespace-nowrap">
                              <span className="inline-flex items-center rounded-md bg-[#EFF6FF] px-2 py-1 font-mono-tabular text-[11px] font-semibold text-[#1660F6]">
                                {a.action}
                              </span>
                            </td>
                            <td className="px-5 py-3.5 text-[#475569]">{a.summary}</td>
                          </tr>
                        ))}
                        {filteredActivity.length === 0 && (
                          <tr>
                            <td colSpan={6}>
                              <EmptyState
                                icon={<Activity className="h-5 w-5" />}
                                title="No activity entries match your filter"
                              />
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </SurfaceCard>
              </div>
            );
          })()}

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

          {page === 'Alerts' && (() => {
            const displayedAlerts =
              alertViewFilter === 'unread' ? visibleAlerts.filter((a) => !a.seen) : visibleAlerts;
            return (
              <div className="space-y-6">
                <PageHeader
                  title="Messages & Alerts"
                  subtitle="Review workflow notifications and post direct record messages to suppliers or staff."
                  actions={
                    <SFButton
                      variant="outlineBlue"
                      disabled={unreadAlerts.length === 0}
                      onClick={() => runAsync(() => markAlertsSeenInFirestore(unreadAlerts.map((a) => a.id)))}
                    >
                      Mark all read
                    </SFButton>
                  }
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <SummaryCard
                    label="Unread Notifications"
                    value={unreadAlerts.length}
                    sublabel={`${visibleAlerts.length} total notifications`}
                    icon={<Bell className="h-5 w-5" />}
                    tone={unreadAlerts.length > 0 ? 'amber' : 'slate'}
                    onClick={() => setAlertViewFilter(alertViewFilter === 'unread' ? 'all' : 'unread')}
                  />
                  <SummaryCard
                    label="Record Messages"
                    value={visibleMessages.length}
                    sublabel="Linked to RFQs, POs, Shipments, and Claims"
                    icon={<MessageSquare className="h-5 w-5" />}
                    tone="blue"
                  />
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  <SurfaceCard className="overflow-hidden">
                    <div className="flex items-center justify-between gap-3 border-b border-[#EEF2F6] px-5 py-4">
                      <h2 className="text-sm font-bold text-[#0F172A]">
                        Notifications{' '}
                        <span className="font-mono-tabular text-[#64748B]">({displayedAlerts.length})</span>
                      </h2>
                      <select
                        value={alertViewFilter}
                        onChange={(e) => setAlertViewFilter(e.target.value as 'all' | 'unread')}
                        aria-label="Filter notifications"
                        className="rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1 text-xs font-medium text-[#334155]"
                      >
                        <option value="all">All Notifications</option>
                        <option value="unread">Unread Only</option>
                      </select>
                    </div>
                    <div className="divide-y divide-[#EEF2F6] max-h-[440px] overflow-y-auto">
                      {displayedAlerts.map((a) => (
                        <div key={a.id} className="flex items-center justify-between gap-4 px-5 py-3.5 text-xs hover:bg-[#F8FAFC]">
                          <div className="min-w-0">
                            {!a.seen && (
                              <span className="inline-flex items-center rounded-md bg-[#DBEAFE] px-1.5 py-0.5 text-[10px] font-semibold text-[#1D4ED8] mr-2">
                                Unread
                              </span>
                            )}
                            <span className="text-[#0F172A]">{a.body}</span>
                            <div className="mt-1 text-[11px] text-[#94A3B8] font-mono-tabular">
                              {formatViewerTime(a.created_at)}
                            </div>
                          </div>
                          <SFButton
                            size="sm"
                            variant="outlineBlue"
                            onClick={() => openRecordFromNotification(a.record_id, a)}
                          >
                            Open
                          </SFButton>
                        </div>
                      ))}
                      {displayedAlerts.length === 0 && (
                        <EmptyState
                          icon={<Bell className="h-5 w-5" />}
                          title={alertViewFilter === 'unread' ? 'All caught up' : 'No notifications yet'}
                        />
                      )}
                    </div>
                  </SurfaceCard>

                  <SurfaceCard className="p-5 flex flex-col">
                    <h2 className="text-sm font-bold text-[#0F172A] pb-3.5 border-b border-[#EEF2F6]">
                      Record Messages{' '}
                      <span className="font-mono-tabular text-[#64748B]">({visibleMessages.length})</span>
                    </h2>
                    <div className="divide-y divide-[#EEF2F6] max-h-[340px] overflow-y-auto flex-1">
                      {visibleMessages
                        .slice()
                        .reverse()
                        .map((m) => {
                          const rec = recordById(m.record_id);
                          return (
                            <div key={m.id} className="flex items-start justify-between gap-3 py-3.5 text-xs">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 text-[#0F172A]">
                                  <span className="font-semibold">{m.author_name}</span>
                                  <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                                  <span className="font-mono-tabular font-semibold text-[#1660F6]">
                                    {rec?.reference || m.record_id}
                                  </span>
                                </div>
                                <p className="mt-1 text-[#475569]">{m.body}</p>
                                <div className="mt-1 font-mono-tabular text-[11px] text-[#94A3B8]">
                                  {formatViewerTime(m.created_at)}
                                </div>
                              </div>
                              {rec && (
                                <SFButton
                                  size="sm"
                                  variant="outlineBlue"
                                  onClick={() => openRecordFromNotification(rec.id)}
                                >
                                  Open
                                </SFButton>
                              )}
                            </div>
                          );
                        })}
                      {visibleMessages.length === 0 && (
                        <EmptyState icon={<MessageSquare className="h-5 w-5" />} title="No messages yet" />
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
                        className="flex flex-wrap gap-2 pt-3.5 mt-2 border-t border-[#EEF2F6]"
                      >
                        <select
                          value={visibleRecordIds.has(dashMsgRecordId) ? dashMsgRecordId : visibleRecords[0]?.id || ''}
                          onChange={(e) => setDashMsgRecordId(e.target.value)}
                          className="rounded-xl border border-[#D5DFEC] bg-[#F8FAFC] px-3 py-2 text-xs font-mono-tabular text-[#334155]"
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
                          className="flex-1 min-w-[160px] rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-xs text-[#0F172A]"
                        />
                        <SFButton type="submit" size="sm">
                          <Send className="h-3 w-3" /> Send
                        </SFButton>
                      </form>
                    )}
                  </SurfaceCard>
                </div>
              </div>
            );
          })()}

          {page === 'Landed Cost' && isStaff && (
            <LandedCostView
              currentUser={activeProfile}
              isStaff={isStaff}
              isAdmin={isImporterAdmin}
              shipments={visibleRecords.filter((r) => r.kind === 'Shipment')}
              purchaseOrders={visibleRecords.filter((r) => r.kind === 'PO')}
              products={visibleProducts}
              allocations={allocations}
              suppliers={visibleSuppliers}
              supplierCredits={visibleSupplierCredits}
              landedCostSheets={landedCostSheets}
              shipmentExpenses={shipmentExpenses}
              skuCostHistory={skuCostHistory}
              onSaveSheet={handleSaveLandedCostSheet}
              onSaveExpense={handleSaveShipmentExpense}
              onDeleteExpense={handleDeleteShipmentExpense}
              onFinaliseSheet={handleFinaliseLandedCostSheet}
              onNotify={notify}
            />
          )}

          {page === 'Settings' && isImporterAdmin && (
            <SettingsTestDataView
              currentUserName={activeProfile.name}
              isAdmin={isImporterAdmin}
              records={records}
              allocations={allocations}
              customDocs={customDocs}
              paymentInstallments={paymentInstallments}
              alerts={alerts}
              messages={messages}
              activity={activity}
              freightQuotes={freightQuotes}
              supplierCredits={supplierCredits}
              claimReplacements={claimReplacements}
              landedCostSheets={landedCostSheets}
              shipmentExpenses={shipmentExpenses}
              skuLandedCostHistory={skuCostHistory}
              priceHistory={priceHistory}
              catalogue={products}
              users={profiles}
              suppliers={suppliers}
              onExecuteCleanup={handleExecuteAdminCleanup}
              onArchiveProductsBatch={handleArchiveProductsBatch}
            />
          )}

          {page === 'Deliverables & Zip' && activeProfile.role === 'importer' && <DeliverablesView />}
              </>
            )}
          </div>
        </main>
      </div>

      {/* Modals */}
      {showConsolidator && (
        <ConsolidatePOModal
          rfqs={visibleRecords.filter((r) => r.kind === 'RFQ')}
          purchaseOrders={visibleRecords.filter((r) => r.kind === 'PO')}
          catalogue={visibleProducts}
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
          initialQtyByLineId={freightConsolidatorConfig.initialQtyByLineId}
          initialShipment={freightConsolidatorConfig.initialShipment || null}
          initialTargetMode={freightConsolidatorConfig.initialTargetMode}
          lockMode={freightConsolidatorConfig.lockMode}
          prefillFromQuote={freightConsolidatorConfig.prefillFromQuote || null}
          onClose={() => setFreightConsolidatorConfig(null)}
          onSwitchToCreateBooking={
            canSupplierShip
              ? () => {
                  setFreightConsolidatorConfig({
                    initialPO: null,
                    initialLineIds: [],
                    initialTargetMode: 'new',
                    lockMode: 'new',
                    prefillFromQuote: null,
                  });
                  setPage('Shipments');
                }
              : undefined
          }
          onSubmitConsolidation={handleConsolidatePOItemsToFreight}
          onRemoveAllocation={
            isImporterAdmin || (isStaff && has('shipping')) || canSupplierShip
              ? handleDeleteAllocation
              : undefined
          }
        />
      )}

      {activeShipment && (
        <ShipmentModal
          shipment={activeShipment}
          supplier={suppliers.find((s) => s.id === activeShipment.supplier_id)}
          suppliers={visibleSuppliers}
          supplierPOs={
            isStaff
              ? visibleRecords.filter((r) => r.kind === 'PO')
              : visibleRecords.filter((r) => r.kind === 'PO' && r.supplier_id === activeShipment.supplier_id)
          }
          allDraftShipments={visibleRecords.filter(
            (r) => r.kind === 'Shipment' && r.id !== activeShipment.id && isShipmentEligibleForAllocation(r),
          )}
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
          onDeleteAllocation={
            isImporterAdmin ||
            (!isShipmentLockedForEdits(activeShipment) &&
              (isStaff ? has('shipping') || has('orders') : canSupplierShip))
              ? handleDeleteAllocation
              : undefined
          }
          onTransferAllocation={
            !isShipmentLockedForEdits(activeShipment) &&
            (isStaff ? has('shipping') || has('orders') : canSupplierShip)
              ? handleTransferAllocation
              : undefined
          }
          onAddContainer={handleAddContainer}
          onUpdateShipmentMeta={handleUpdateShipmentMeta}
          onConfirmContainerDetails={handleConfirmContainerDetails}
          onTogglePackingVerified={handleTogglePackingVerified}
          onGenerateDraftBL={async (shp) => {
            await registerDraftBLForShipment(shp);
            notify(`Downloaded Draft Excel B/L for ${shp.reference}.`);
          }}
          onConfirmGoodsReceived={
            isStaff && (isImporterAdmin || has('shipping') || has('orders') || has('confirm'))
              ? handleConfirmGoodsReceived
              : undefined
          }
          onRaiseClaimFromReceiving={isStaff ? handleRaiseClaimFromReceiving : undefined}
        />
      )}

      <ModalDialog
        open={Boolean(showSupplierForm)}
        title="Add Supplier"
        subtitle="Create a new supplier company record for RFQs, Purchase Orders, and portal accounts."
        onClose={() => setShowSupplierForm(null)}
        maxWidthClass="max-w-md"
      >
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
          className="space-y-4"
        >
          <label className="block text-xs font-semibold text-[#334155]">
            Supplier Name *
            <input
              required
              value={supForm.name}
              onChange={(e) => setSupForm({ ...supForm, name: e.target.value })}
              className="mt-1.5 w-full rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-sm text-[#0F172A]"
            />
          </label>
          <label className="block text-xs font-semibold text-[#334155]">
            Country / City
            <input
              value={supForm.country}
              onChange={(e) => setSupForm({ ...supForm, country: e.target.value })}
              placeholder="e.g. China (Yiwu)"
              className="mt-1.5 w-full rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-sm text-[#0F172A]"
            />
          </label>
          <label className="block text-xs font-semibold text-[#334155]">
            Contact Email
            <input
              type="email"
              value={supForm.email}
              onChange={(e) => setSupForm({ ...supForm, email: e.target.value })}
              className="mt-1.5 w-full rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-sm text-[#0F172A]"
            />
          </label>
          <div className="flex justify-end gap-2.5 pt-2">
            <SFButton variant="secondary" onClick={() => setShowSupplierForm(null)}>
              Cancel
            </SFButton>
            <SFButton type="submit">Save Supplier</SFButton>
          </div>
        </form>
      </ModalDialog>

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl border border-white/10 bg-[#0B1A33] px-4 py-2.5 text-xs font-medium text-white shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
