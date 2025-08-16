import React, { useState, useEffect, useRef } from "react";
import {
  MapContainer,
  TileLayer,
  Polyline,
  useMap,
  CircleMarker,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./App.css";

const DEFAULT_CENTER = [19.87682, 75.34351];

// vehicle icon - put /public/img/bus_416739.png
const vehicleIcon = L.icon({
  iconUrl: "/img/bus_416739.png",
  iconSize: [38, 38],
  iconAnchor: [19, 38],
  popupAnchor: [0, -30],
});

function VehicleMarker({ position }) {
  const map = useMap();
  const markerRef = useRef(null);

  useEffect(() => {
    if (!position) return;
    if (!markerRef.current) {
      markerRef.current = L.marker(position, { icon: vehicleIcon }).addTo(map);
    }
    return () => {
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
    };
  }, [map]);

  useEffect(() => {
    if (markerRef.current && position) {
      markerRef.current.setLatLng(position);
      map.panTo(position, { animate: true, duration: 0.7 });
    }
  }, [position, map]);

  return null;
}

function ChangeMapView({ center }) {
  const map = useMap();
  useEffect(() => {
    if (center) map.panTo(center, { animate: true, duration: 0.7 });
  }, [center, map]);
  return null;
}

function FitBounds({ positions }) {
  const map = useMap();
  useEffect(() => {
    if (!positions || positions.length === 0) return;
    try {
      map.fitBounds(positions, { padding: [40, 40] });
    } catch {}
  }, [positions, map]);
  return null;
}

// Haversine distance (meters)
const getDistance = (lat1, lon1, lat2, lon2) => {
  const R = 6371e3;
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
};

const formatClock = (ts) =>
  new Date(ts).toLocaleString([], {
    year: "2-digit",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

const formatDuration = (sec) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h) return `${h}h ${m}m ${r}s`;
  if (m) return `${m}m ${r}s`;
  return `${r}s`;
};

const totalDistanceMeters = (coords) => {
  if (!coords || coords.length < 2) return 0;
  let d = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    d += getDistance(
      coords[i][0],
      coords[i][1],
      coords[i + 1][0],
      coords[i + 1][1]
    );
  }
  return d;
};

