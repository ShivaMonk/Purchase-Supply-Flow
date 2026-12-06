import { buildEffectiveSupplierCredits } from './claimOutcome';
import { getReadyToShipItems } from './procurementWorkflow';
import type {
  AccessRequest,
  ActivityEntry,
  AlertItem,
  CatalogueProduct,
  CustomDocument,
  FreightQuote,
  MessageItem,
  NavPage,
  PaymentInstallment,
  PaymentSubmission,
  SFRecord,
  ShipmentAllocation,
  SupplierCreditRecord,
} from './types';
import { isPaymentTransactionActive } from './paymentEngine';

export const TAB_SEEN_STORAGE_PREFIX = 'sf_tab_last_seen_v1_';
export const DEFAULT_UNSEEN_ACTIVITY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export const ALL_NAV_PAGES: NavPage[] = [
  'Dashboard',
  'Products',
  'RFQs',
  'Purchase Orders',
  'Shipments',
  'Landed Cost',
  'Custom Docs',
  'Payments',
  'Claims',
  'Supplier Credits',
  'Suppliers',
  'Activity History',
  'Alerts',
  'Team',
  'Settings',
  'Deliverables & Zip',
];

export interface TabNotificationSummary {
  badge?: number;
  actionCount: number;
  newActivityCount: number;
  hasNewActivity: boolean;
  tooltip?: string;
}

