import { useState, useEffect, useRef, useCallback, useMemo } from 'react';

const PULSE_CONFIG = {
  MIN_BPM: 58,
  MAX_BPM: 108,
  TARGET_BASELINE: 78,
  SWEET_SPOT_MIN: 70,
  SWEET_SPOT_MAX: 89,
  UPDATE_INTERVAL_MS: 1000,
};

const FORCE_CONFIG = {
  MIN_FORCE_N: 1200,
  MAX_FORCE_N: 2400,
  TARGET_BASELINE: 1800,
  UPDATE_INTERVAL_MS: 1000,
};

function calculateNextPulse(currentBpm) {
  const { MIN_BPM, MAX_BPM, TARGET_BASELINE, SWEET_SPOT_MIN, SWEET_SPOT_MAX } = PULSE_CONFIG;
  const randMag = Math.random();
  const stepMagnitude = randMag < 0.65 ? 1 + Math.random() * 1.2 : randMag < 0.9 ? 2 + Math.random() * 1.2 : 3 + Math.random() * 1.5;

  let pullUp = 0.5;
  if (currentBpm > 98) pullUp = 0.12;
  else if (currentBpm > SWEET_SPOT_MAX) pullUp = 0.28;
  else if (currentBpm < 62) pullUp = 0.88;
  else if (currentBpm < SWEET_SPOT_MIN) pullUp = 0.72;
  else if (currentBpm > TARGET_BASELINE + 4) pullUp = 0.42;
  else if (currentBpm < TARGET_BASELINE - 4) pullUp = 0.58;

  const direction = Math.random() < pullUp ? 1 : -1;
  return Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(currentBpm + direction * stepMagnitude)));
}

function calculateNextBedForce(currentForce) {
  const { MIN_FORCE_N, MAX_FORCE_N } = FORCE_CONFIG;
  const randMag = Math.random();
  const delta = randMag < 0.75 ? 4 + Math.random() * 12 : randMag < 0.95 ? 18 + Math.random() * 24 : 45 + Math.random() * 40;
  let pullUp = 0.5;
  if (currentForce > 2150) pullUp = 0.18;
  else if (currentForce > 1950) pullUp = 0.35;
  else if (currentForce < 1450) pullUp = 0.82;
  else if (currentForce < 1650) pullUp = 0.65;

  const direction = Math.random() < pullUp ? 1 : -1;
  return Math.min(MAX_FORCE_N, Math.max(MIN_FORCE_N, Math.round(currentForce + direction * delta)));
}

/**
 * Unified Telemetry Hook:
 * Connects to TRIARCH/REsq-mesh gateway (/api/sensors/latest, /api/station, /api/connectivity)
 * and keeps live telemetry responsive locally when hardware streams are offline.
 */
