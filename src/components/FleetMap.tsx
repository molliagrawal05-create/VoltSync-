import { useEffect, useRef } from 'react';
import L from 'leaflet';

export interface MapMarker {
  id: string;
  lat: number;
  lng: number;
  title: string;
  subtitle?: string;
  kind: 'vehicle' | 'station' | 'pickup' | 'destination' | 'low-battery';
}

export interface MapRouteLine {
  coordinates: Array<[number, number]>;
  color: string;
  dashed?: boolean;
  label?: string;
}

interface FleetMapProps {
  markers: MapMarker[];
  routes?: MapRouteLine[];
  heightClass?: string;
  center?: [number, number];
  zoom?: number;
}

function markerColor(kind: MapMarker['kind']): string {
  switch (kind) {
    case 'vehicle':
      return '#2563EB';
    case 'low-battery':
      return '#DC2626';
    case 'station':
      return '#10B981';
    case 'pickup':
      return '#102A43';
    case 'destination':
      return '#D97706';
  }
}

export function FleetMap({
  markers,
  routes = [],
  heightClass = 'h-80',
  center = [1.332, 103.818],
  zoom = 11,
}: FleetMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center,
      zoom,
      scrollWheelZoom: false,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(map);

    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 200);
    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const boundsPoints: Array<[number, number]> = [];

    for (const r of routes) {
      if (r.coordinates.length < 2) continue;
      const line = L.polyline(r.coordinates, {
        color: r.color,
        weight: r.dashed ? 3 : 5,
        opacity: r.dashed ? 0.65 : 0.92,
        dashArray: r.dashed ? '8 8' : undefined,
      });
      if (r.label) line.bindTooltip(r.label);
      line.addTo(group);
      boundsPoints.push(...r.coordinates);
    }

    for (const m of markers) {
      const color = markerColor(m.kind);
      const circle = L.circleMarker([m.lat, m.lng], {
        radius: m.kind === 'station' ? 9 : 8,
        fillColor: color,
        color: '#FFFFFF',
        weight: 2.5,
        opacity: 1,
        fillOpacity: 0.95,
      });
      // Use safe DOM text nodes instead of HTML injection for popup content
      const wrapper = document.createElement('div');
      const strong = document.createElement('div');
      strong.style.fontWeight = '600';
      strong.style.fontSize = '13px';
      strong.style.color = '#102A43';
      strong.textContent = m.title;
      wrapper.appendChild(strong);
      if (m.subtitle) {
        const sub = document.createElement('div');
        sub.style.fontSize = '12px';
        sub.style.color = '#475569';
        sub.style.marginTop = '2px';
        sub.textContent = m.subtitle;
        wrapper.appendChild(sub);
      }
      circle.bindPopup(wrapper);
      circle.addTo(group);
      boundsPoints.push([m.lat, m.lng]);
    }

    if (boundsPoints.length > 1) {
      map.fitBounds(L.latLngBounds(boundsPoints), { padding: [32, 32], maxZoom: 14 });
    } else if (boundsPoints.length === 1) {
      map.setView(boundsPoints[0], 13);
    }
  }, [markers, routes]);

  return (
    <div className={`w-full ${heightClass} rounded-lg overflow-hidden border border-slate-200 bg-slate-100 relative`}>
      <div ref={containerRef} className="w-full h-full" />
    </div>
  );
}
