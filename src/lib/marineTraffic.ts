export function getMarineTrafficContainerUrl(containerNo: string): string {
  const clean = containerNo.trim().toUpperCase();
  if (!clean) return 'https://www.marinetraffic.com/';
  return `https://www.marinetraffic.com/en/ais/index/search/all/keyword:${encodeURIComponent(clean)}`;
}

export function getMarineTrafficVesselUrl(params: {
  vessel?: string;
  mmsi?: string;
  imo?: string;
}): string {
  const mmsi = (params.mmsi || '').replace(/\D/g, '');
  if (mmsi) {
    return `https://www.marinetraffic.com/en/ais/details/ships/mmsi:${encodeURIComponent(mmsi)}`;
  }
  const imo = (params.imo || '').replace(/\D/g, '');
  if (imo) {
    return `https://www.marinetraffic.com/en/ais/details/ships/imo:${encodeURIComponent(imo)}`;
  }
  const vesselClean = (params.vessel || '').trim();
  if (vesselClean) {
    return `https://www.marinetraffic.com/en/ais/index/search/all/keyword:${encodeURIComponent(vesselClean)}`;
  }
  return 'https://www.marinetraffic.com/';
}

export function getMarineTrafficEmbedUrl(params: {
  mmsi?: string;
  imo?: string;
  zoom?: number;
  centerLat?: number;
  centerLng?: number;
}): string {
  const mmsi = (params.mmsi || '').replace(/\D/g, '') || '0';
  const zoom = params.zoom ?? (mmsi !== '0' ? 6 : 3);
  const lat = params.centerLat ?? -12.5;
  const lng = params.centerLng ?? 145.0;
  return `https://www.marinetraffic.com/en/ais/embed/zoom:${zoom}/centery:${lat}/centerx:${lng}/maptype:0/shownames:true/mmsi:${mmsi}/shipid:0/fleet:/fleet_id:/vtypes:/showmenu:true/remember:false`;
}

export function getAirFreightTrackingUrl(params: {
  carrierName?: string;
  trackingNumber?: string;
  flightNumber?: string;
}): string {
  const flight = (params.flightNumber || '').trim().toUpperCase();
  if (flight) {
    return `https://www.flightaware.com/live/flight/${encodeURIComponent(flight)}`;
  }
  const awb = (params.trackingNumber || '').trim();
  if (awb) {
    return `https://www.track-trace.com/aircargo`;
  }
  return 'https://www.track-trace.com/aircargo';
}