export function loadTabLastSeenMap(userId: string): Partial<Record<NavPage, string>> {
  if (!userId || typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(`${TAB_SEEN_STORAGE_PREFIX}${userId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Partial<Record<NavPage, string>> = {};
    for (const key of ALL_NAV_PAGES) {
      const val = (parsed as Record<string, unknown>)[key];
      if (typeof val === 'string' && val.length > 0) {
        out[key] = val;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveTabLastSeenMap(
  userId: string,
  map: Partial<Record<NavPage, string>>,
): void {
  if (!userId || typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(`${TAB_SEEN_STORAGE_PREFIX}${userId}`, JSON.stringify(map));
  } catch {
    // Ignore storage quota or private-mode restriction
  }
}

export function mapActivityToNavPages(entry: ActivityEntry): NavPage[] {
  const action = (entry.action || '').toUpperCase();
  const summary = entry.summary || '';
  switch (entry.entity_type) {
    case 'Catalogue':
      return ['Products'];
    case 'RFQ':
      return ['RFQs'];
    case 'PO':
      if (action === 'ITEMS_MOVED_TO_READY_TO_SHIP') {
        return ['Shipments', 'Purchase Orders'];
      }
      return ['Purchase Orders'];
    case 'Shipment':
      return ['Shipments'];
    case 'LandedCost':
      return ['Landed Cost'];
    case 'Document':
      return ['Custom Docs'];
    case 'Payment':
      if (action.includes('CREDIT') || /credit note offset/i.test(summary)) {
        return ['Payments', 'Supplier Credits'];
      }
      return ['Payments'];
    case 'Claim':
      if (
        (action === 'SUPPLIER_OUTCOME_SUBMITTED' || action === 'CLAIM_RESOLVED') &&
        /credit/i.test(summary)
      ) {
        return ['Claims', 'Supplier Credits'];
      }
      return ['Claims'];
    case 'Team':
      if (action === 'SUPPLIER_ADDED') {
        return ['Suppliers'];
      }
      return ['Team'];
    case 'Settings':
      return ['Settings'];
    default:
      return ['Activity History'];
  }
}

export function mapAlertToNavPage(
  alert: AlertItem,
  recordKind?: SFRecord['kind'],
): NavPage {
  const id = alert.id || '';
  const recId = alert.record_id || '';
  const body = alert.body || '';

  if (
    recId.startsWith('fq-') ||
    id.startsWith('al-fq-') ||
    /freight quote|container quote/i.test(body)
  ) {
    return 'Shipments';
  }
  if (
    id.startsWith('al-doc') ||
    id.startsWith('al-bl-') ||
    /correction needed on|custom doc|bill of lading|corrected .*\(/i.test(body)
  ) {
    return 'Custom Docs';
  }
  if (id.startsWith('al-cred') || /supplier credit/i.test(body)) {
    return 'Supplier Credits';
  }
  if (id.startsWith('al-pay') || recordKind === 'Payment' || /payment|receipt of/i.test(body)) {
    return 'Payments';
  }
  if (id.startsWith('al-prod') || recordKind === 'Product') {
    return 'Products';
  }
  if (
    recordKind === 'Shipment' ||
    id.startsWith('al-shp') ||
    id.startsWith('al-recv') ||
    id.startsWith('al-pack')
  ) {
    return 'Shipments';
  }
  if (recordKind === 'RFQ' || id.startsWith('al-neg')) {
    return 'RFQs';
  }
  if (recordKind === 'PO' || id.startsWith('al-po')) {
    return 'Purchase Orders';
  }
  if (recordKind === 'Claim' || id.startsWith('al-clm')) {
    return 'Claims';
  }
  return 'Alerts';
}

export interface ComputeTabNotificationsParams {
  currentUserId: string;
  isStaff: boolean;
  activePage: NavPage;
  records: SFRecord[];
  allocations: ShipmentAllocation[];
  customDocs: CustomDocument[];
  paymentInstallments: PaymentInstallment[];
  paymentSubmissions?: PaymentSubmission[];
  freightQuotes: FreightQuote[];
  supplierCredits: SupplierCreditRecord[];
  alerts: AlertItem[];
  messages: MessageItem[];
  activity: ActivityEntry[];
  products: CatalogueProduct[];
  accessRequests: AccessRequest[];
  lastVisitedAtByPage: Partial<Record<NavPage, string>>;
  nowMs?: number;
}

export function computeTabNotifications(
  params: ComputeTabNotificationsParams,
): Record<NavPage, TabNotificationSummary> {
  const {
    currentUserId,
    isStaff,
    activePage,
    records,
    allocations,
    customDocs,
    paymentInstallments,
    paymentSubmissions = [],
    freightQuotes,
    supplierCredits,
    alerts,
    messages,
    activity,
    products,
    accessRequests,
    lastVisitedAtByPage,
    nowMs = Date.now(),
  } = params;

  const defaultCutoffIso = new Date(nowMs - DEFAULT_UNSEEN_ACTIVITY_WINDOW_MS).toISOString();
  const recordById = new Map(records.map((r) => [r.id, r]));

  // Pre-compute cross-actor activity buckets per NavPage
  const newActivityBuckets: Record<NavPage, ActivityEntry[]> = {
    Dashboard: [],
    Products: [],
    RFQs: [],
    'Purchase Orders': [],
    Shipments: [],
    'Landed Cost': [],
    'Custom Docs': [],
    Suppliers: [],
    Payments: [],
    Claims: [],
    'Supplier Credits': [],
    'Activity History': [],
    Team: [],
    Alerts: [],
    Settings: [],
    'Deliverables & Zip': [],
  };

  const crossActorActivity = activity.filter(
    (a) => a.actor_id && a.actor_id !== currentUserId,
  );

  for (const act of crossActorActivity) {
    const targets = mapActivityToNavPages(act);
    for (const tab of targets) {
      if (tab === 'Landed Cost' && !isStaff) continue;
      if ((tab === 'Suppliers' || tab === 'Team' || tab === 'Settings') && !isStaff) continue;
      const cutoff = lastVisitedAtByPage[tab] || defaultCutoffIso;
      if (act.happened_at > cutoff && tab !== activePage) {
        newActivityBuckets[tab].push(act);
      }
    }
    const actLogCutoff = lastVisitedAtByPage['Activity History'] || defaultCutoffIso;
    if (act.happened_at > actLogCutoff && activePage !== 'Activity History') {
      newActivityBuckets['Activity History'].push(act);
    }
    const dashCutoff = lastVisitedAtByPage.Dashboard || defaultCutoffIso;
    if (
      act.happened_at > dashCutoff &&
      activePage !== 'Dashboard' &&
      (isStaff || act.entity_type !== 'LandedCost')
    ) {
      newActivityBuckets.Dashboard.push(act);
    }
  }

  // Also include cross-actor unseen alerts that do not already have a matching activity in the bucket
  const extraAlertCountByTab = new Map<NavPage, number>();
  for (const al of alerts) {
    if (al.seen || al.user_id === currentUserId) continue;
    const rec = recordById.get(al.record_id);
    const targetTab = mapAlertToNavPage(al, rec?.kind);
    if (targetTab === 'Alerts' || targetTab === activePage) continue;
    const cutoff = lastVisitedAtByPage[targetTab] || defaultCutoffIso;
    if (al.created_at <= cutoff) continue;

    const alMs = Date.parse(al.created_at) || 0;
    const alreadyCovered = newActivityBuckets[targetTab].some((act) => {
      if (act.entity_id !== al.record_id) return false;
      const actMs = Date.parse(act.happened_at) || 0;
      return Math.abs(actMs - alMs) < 15_000;
    });
    if (!alreadyCovered) {
      extraAlertCountByTab.set(targetTab, (extraAlertCountByTab.get(targetTab) || 0) + 1);
    }
  }

  // Cross-actor unseen messages for Alerts tab
  const alertsCutoff = lastVisitedAtByPage.Alerts || defaultCutoffIso;
  const newCrossActorMessages =
    activePage === 'Alerts'
      ? 0
      : messages.filter(
          (m) => m.author_id && m.author_id !== currentUserId && m.created_at > alertsCutoff,
        ).length;

  // Actionable pending counts per domain
  const rfqRecords = records.filter((r) => r.kind === 'RFQ');
  const poRecords = records.filter((r) => r.kind === 'PO');
  const shipmentRecords = records.filter((r) => r.kind === 'Shipment');
  const paymentRecords = records.filter((r) => r.kind === 'Payment');
  const claimRecords = records.filter((r) => r.kind === 'Claim');

  const openRfqCount = rfqRecords.filter(
    (r) => !['Closed', 'Cancelled', 'Converted'].includes(r.status),
  ).length;
  const openPoCount = poRecords.filter(
    (r) => !['Completed', 'Cancelled', 'Received'].includes(r.status),
  ).length;
  const awaitingConfirmShipments = shipmentRecords.filter((s) =>
    isStaff
      ? s.status === 'Awaiting Importer Confirmation'
      : s.status === 'Awaiting Supplier Confirmation',
  ).length;
  const shipmentsActionCount =
    getReadyToShipItems(poRecords, allocations).length +
    (isStaff
      ? freightQuotes.filter((q) => q.status === 'Quoted').length
      : freightQuotes.filter((q) => q.status === 'Negotiating').length) +
    awaitingConfirmShipments;

  const pendingCustomsCount = customDocs.filter(
    (d) =>
      d.review_status === 'Corrections Requested' ||
      d.review_status === 'Under Review' ||
      d.review_status === 'Uploaded',
  ).length;

  const unconfirmedPaymentReceiptsCount = paymentInstallments.filter(
    (i) => isPaymentTransactionActive(i) && !i.supplier_confirmed,
  ).length;
  const unpaidPaymentRecordsCount = paymentRecords.filter((p) =>
    ['Due', 'Part Paid', 'Overdue'].includes(p.status),
  ).length;
  const pendingPaymentSubmissionsCount = paymentSubmissions.filter(
    (s) => s.status === 'Pending Review',
  ).length;
  const paymentsActionCount = isStaff
    ? unpaidPaymentRecordsCount + pendingPaymentSubmissionsCount
    : unconfirmedPaymentReceiptsCount;

  const openClaimsCount = claimRecords.filter(
    (r) => !['Closed', 'Resolved'].includes(r.status),
  ).length;

  const activeCreditAccountsCount = (() => {
    const map = new Map<string, number>();
    const effectiveCredits = buildEffectiveSupplierCredits(
      supplierCredits,
      claimRecords,
      poRecords,
    );
    for (const c of effectiveCredits) {
      if (Number.isFinite(c.amount) && c.amount > 0) {
        const key = `${c.supplier_id}::${c.currency}`;
        map.set(key, (map.get(key) || 0) + c.amount);
      }
    }
    for (const inst of paymentInstallments) {
      if (isPaymentTransactionActive(inst) && inst.method === 'Credit Note Offset') {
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

  const pendingCreditsCount = supplierCredits.filter(
    (c) => c.status === 'Pending Confirmation',
  ).length;

  const specMismatchProductsCount = isStaff
    ? products.filter((p) =>
        (p.supplier_sku_mappings || []).some((m) => m.specs_mismatch_pending),
      ).length
    : 0;

  const unreadAlertsCount = alerts.filter((a) => !a.seen).length;
  const pendingRequestCount = accessRequests.filter((r) => r.status === 'pending').length;

  const actionByPage: Record<NavPage, number> = {
    Dashboard: 0,
    Products: specMismatchProductsCount,
    RFQs: openRfqCount,
    'Purchase Orders': openPoCount,
    Shipments: shipmentsActionCount,
    'Landed Cost': 0,
    'Custom Docs': pendingCustomsCount,
    Suppliers: 0,
    Payments: paymentsActionCount,
    Claims: openClaimsCount,
    'Supplier Credits': isStaff
      ? Math.max(activeCreditAccountsCount, pendingCreditsCount)
      : activeCreditAccountsCount,
    'Activity History': 0,
    Team: pendingRequestCount,
    Alerts: unreadAlertsCount || newCrossActorMessages,
    Settings: 0,
    'Deliverables & Zip': 0,
  };

  const result = {} as Record<NavPage, TabNotificationSummary>;
  for (const tab of ALL_NAV_PAGES) {
    const actionCount = actionByPage[tab] || 0;
    const activityNew =
      newActivityBuckets[tab].length + (extraAlertCountByTab.get(tab) || 0);
    const hasNewActivity = activityNew > 0;
    const badgeVal = actionCount > 0 ? actionCount : activityNew > 0 ? activityNew : undefined;

    const tipParts: string[] = [];
    if (actionCount > 0) tipParts.push(`${actionCount} pending`);
    if (activityNew > 0) tipParts.push(`${activityNew} new update${activityNew === 1 ? '' : 's'}`);

    result[tab] = {
      badge: badgeVal,
      actionCount,
      newActivityCount: activityNew,
      hasNewActivity,
      tooltip: tipParts.length ? tipParts.join(' · ') : undefined,
    };
  }

  return result;
}
