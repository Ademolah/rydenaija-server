import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Bike,
  Car,
  Clock,
  LocateFixed,
  MapPin,
  Navigation,
  Package,
  Phone,
  RefreshCw,
  Search,
  Tag,
  Truck,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  connectAdminLiveSocket,
  formatRelativeTime,
  formatVehicleLabel,
  getLiveRiders,
} from '../lib/ops-api';
import type { AdminCityCode, LiveRiderPin, LiveTelemetryEvent } from '../types/ops';

type CityFilter = 'ALL' | AdminCityCode;
type VehicleFilter = 'ALL' | 'BIKE' | 'MINI_VAN' | 'TRUCK';
type StatusFilter = 'ALL' | 'ON_TRIP' | 'IDLE';
type SocketState = 'connecting' | 'connected' | 'disconnected';

const CITY_VIEWS: Record<CityFilter, { label: string; lat: number; lng: number; zoom: number }> = {
  ALL: { label: 'All Cities', lat: 6.95, lng: 5.2, zoom: 6 },
  LOS: { label: 'Lagos', lat: 6.5244, lng: 3.3792, zoom: 12 },
  ABV: { label: 'Abuja', lat: 9.0765, lng: 7.3986, zoom: 12 },
  PHC: { label: 'Port Harcourt', lat: 4.8156, lng: 7.0498, zoom: 12 },
};

const VEHICLE_COLORS = {
  MOTORCYCLE: '#059669',
  EBIKE: '#0D9488',
  BICYCLE: '#65A30D',
  MINI_VAN: '#2563EB',
  TRUCK: '#7C3AED',
} as const;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getVehicleColor(rider: LiveRiderPin): string {
  if (rider.vehicleClass === 'MINI_VAN') return VEHICLE_COLORS.MINI_VAN;
  if (rider.vehicleClass === 'TRUCK') return VEHICLE_COLORS.TRUCK;
  if (rider.bikeType === 'BICYCLE') return VEHICLE_COLORS.BICYCLE;
  if (rider.fuelType === 'EV') return VEHICLE_COLORS.EBIKE;
  return VEHICLE_COLORS.MOTORCYCLE;
}

function getVehicleSvg(vehicleClass: string, bikeType: string | null): string {
  if (vehicleClass === 'TRUCK') {
    return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>';
  }
  if (vehicleClass === 'MINI_VAN') {
    return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>';
  }
  if (bikeType === 'BICYCLE') {
    return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/></svg>';
  }
  return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="18.5" cy="17.5" r="3.5"/><path d="M15 6h2l2.5 7"/><path d="M6 17.5L9.5 11H15l1.5 6.5"/></svg>';
}

