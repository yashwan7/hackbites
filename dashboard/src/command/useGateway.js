import { useCallback, useEffect, useRef, useState } from "react";
import { api, demo, optional, wsUrl } from "./api";

const REFRESH_ON = ["TELEMETRY_TICK", "SOS_TRIGGERED", "BREATHENET_ALERT", "LEDGER_UPDATE", "CARBON_UPDATE"];
const RESOURCE_ON = ["SOS_TRIGGERED", "DISPATCH_UPDATE", "BLOODBANK_UPDATE", "CAPACITY_UPDATE", "RESOURCE_UPDATE"];

/**
 * Keeps one consistent picture of the gateway: polling as the baseline, WebSocket
 * events to refresh sooner, exponential reconnect, and a "lost" flag that freezes
 * actions while the last snapshot stays visible.
 */
export function useGateway() {
  const [overview, setOverview] = useState(null);
  const [station, setStation] = useState(null);
  const [resources, setResources] = useState(null);
  const [continuity, setContinuity] = useState(null);
  const [lost, setLost] = useState(false);
  const [socket, setSocket] = useState("connecting");
  const [updatedAt, setUpdatedAt] = useState(null);
  const seq = useRef(0);
  const rseq = useRef(0);

  const refresh = useCallback(async () => {
    const n = ++seq.current;
    try {
      const [o, s] = await Promise.all([api("overview", undefined, { timeout: 6000 }), api("station", undefined, { timeout: 5000 })]);
      if (n !== seq.current) return;
      setOverview(o);
      setStation({ ...s, offset: s.server_time - Date.now() / 1000 });
      setLost(false);
      setUpdatedAt(Date.now());
    } catch {
      if (n === seq.current) setLost(true);
    }
    if (!demo) {
      const c = await optional("continuity", 3000);
      if (n === seq.current) setContinuity(c);
    }
  }, []);

  const refreshResources = useCallback(async () => {
    const n = ++rseq.current;
    try {
      const r = await api("resources", undefined, { timeout: 6000 });
      if (n === rseq.current) setResources(r);
    } catch {
      /* keep the last directory; the gateway banner reports loss */
    }
  }, []);

  useEffect(() => {
    let alive = true;
    let ws;
    let retry;
    let attempt = 0;
    let lastResource = 0;

    const poll = async () => {
      if (demo) {
        try {
          await api("demo/tick", {}, { timeout: 5000 });
        } catch {
          /* the refresh below reports a lost gateway */
        }
      }
      if (!alive) return;
      await refresh();
      if (Date.now() - lastResource > 9000) {
        lastResource = Date.now();
        refreshResources();
      }
    };
    poll();
    refreshResources();
    const timer = setInterval(poll, 5000);

    const connect = () => {
      if (!alive) return;
      setSocket("connecting");
      try {
        ws = new WebSocket(wsUrl());
      } catch {
        schedule();
        return;
      }
      ws.onopen = () => {
        attempt = 0;
        setSocket("open");
      };
      ws.onmessage = (e) => {
        let type = "";
        try {
          type = JSON.parse(e.data).type || "";
        } catch {
          type = String(e.data);
        }
        if (REFRESH_ON.some((t) => type.includes(t))) refresh();
        if (RESOURCE_ON.some((t) => type.includes(t))) {
          lastResource = Date.now();
          refreshResources();
        }
      };
      ws.onclose = () => {
        setSocket("closed");
        schedule();
      };
      ws.onerror = () => ws.close();
    };
    const schedule = () => {
      if (!alive) return;
      const wait = Math.min(15000, 1000 * 2 ** attempt++);
      retry = setTimeout(connect, wait);
    };
    connect();

    return () => {
      alive = false;
      clearInterval(timer);
      clearTimeout(retry);
      seq.current++;
      rseq.current++;
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [refresh, refreshResources]);

  const reload = useCallback(async () => {
    await Promise.all([refresh(), refreshResources()]);
  }, [refresh, refreshResources]);

  return { overview, station, resources, continuity, lost, socket, updatedAt, reload };
}