export function useMqttTelemetry(options = {}) {
  const topic = options.topic || 'triarch/gateway/telemetry';
  const enableMock = options.enableMock !== undefined ? options.enableMock : true;

  const [pulseVal, setPulseVal] = useState(76);
  const [pulseHistory, setPulseHistory] = useState([74, 75, 76, 75, 77, 76, 78, 77, 76, 76, 75, 77]);
  const [forceVal, setForceVal] = useState(1820);
  const [hubOnline, setHubOnline] = useState(true);
  const [location, setLocation] = useState({ lat: '12.92727', lng: '77.52622' });
  const [connectionStatus, setConnectionStatus] = useState(enableMock ? 'SIMULATED LOCAL STREAM' : 'CONNECTING');
  const [packetCount, setPacketCount] = useState(0);
  const [lastUpdated, setLastUpdated] = useState(() => new Date().toLocaleTimeString());
  const [triarchStation, setTriarchStation] = useState(null);

  const [nxpTelemetry, setNxpTelemetry] = useState({
    source: 'NXP_FRDM_MCXN236',
    bank: 0,
    updateState: 'NORMAL_RUN',
    hwOk: true,
    rawHex: 'A5 01 03 00 00 00 00 45 CA',
    baudRate: 115200,
    frequency: '1.0 Hz (1000ms loop)',
    mcu: 'Dual ARM Cortex-M33 @ 150 MHz',
    tflmModel: 'INT8 Network Anomaly Predictor',
    isHardwareLive: false,
    lastPktTime: new Date().toLocaleTimeString(),
  });

  const [networkLatency, setNetworkLatency] = useState({
    portA_rtt: 24.5,
    portB_rtt: 42.1,
    portA_jitter: 1.8,
    portB_jitter: 2.4,
    portAHistory: [22.4, 24.8, 26.1, 24.0, 22.8, 25.4, 27.2, 23.9, 24.5, 25.1],
    portBHistory: [41.5, 43.2, 45.0, 39.8, 42.1, 44.7, 46.2, 41.0, 42.8, 43.5],
  });

  const currentPulseRef = useRef(76);
  const currentForceRef = useRef(1820);
  const hasRealHardwareRef = useRef(false);

  const tickPulseSimulation = useCallback(() => {
    if (hasRealHardwareRef.current) return;
    const nextPulse = calculateNextPulse(currentPulseRef.current);
    currentPulseRef.current = nextPulse;
    setPulseVal(nextPulse);
    setPulseHistory((prev) => [...prev.slice(-24), nextPulse]);
    setPacketCount((prev) => prev + 1);
    setLastUpdated(new Date().toLocaleTimeString());
  }, []);

  const tickForceSimulation = useCallback(() => {
    if (hasRealHardwareRef.current) return;
    const nextForce = calculateNextBedForce(currentForceRef.current);
    currentForceRef.current = nextForce;
    setForceVal(nextForce);
    setLastUpdated(new Date().toLocaleTimeString());
  }, []);

  // Poll TRIARCH real gateway sensors + station + NXP connectivity every 3s
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const [senRes, stRes, connRes] = await Promise.all([
          fetch('/api/sensors/latest').then((r) => (r.ok ? r.json() : null)).catch(() => null),
          fetch('/api/station').then((r) => (r.ok ? r.json() : null)).catch(() => null),
          fetch('/api/connectivity').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        ]);
        if (!alive) return;
        if (stRes) {
          setTriarchStation(stRes);
          if (stRes.gps?.valid && stRes.gps.lat != null && stRes.gps.lng != null) {
            setLocation({ lat: String(stRes.gps.lat.toFixed(4)), lng: String(stRes.gps.lng.toFixed(4)) });
          }
        }
        if (connRes?.nxp?.heartbeat) {
          const hb = connRes.nxp.heartbeat;
          if (hb.status === 'reporting') {
            setNxpTelemetry((prev) => ({
              ...prev,
              updateState: hb.state || 'HEARTBEAT_OK',
              hwOk: Boolean(hb.ok ?? true),
              isHardwareLive: true,
              lastPktTime: new Date().toLocaleTimeString(),
            }));
          }
        }
        const payload = senRes?.payload || senRes;
        if (payload && (payload.pulse_bpm || payload.pulse_val)) {
          hasRealHardwareRef.current = true;
          const p = Number(payload.pulse_bpm ?? payload.pulse_val);
          if (!Number.isNaN(p)) {
            currentPulseRef.current = p;
            setPulseVal(p);
            setPulseHistory((prev) => [...prev.slice(-24), p]);
            setConnectionStatus('CONNECTED (HARDWARE)');
          }
        }
      } catch {
        // Keep responsive local telemetry stream
      }
    };
    poll();
    const id = setInterval(poll, 3000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (!enableMock) return;
    tickPulseSimulation();
    const t = setInterval(tickPulseSimulation, PULSE_CONFIG.UPDATE_INTERVAL_MS);
    return () => clearInterval(t);
  }, [enableMock, tickPulseSimulation]);

  useEffect(() => {
    if (!enableMock) return;
    tickForceSimulation();
    const t = setInterval(tickForceSimulation, FORCE_CONFIG.UPDATE_INTERVAL_MS);
    return () => clearInterval(t);
  }, [enableMock, tickForceSimulation]);

  useEffect(() => {
    if (!enableMock) return;
    const t = setInterval(() => {
      const nextA = parseFloat((20.0 + Math.random() * 15.0).toFixed(1));
      const nextB = parseFloat((35.0 + Math.random() * 15.0).toFixed(1));
      const jitterA = parseFloat((1.0 + Math.random() * 2.5).toFixed(1));
      const jitterB = parseFloat((1.0 + Math.random() * 2.5).toFixed(1));
      setNetworkLatency((prev) => ({
        portA_rtt: nextA,
        portB_rtt: nextB,
        portA_jitter: jitterA,
        portB_jitter: jitterB,
        portAHistory: [...prev.portAHistory.slice(-19), nextA],
        portBHistory: [...prev.portBHistory.slice(-19), nextB],
      }));
    }, 500);
    return () => clearInterval(t);
  }, [enableMock]);

  const telemetry = useMemo(() => ({
    pulse_val: pulseVal,
    pulse_bpm: pulseVal,
    force_n: forceVal,
    hub_online: hubOnline,
    lat: location.lat,
    lng: location.lng,
  }), [pulseVal, forceVal, hubOnline, location.lat, location.lng]);

  const injectSamplePacket = useCallback((override = {}) => {
    if (override.pulse_val !== undefined) {
      setPulseVal(override.pulse_val);
      currentPulseRef.current = override.pulse_val;
    } else tickPulseSimulation();
    if (override.force_n !== undefined) {
      setForceVal(override.force_n);
      currentForceRef.current = override.force_n;
    } else tickForceSimulation();
    if (override.hub_online !== undefined) setHubOnline(override.hub_online);
  }, [tickPulseSimulation, tickForceSimulation]);

  return {
    telemetry,
    pulseVal,
    forceVal,
    nxpTelemetry,
    triarchStation,
    connectionStatus,
    packetCount,
    lastUpdated,
    pulseHistory,
    portA_rtt: networkLatency.portA_rtt,
    portB_rtt: networkLatency.portB_rtt,
    portA_jitter: networkLatency.portA_jitter,
    portB_jitter: networkLatency.portB_jitter,
    networkLatency,
    brokerUrl: 'gateway://local-triarch',
    topic,
    injectSamplePacket,
    generateMockTick: tickPulseSimulation,
  };
}