function buildRiderDivIcon(
  rider: LiveRiderPin,
  showLabels: boolean,
  isSelected: boolean
): L.DivIcon {
  const color = getVehicleColor(rider);
  const onTrip = Boolean(rider.activeDeliveryId);
  const safeName = escapeHtml(rider.fullName.split(' ').slice(0, 2).join(' ') || 'Courier');
  const safePlate = rider.plateNumber ? escapeHtml(rider.plateNumber) : '';
  const ringColor = isSelected ? '#0B0F19' : onTrip ? '#F59E0B' : '#FFFFFF';
  const ringSize = isSelected ? '3px' : '2.5px';
  const size = isSelected ? 36 : 32;

  const headingArrow =
    rider.heading !== null && Number.isFinite(rider.heading)
      ? `<div style="position:absolute;top:-5px;left:50%;width:0;height:0;margin-left:-4px;border-left:4px solid transparent;border-right:4px solid transparent;border-bottom:6px solid ${ringColor};transform-origin:4px ${size / 2 + 5}px;transform:rotate(${Math.round(rider.heading)}deg);"></div>`
      : '';

  const labelHtml = showLabels
    ? `<div style="margin-top:3px;padding:1px 6px;border-radius:6px;background:${isSelected ? '#0B0F19' : 'rgba(255,255,255,0.95)'};color:${isSelected ? '#FFFFFF' : '#0F172A'};border:1px solid ${isSelected ? '#0B0F19' : 'rgba(15,23,42,0.14)'};font-size:10px;font-weight:700;line-height:14px;white-space:nowrap;box-shadow:0 1px 4px rgba(15,23,42,0.18);display:flex;align-items:center;gap:4px;">` +
      `<span style="width:6px;height:6px;border-radius:999px;background:${onTrip ? '#F59E0B' : '#10B981'};display:inline-block;"></span>` +
      `<span>${safeName}</span>` +
      (safePlate && isSelected
        ? `<span style="opacity:0.75;font-weight:500;">${safePlate}</span>`
        : '') +
      `</div>`
    : '';

  const html =
    `<div style="position:relative;display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-16px);pointer-events:auto;cursor:pointer;">` +
    `<div style="position:relative;width:${size}px;height:${size}px;border-radius:999px;background:${color};border:${ringSize} solid ${ringColor};box-shadow:0 3px 10px rgba(15,23,42,0.28);display:flex;align-items:center;justify-content:center;">` +
    headingArrow +
    getVehicleSvg(rider.vehicleClass, rider.bikeType) +
    `</div>` +
    labelHtml +
    `</div>`;

  return L.divIcon({
    className: 'senddly-radar-marker',
    html,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function VehicleGlyph({ rider }: { rider: LiveRiderPin }) {
  if (rider.vehicleClass === 'TRUCK') return <Truck className="h-4 w-4 text-purple-600" />;
  if (rider.vehicleClass === 'MINI_VAN') return <Car className="h-4 w-4 text-blue-600" />;
  return <Bike className="h-4 w-4 text-emerald-600" />;
}

export function LiveRadarView() {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef(new Map() as Map<string, L.Marker>);
  const ridersRef = useRef(new Map() as Map<string, LiveRiderPin>);
  const pendingResyncRef = useRef<number | null>(null);

  const [cityFilter, setCityFilter] = useState<CityFilter>('LOS');
  const [vehicleFilter, setVehicleFilter] = useState<VehicleFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [search, setSearch] = useState('');
  const [showLabels, setShowLabels] = useState(true);
  const [ridersMap, setRidersMap] = useState((): Map<string, LiveRiderPin> => new Map());
  const [selectedRiderId, setSelectedRiderId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [socketState, setSocketState] = useState<SocketState>('connecting');

  useEffect(() => {
    ridersRef.current = ridersMap;
  }, [ridersMap]);

  const fetchRiders = useCallback(
    async (city: CityFilter, signal?: AbortSignal) => {
      try {
        setError(null);
        const list = await getLiveRiders(city === 'ALL' ? undefined : city, signal);
        const next = new Map<string, LiveRiderPin>();
        for (const r of list) {
          next.set(r.riderProfileId, r);
        }
        setRidersMap(next);
        setLastSyncedAt(new Date().toISOString());
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to fetch live riders');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const scheduleMetadataResync = useCallback(() => {
    if (pendingResyncRef.current !== null) return;
    pendingResyncRef.current = window.setTimeout(() => {
      pendingResyncRef.current = null;
      void fetchRiders(cityFilter);
    }, 2000);
  }, [cityFilter, fetchRiders]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void fetchRiders(cityFilter, controller.signal);
    const id = window.setInterval(() => {
      void fetchRiders(cityFilter);
    }, 20_000);
    return () => {
      controller.abort();
      window.clearInterval(id);
    };
  }, [cityFilter, fetchRiders]);

  useEffect(() => {
    return () => {
      if (pendingResyncRef.current !== null) {
        window.clearTimeout(pendingResyncRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setSocketState('connecting');
    const socket = connectAdminLiveSocket();

    socket.on('connect', () => {
      setSocketState('connected');
    });

    socket.on('disconnect', () => {
      setSocketState('disconnected');
    });

    socket.on('connect_error', () => {
      setSocketState('disconnected');
    });

    socket.on('admin:courier_telemetry', (event: LiveTelemetryEvent) => {
      if (!event || typeof event.riderProfileId !== 'string') return;
      if (!Number.isFinite(event.lat) || !Number.isFinite(event.lng)) return;

      const existing = ridersRef.current.get(event.riderProfileId);
      const isNewOrTripChanged =
        !existing || existing.activeDeliveryId !== (event.activeDeliveryId ?? null);

      setRidersMap((prev) => {
        const next = new Map(prev);
        const current = next.get(event.riderProfileId);
        next.set(event.riderProfileId, {
          riderProfileId: event.riderProfileId,
          userId: current?.userId ?? '',
          fullName: event.fullName || current?.fullName || 'Courier',
          phoneNumber: current?.phoneNumber ?? '',
          cityCode: event.cityCode,
          vehicleClass: event.vehicleClass || current?.vehicleClass || 'BIKE',
          bikeType: event.bikeType ?? current?.bikeType ?? null,
          fuelType: event.fuelType ?? current?.fuelType ?? null,
          plateNumber: current?.plateNumber ?? null,
          lat: event.lat,
          lng: event.lng,
          heading: event.heading ?? current?.heading ?? null,
          updatedAt: event.timestamp || new Date().toISOString(),
          activeDeliveryId: event.activeDeliveryId ?? null,
          activeDeliveryStatus: current?.activeDeliveryStatus ?? null,
          activeTrackingCode: current?.activeTrackingCode ?? null,
        });
        return next;
      });

      if (isNewOrTripChanged) {
        scheduleMetadataResync();
      }
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [scheduleMetadataResync]);

  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    const initialView = CITY_VIEWS[cityFilter];
    const map = L.map(container, {
      center: [initialView.lat, initialView.lng],
      zoom: initialView.zoom,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    mapRef.current = map;
    const markers = markersRef.current;

    return () => {
      markers.forEach((marker) => marker.remove());
      markers.clear();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const target = CITY_VIEWS[cityFilter];
    map.flyTo([target.lat, target.lng], target.zoom, { duration: 0.65 });
  }, [cityFilter]);

  const filteredRiders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Array.from(ridersMap.values())
      .filter((r) => {
        if (cityFilter !== 'ALL' && r.cityCode !== cityFilter) return false;
        if (vehicleFilter !== 'ALL' && r.vehicleClass !== vehicleFilter) return false;
        if (statusFilter === 'ON_TRIP' && !r.activeDeliveryId) return false;
        if (statusFilter === 'IDLE' && r.activeDeliveryId) return false;
        if (q) {
          const hay = [
            r.fullName,
            r.plateNumber ?? '',
            r.activeTrackingCode ?? '',
            r.phoneNumber,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aBusy = a.activeDeliveryId ? 0 : 1;
        const bBusy = b.activeDeliveryId ? 0 : 1;
        if (aBusy !== bBusy) return aBusy - bBusy;
        return a.fullName.localeCompare(b.fullName);
      });
  }, [ridersMap, cityFilter, vehicleFilter, statusFilter, search]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const markers = markersRef.current;
    const activeIds = new Set<string>();

    for (const rider of filteredRiders) {
      activeIds.add(rider.riderProfileId);
      const isSelected = rider.riderProfileId === selectedRiderId;
      const icon = buildRiderDivIcon(rider, showLabels, isSelected);
      const existing = markers.get(rider.riderProfileId);

      if (existing) {
        existing.setLatLng([rider.lat, rider.lng]);
        existing.setIcon(icon);
        existing.setZIndexOffset(isSelected ? 1000 : rider.activeDeliveryId ? 500 : 100);
      } else {
        const marker = L.marker([rider.lat, rider.lng], {
          icon,
          zIndexOffset: isSelected ? 1000 : rider.activeDeliveryId ? 500 : 100,
        });
        marker.on('click', () => {
          setSelectedRiderId(rider.riderProfileId);
        });
        marker.addTo(map);
        markers.set(rider.riderProfileId, marker);
      }
    }

    markers.forEach((marker, id) => {
      if (!activeIds.has(id)) {
        marker.remove();
        markers.delete(id);
      }
    });
  }, [filteredRiders, showLabels, selectedRiderId]);

  const selectedRider = useMemo(
    () => (selectedRiderId ? ridersMap.get(selectedRiderId) ?? null : null),
    [ridersMap, selectedRiderId]
  );

  const focusRider = useCallback((rider: LiveRiderPin) => {
    setSelectedRiderId(rider.riderProfileId);
    mapRef.current?.flyTo([rider.lat, rider.lng], 15, { duration: 0.6 });
  }, []);

  const fitAllVisible = useCallback(() => {
    const map = mapRef.current;
    if (!map || filteredRiders.length === 0) return;
    const bounds = L.latLngBounds(filteredRiders.map((r) => [r.lat, r.lng] as [number, number]));
    map.fitBounds(bounds, { padding: [48, 48], maxZoom: 14 });
  }, [filteredRiders]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(['ALL', 'LOS', 'ABV', 'PHC'] as CityFilter[]).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setCityFilter(code)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  cityFilter === code
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {CITY_VIEWS[code].label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                socketState === 'connected'
                  ? 'bg-emerald-50 text-emerald-700'
                  : socketState === 'connecting'
                  ? 'bg-amber-50 text-amber-700'
                  : 'bg-rose-50 text-rose-700'
              }`}
            >
              {socketState === 'connected' ? (
                <Wifi className="h-3.5 w-3.5" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" />
              )}
              {socketState === 'connected'
                ? 'Live stream'
                : socketState === 'connecting'
                ? 'Connecting'
                : 'Stream offline'}
            </span>

            <button
              type="button"
              onClick={() => setShowLabels((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                showLabels
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Tag className="h-3.5 w-3.5" />
              Names {showLabels ? 'On' : 'Off'}
            </button>

            <button
              type="button"
              onClick={fitAllVisible}
              disabled={filteredRiders.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
            >
              <LocateFixed className="h-3.5 w-3.5" />
              Fit All
            </button>

            <button
              type="button"
              onClick={() => void fetchRiders(cityFilter)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Sync
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(['ALL', 'BIKE', 'MINI_VAN', 'TRUCK'] as VehicleFilter[]).map((cls) => (
              <button
                key={cls}
                type="button"
                onClick={() => setVehicleFilter(cls)}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition ${
                  vehicleFilter === cls
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {cls === 'ALL' ? 'All Vehicles' : cls.replace('_', ' ')}
              </button>
            ))}

            <span className="mx-1 h-4 w-px bg-slate-200" />

            {(['ALL', 'ON_TRIP', 'IDLE'] as StatusFilter[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition ${
                  statusFilter === st
                    ? 'border-amber-500 bg-amber-50 text-amber-800'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {st === 'ALL' ? 'Any Status' : st === 'ON_TRIP' ? 'On Delivery' : 'Idle / Ready'}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search rider, plate, tracking..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm lg:col-span-8">
          <div ref={mapContainerRef} className="h-[560px] w-full" />

          <div className="pointer-events-none absolute bottom-3 left-3 z-[400] flex flex-wrap gap-2 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[10px] font-semibold text-slate-700 shadow">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: VEHICLE_COLORS.MOTORCYCLE }} />
              Bike
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: VEHICLE_COLORS.EBIKE }} />
              E-Bike
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: VEHICLE_COLORS.BICYCLE }} />
              Bicycle
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: VEHICLE_COLORS.MINI_VAN }} />
              Mini Van
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: VEHICLE_COLORS.TRUCK }} />
              Truck
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full border-2 border-amber-500 bg-white" />
              On Trip
            </span>
          </div>

          {!loading && filteredRiders.length === 0 && (
            <div className="pointer-events-none absolute inset-x-0 top-4 z-[400] flex justify-center">
              <div className="rounded-full border border-slate-200 bg-white/95 px-4 py-1.5 text-xs font-medium text-slate-600 shadow">
                No online riders match this filter right now.
              </div>
            </div>
          )}
        </div>

        <div className="flex h-[560px] flex-col rounded-xl border border-slate-200 bg-white shadow-sm lg:col-span-4">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Active Fleet ({filteredRiders.length})
              </h3>
              <p className="text-[11px] text-slate-500">
                {lastSyncedAt ? `Synced ${formatRelativeTime(lastSyncedAt)}` : 'Waiting for sync'}
              </p>
            </div>
          </div>

          {selectedRider && (
            <div className="border-b border-emerald-100 bg-emerald-50/50 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white shadow-sm">
                    <VehicleGlyph rider={selectedRider} />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-slate-900">{selectedRider.fullName}</p>
                    <p className="text-xs text-slate-600">
                      {formatVehicleLabel(
                        selectedRider.vehicleClass,
                        selectedRider.bikeType,
                        selectedRider.fuelType
                      )}
                      {selectedRider.plateNumber ? ` - ${selectedRider.plateNumber}` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedRiderId(null)}
                  className="rounded-md p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-700">
                <div className="inline-flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-slate-400" />
                  <span>{selectedRider.cityCode}</span>
                </div>
                <div className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-slate-400" />
                  <span>{formatRelativeTime(selectedRider.updatedAt)}</span>
                </div>
                <div className="col-span-2 inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-600">
                  <Navigation className="h-3.5 w-3.5 text-slate-400" />
                  <span>
                    {selectedRider.lat.toFixed(5)}, {selectedRider.lng.toFixed(5)}
                    {selectedRider.heading !== null
                      ? ` (${Math.round(selectedRider.heading)} deg)`
                      : ''}
                  </span>
                </div>
                {selectedRider.phoneNumber && (
                  <a
                    href={`tel:${selectedRider.phoneNumber}`}
                    className="col-span-2 inline-flex items-center gap-1.5 font-medium text-emerald-700 hover:underline"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    {selectedRider.phoneNumber}
                  </a>
                )}
              </div>

              {selectedRider.activeDeliveryId && (
                <div className="mt-3 flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-amber-800">
                    <Package className="h-3.5 w-3.5" />
                    {selectedRider.activeTrackingCode ?? 'Active trip'}
                  </span>
                  <span className="rounded bg-amber-200/70 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                    {(selectedRider.activeDeliveryStatus ?? 'IN_PROGRESS').replace(/_/g, ' ')}
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
            {filteredRiders.length === 0 ? (
              <div className="flex h-full items-center justify-center px-6 text-center text-xs text-slate-500">
                {loading
                  ? 'Loading online riders...'
                  : 'Online riders appear here as soon as their mobile heartbeat reports GPS.'}
              </div>
            ) : (
              filteredRiders.map((rider) => {
                const isSelected = rider.riderProfileId === selectedRiderId;
                return (
                  <button
                    key={rider.riderProfileId}
                    type="button"
                    onClick={() => focusRider(rider)}
                    className={`flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition ${
                      isSelected ? 'bg-slate-900/5' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100">
                        <VehicleGlyph rider={rider} />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-900">
                          {rider.fullName}
                        </p>
                        <p className="truncate text-[11px] text-slate-500">
                          {formatVehicleLabel(rider.vehicleClass, rider.bikeType, rider.fuelType)}
                          {rider.plateNumber ? ` - ${rider.plateNumber}` : ` - ${rider.cityCode}`}
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <span
                        className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          rider.activeDeliveryId
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {rider.activeDeliveryId ? 'On Trip' : 'Idle'}
                      </span>
                      <p className="mt-0.5 text-[10px] text-slate-400">
                        {formatRelativeTime(rider.updatedAt)}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