export default function App() {
  const [route, setRoute] = useState([]); // active route
  const [routeHistory, setRouteHistory] = useState([]); // last 5 completed
  const [selectedHistoryIndex, setSelectedHistoryIndex] = useState(null);
  const [selectedHistoryRoute, setSelectedHistoryRoute] = useState(null);

  const [positionIndex, setPositionIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [path, setPath] = useState([]); // trail for active route
  const [currentPosition, setCurrentPosition] = useState(null);
  const [loading, setLoading] = useState(true);
  const [speedKmh, setSpeedKmh] = useState(20);

  const frameRef = useRef(null);
  const startTimeRef = useRef(null);

  // ensure we only save to history once per completed run
  const hasSavedCurrentRouteRef = useRef(false);
  // flag when playing a history route (do not re-save)
  const isReplayRef = useRef(false);
  // real wall clock start time for this run (for history timestamps)
  const runStartWallTimeRef = useRef(null);

  const createRandomRoute = async () => {
    setLoading(true);

    const pointsPool = [
      [19.87682, 75.34351],
      [19.8773, 75.34062],
      [19.8741, 75.3396],
      [19.8719, 75.3431],
      [19.8785, 75.3462],
      [19.8732, 75.345],
      [19.8798, 75.3424],
      [19.872, 75.3412],
    ];

    const shuffled = pointsPool
      .map((p) => ({ p, r: Math.random() }))
      .sort((a, b) => a.r - b.r)
      .map((o) => o.p);

    const randomPoints = shuffled.slice(0, 4);
    let fullRoute = [];

    for (let i = 0; i < randomPoints.length; i++) {
      const start = randomPoints[i];
      const end = randomPoints[(i + 1) % randomPoints.length];
      const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${start[1]},${start[0]};${end[1]},${end[0]}?overview=full&geometries=geojson`;

      try {
        const res = await fetch(osrmUrl);
        const data = await res.json();
        if (data?.routes?.length) {
          const segment = data.routes[0].geometry.coordinates.map((c) => [
            c[1],
            c[0],
          ]);
          fullRoute = fullRoute.concat(segment);
        }
      } catch (err) {
        console.error("OSRM fetch error:", err);
      }
    }

    if (!fullRoute.length) {
      fullRoute = randomPoints.map((p) => [p[0], p[1]]);
    }

    // set up new run
    setRoute(fullRoute);
    setCurrentPosition(fullRoute[0]);
    setPath([fullRoute[0]]);
    setPositionIndex(0);
    startTimeRef.current = null;
    runStartWallTimeRef.current = Date.now();

    // reset flags/selection
    setSelectedHistoryIndex(null);
    setSelectedHistoryRoute(null);
    hasSavedCurrentRouteRef.current = false;
    isReplayRef.current = false;

    setIsPlaying(false);
    setLoading(false);
  };

  // initial route
  useEffect(() => {
    createRandomRoute();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // animation loop
  useEffect(() => {
    if (!isPlaying || !route.length || loading) {
      cancelAnimationFrame(frameRef.current);
      return;
    }

    const animateMarker = (timestamp) => {
      if (!startTimeRef.current) startTimeRef.current = timestamp;

      const currentPoint = route[positionIndex];
      const nextPoint = route[positionIndex + 1];

      if (nextPoint) {
        const speedMps = speedKmh / 3.6;
        const distance = getDistance(
          currentPoint[0],
          currentPoint[1],
          nextPoint[0],
          nextPoint[1]
        );
        const duration = (distance / Math.max(speedMps, 0.001)) * 1000;
        const progress = (timestamp - startTimeRef.current) / duration;

        if (progress < 1) {
          const newLat =
            currentPoint[0] + (nextPoint[0] - currentPoint[0]) * progress;
          const newLng =
            currentPoint[1] + (nextPoint[1] - currentPoint[1]) * progress;
          const newPosition = [newLat, newLng];
          setCurrentPosition(newPosition);
          setPath((p) =>
            !p.length
              ? [newPosition]
              : [...p.slice(0, p.length - 1), newPosition]
          );
        } else {
          startTimeRef.current = timestamp;
          setPositionIndex((prev) => prev + 1);
          setCurrentPosition(nextPoint);
          setPath((p) => [...p, nextPoint]);
        }
      } else {
        // finished the route
        if (!hasSavedCurrentRouteRef.current && !isReplayRef.current) {
          const endedAt = Date.now();
          const durationSec = Math.round(
            (endedAt - (runStartWallTimeRef.current || endedAt)) / 1000
          );
          const distM = totalDistanceMeters(route);
          const item = {
            id: endedAt,
            path: route,
            start: route[0],
            startedAt: runStartWallTimeRef.current,
            endedAt,
            duration: durationSec,
            distanceKm: +(distM / 1000).toFixed(2),
          };
          setRouteHistory((prev) => [item, ...prev].slice(0, 5));
          hasSavedCurrentRouteRef.current = true;
        }
        setIsPlaying(false);
        cancelAnimationFrame(frameRef.current);
      }

      frameRef.current = requestAnimationFrame(animateMarker);
    };

    frameRef.current = requestAnimationFrame(animateMarker);
    return () => cancelAnimationFrame(frameRef.current);
  }, [isPlaying, positionIndex, route, loading, speedKmh]);

  // controls
  const handlePlayPause = () => {
    if (!route || !route.length) return;
    // if at end, restart
    if (!isPlaying && positionIndex >= route.length - 1) {
      setPositionIndex(0);
      setPath([route[0]]);
      setCurrentPosition(route[0]);
      startTimeRef.current = null;
      runStartWallTimeRef.current = Date.now();
    }
    // if starting fresh after pause without start time, set wall clock now
    if (!isPlaying && !runStartWallTimeRef.current) {
      runStartWallTimeRef.current = Date.now();
    }
    setIsPlaying((p) => !p);
  };

  const handleReset = () => {
    setIsPlaying(false);
    setPositionIndex(0);
    if (route?.[0]) {
      setCurrentPosition(route[0]);
      setPath([route[0]]);
      startTimeRef.current = null;
      runStartWallTimeRef.current = Date.now();
    }
  };

  const clearHistory = () => {
    setRouteHistory([]);
    setSelectedHistoryIndex(null);
    setSelectedHistoryRoute(null);
  };

  const handleHistorySelect = (idx) => {
    setSelectedHistoryIndex(idx);
    const item = routeHistory[idx];
    if (!item) return;

    // mark replay so we don't save again
    isReplayRef.current = true;
    hasSavedCurrentRouteRef.current = true;

    setRoute(item.path);
    setCurrentPosition(item.path[0]);
    setPath([item.path[0]]);
    setPositionIndex(0);
    setIsPlaying(false);
    startTimeRef.current = null;

    setSelectedHistoryRoute(item.path);
  };

  // approx elapsed sim-time for current route (based on speed & path progressed)
  let elapsedSimSec = 0;
  if (route.length > 1) {
    let dist = 0;
    for (let i = 0; i < positionIndex; i++) {
      dist += getDistance(
        route[i][0],
        route[i][1],
        route[i + 1][0],
        route[i + 1][1]
      );
    }
    elapsedSimSec = dist / Math.max(speedKmh / 3.6, 0.001);
  }

  return (
    <div className="app-layout">
      {/* MAP */}
      <div className="map-container">
        <MapContainer
          center={currentPosition || DEFAULT_CENTER}
          zoom={16}
          scrollWheelZoom
          style={{ height: "100%", width: "100%" }}
        >
          <TileLayer
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution="&copy; OpenStreetMap contributors"
          />
          {currentPosition && <VehicleMarker position={currentPosition} />}

          {route?.length > 0 && (
            <>
              <Polyline
                positions={route}
                color="#007BFF"
                weight={4}
                opacity={0.7}
              />
              <FitBounds positions={route} />
            </>
          )}

          {selectedHistoryRoute && (
            <>
              <Polyline
                positions={selectedHistoryRoute}
                color="#1E90FF"
                weight={4}
                dashArray="6"
              />
              {selectedHistoryRoute.map((pos, idx) => (
                <CircleMarker
                  key={`h-${idx}`}
                  center={pos}
                  radius={3}
                  color="#1E90FF"
                  fillColor="#1E90FF"
                  fillOpacity={0.9}
                  stroke={false}
                />
              ))}
              <FitBounds positions={selectedHistoryRoute} />
            </>
          )}

          <ChangeMapView center={currentPosition || DEFAULT_CENTER} />
        </MapContainer>
      </div>

      {/* SIDEBAR */}
      <aside className="sidebar">
        <header className="sidebar-header">
          <h2>Bus Simulation</h2>
          <span className={`status ${isPlaying ? "live" : "paused"}`}>
            {isPlaying ? "Live" : "Paused"}
          </span>
        </header>

        <section className="card">
          <div className="controls-row">
            <button className="btn btn-success" onClick={handlePlayPause}>
              {isPlaying ? "❚❚ Pause" : "▶ Play"}
            </button>
            <button className="btn" onClick={handleReset}>
              Reset
            </button>
          </div>

          <div className="controls-row">
            <label className="label">Speed: {speedKmh} km/h</label>
            <input
              type="range"
              min="10"
              max="350"
              step="10"
              value={speedKmh}
              onChange={(e) => setSpeedKmh(parseInt(e.target.value, 10))}
            />
          </div>

          <div className="controls-row">
            <button className="btn btn-primary" onClick={createRandomRoute}>
              Generate New Route
            </button>
            <button className="btn btn-danger" onClick={clearHistory}>
              Clear History
            </button>
          </div>
        </section>

        <section className="card">
          <h3 className="card-title">Current Run</h3>
          <div className="kv">
            <span>Coordinate</span>
            <strong>
              {currentPosition
                ? `${currentPosition[0].toFixed(
                    5
                  )}, ${currentPosition[1].toFixed(5)}`
                : "—"}
            </strong>
          </div>
          <div className="kv">
            <span>Elapsed (sim)</span>
            <strong>{formatDuration(elapsedSimSec)}</strong>
          </div>
          <div className="kv">
            <span>Points traversed</span>
            <strong>
              {Math.min(positionIndex + 1, route.length)} / {route.length || 0}
            </strong>
          </div>
          <div className="kv">
            <span>Total distance</span>
            <strong>{(totalDistanceMeters(route) / 1000).toFixed(2)} km</strong>
          </div>
        </section>

        <section className="card">
          <h3 className="card-title">History (last 5)</h3>
          {routeHistory.length === 0 && (
            <div className="empty">No completed routes yet.</div>
          )}
          <div className="history-list">
            {routeHistory.map((h, idx) => (
              <div
                key={h.id}
                className={`history-item ${
                  idx === selectedHistoryIndex ? "active" : ""
                }`}
                onClick={() => handleHistorySelect(idx)}
              >
                <div className="history-top">
                  <strong>Route {idx + 1}</strong>
                  <button
                    className="btn btn-sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleHistorySelect(idx);
                    }}
                  >
                    Load
                  </button>
                </div>
                <div className="kv">
                  <span>Started</span>
                  <strong>{formatClock(h.startedAt)}</strong>
                </div>
                <div className="kv">
                  <span>Ended</span>
                  <strong>{formatClock(h.endedAt)}</strong>
                </div>
                <div className="kv">
                  <span>Duration</span>
                  <strong>{formatDuration(h.duration)}</strong>
                </div>
                <div className="kv">
                  <span>Points</span>
                  <strong>{h.path.length}</strong>
                </div>
                <div className="kv">
                  <span>Distance</span>
                  <strong>{h.distanceKm} km</strong>
                </div>
              </div>
            ))}
          </div>
        </section>
      </aside>
    </div>
  );
}
