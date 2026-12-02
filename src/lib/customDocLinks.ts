import type { CustomDocument, SFRecord, ShipmentAllocation } from './types';

export interface CustomDocLinkInfo {
  record?: SFRecord;
  poIds: string[];
  poReferences: string[];
  shipmentIds: string[];
  shipmentReferences: string[];
  containerNumbers: string[];
}

export function buildCustomDocLinkIndex(
  documents: CustomDocument[],
  records: SFRecord[],
  allocations: ShipmentAllocation[],
): Map<string, CustomDocLinkInfo> {
  const recordById = new Map(records.map((r) => [r.id, r]));

  // Map shipmentId -> Set<poId> and poId -> Set<shipmentId>
  const shipmentToPoIds = new Map<string, Set<string>>();
  const poToShipmentIds = new Map<string, Set<string>>();

  const linkPoAndShipment = (poId: string | undefined, shipmentId: string | undefined) => {
    if (!poId || !shipmentId) return;
    if (!shipmentToPoIds.has(shipmentId)) shipmentToPoIds.set(shipmentId, new Set());
    shipmentToPoIds.get(shipmentId)!.add(poId);
    if (!poToShipmentIds.has(poId)) poToShipmentIds.set(poId, new Set());
    poToShipmentIds.get(poId)!.add(shipmentId);
  };

  for (const r of records) {
    if (r.kind === 'Shipment' && r.sf21_purchase_order) {
      linkPoAndShipment(r.sf21_purchase_order, r.id);
    }
  }

  for (const a of allocations) {
    linkPoAndShipment(a.po_id, a.shipment_id);
  }

  const index = new Map<string, CustomDocLinkInfo>();

  for (const d of documents) {
    const rec = recordById.get(d.record_id);
    const poIdSet = new Set<string>();
    const shipmentIdSet = new Set<string>();
    const containerSet = new Set<string>();

    if (rec?.kind === 'Shipment') {
      shipmentIdSet.add(rec.id);
      for (const c of rec.containers || []) {
        if (c.container_no) containerSet.add(c.container_no);
      }
      for (const poId of shipmentToPoIds.get(rec.id) || []) {
        poIdSet.add(poId);
      }
    } else if (rec?.kind === 'PO') {
      poIdSet.add(rec.id);
      for (const shpId of poToShipmentIds.get(rec.id) || []) {
        shipmentIdSet.add(shpId);
        const shp = recordById.get(shpId);
        for (const a of allocations) {
          if (a.po_id === rec.id && a.shipment_id === shpId) {
            for (const c of shp?.containers || []) {
              if (c.id === a.container_id && c.container_no) {
                containerSet.add(c.container_no);
              }
            }
          }
        }
      }
    }

    const poIds = Array.from(poIdSet);
    const shipmentIds = Array.from(shipmentIdSet);

    index.set(d.id, {
      record: rec,
      poIds,
      poReferences: poIds
        .map((id) => recordById.get(id)?.reference)
        .filter((ref): ref is string => Boolean(ref)),
      shipmentIds,
      shipmentReferences: shipmentIds
        .map((id) => recordById.get(id)?.reference)
        .filter((ref): ref is string => Boolean(ref)),
      containerNumbers: Array.from(containerSet),
    });
  }

  return index;
}

export function getCustomDocsForRecord(
  recordId: string,
  documents: CustomDocument[],
  linkIndex: Map<string, CustomDocLinkInfo>,
  recordKind?: SFRecord['kind'],
): CustomDocument[] {
  return documents.filter((d) => {
    if (d.record_id === recordId) return true;
    const info = linkIndex.get(d.id);
    if (!info) return false;
    if (recordKind === 'PO') return info.poIds.includes(recordId);
    if (recordKind === 'Shipment') return info.shipmentIds.includes(recordId);
    return info.poIds.includes(recordId) || info.shipmentIds.includes(recordId);
  });
}
