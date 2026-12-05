import React, { useState, useEffect, useRef } from 'react';
import Sidebar from './components/Sidebar';
import NetworkBar from './components/NetworkBar';
import ClinicalOverview from './components/ClinicalOverview';
import PatientsRegistry from './components/PatientsRegistry';
import HarmRankedQueue from './components/HarmRankedQueue';
import TriageMap from './components/TriageMap';
import SyncConflictTimeline from './components/SyncConflictTimeline';
import PatientDetailModal from './components/PatientDetailModal';
import AIReports from './components/AIReports';
import SettingsView from './components/SettingsView';
import HospitalCapacity from './components/HospitalCapacity';
import BloodBankNetwork from './components/BloodBankNetwork';
import FailoverTinyMLView from './components/FailoverTinyMLView';
import PharmacyNetwork from './components/PharmacyNetwork';
import { 
  ShieldAlert, RefreshCw, 
  Sparkles, Cpu
} from 'lucide-react';
import { DEFAULT_PATIENTS_FIXTURE, DEFAULT_TIMELINE_FIXTURE } from './data/clinicalFixtures';
import { getSarvamDispatch } from './data/sarvamIndicData';
import './resq.css';

const API_BASE = '/api';

export default function ResqApp() {
  const [networkStatus, setNetworkStatus] = useState(null);
  const [patients, setPatients] = useState(DEFAULT_PATIENTS_FIXTURE);
  const [selectedPatientId, setSelectedPatientId] = useState('PT-101');
  const [selectedPatientDetail, setSelectedPatientDetail] = useState(null);
  const [incidentTimeline, setIncidentTimeline] = useState(DEFAULT_TIMELINE_FIXTURE);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState('overview');
  const [capacityData, setCapacityData] = useState(null);
  const [bloodBankData, setBloodBankData] = useState(null);
  const wsRef = useRef(null);

  const fetchAllData = async () => {
    try {
      const [resNet, resPat, resTime, resCap, resBlood] = await Promise.all([
        fetch(`${API_BASE}/network-state`).then(r => r.json()).catch(() => null),
        fetch(`${API_BASE}/patients`).then(r => r.json()).catch(() => null),
        fetch(`${API_BASE}/timeline`).then(r => r.json()).catch(() => null),
        fetch(`${API_BASE}/hospital-capacity`).then(r => r.json()).catch(() => null),
        fetch(`${API_BASE}/bloodbank`).then(r => r.json()).catch(() => null)
      ]);
      if (resNet) setNetworkStatus(resNet);
      if (Array.isArray(resPat) && resPat.length > 0) {
        setPatients(resPat);
      } else {
        setPatients(prev => prev.length > 0 ? prev : DEFAULT_PATIENTS_FIXTURE);
      }

      if (Array.isArray(resTime) && resTime.length > 0) {
        setIncidentTimeline(resTime);
      } else {
        setIncidentTimeline(prev => prev.length > 0 ? prev : DEFAULT_TIMELINE_FIXTURE);
      }

      if (resCap) setCapacityData(resCap);
      if (resBlood) setBloodBankData(resBlood);

      if (resPat && resPat.length > 0 && !selectedPatientId) {
        setSelectedPatientId(resPat[0].capsule.patient_id);
      }
    } catch (err) {
      console.warn('Fetch warning, retaining clinical fixtures:', err);
    }
  };

  const fetchPatientDetail = async (patientId) => {
    try {
      const res = await fetch(`${API_BASE}/patients/${patientId}`);
      if (res.ok) {
        const data = await res.json();
        setSelectedPatientDetail(data);
      }
    } catch (err) {
      console.error('Detail fetch error:', err);
    }
  };

  useEffect(() => {
    fetchAllData();
    const interval = setInterval(fetchAllData, 3000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (selectedPatientId) {
      fetchPatientDetail(selectedPatientId);
    }
  }, [selectedPatientId]);

  // WebSocket Connection
  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;

    const connectWs = () => {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'NETWORK_TICK') {
            setNetworkStatus(msg.payload);
          } else if (msg.type === 'CAPSULE_UPDATE') {
            fetchAllData();
          } else if (msg.type === 'CAPACITY_UPDATE') {
            setCapacityData(msg.payload);
          } else if (msg.type === 'BLOODBANK_UPDATE') {
            setBloodBankData(msg.payload);
          } else if (msg.type === 'INIT_STATE') {
            if (msg.payload && msg.payload.capacity) {
              setCapacityData(msg.payload.capacity);
            }
            if (msg.payload && msg.payload.bloodbank) {
              setBloodBankData(msg.payload.bloodbank);
            }
          }
        } catch (e) {
          console.error(e);
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        setTimeout(connectWs, 2000);
      };
    };

    connectWs();
    return () => {
      if (wsRef.current) wsRef.current.close();
    };
  }, []);

  const handleSelectPatient = (id, openModal = true) => {
    setSelectedPatientId(id);
    fetchPatientDetail(id);
    if (openModal) {
      setIsDetailOpen(true);
    }
  };

  const handleSimulateNetwork = async (scenario) => {
    const res = await fetch(`${API_BASE}/network-state/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario })
    });
    if (res.ok) {
      const data = await res.json();
      setNetworkStatus(data);
    }
  };

  const handleSimulateTamperedCapsule = async () => {
    await fetch(`${API_BASE}/capsule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        patient_id: selectedPatientId || 'PT-309',
        patient_name: 'Corrupt Relay Test',
        time_to_help: 0.8,
        vitals: { heart_rate: 122, spo2: 91, systolic_bp: 96, diastolic_bp: 64, respiratory_rate: 24, fall_detected: false },
        hmac_signature: 'tampered_signature_0000',
        verification_status: 'TAMPERED',
        sequence_id: Math.floor(Math.random() * 1000)
      })
    });
    fetchAllData();
  };

  const handleFetchTimelineNarrative = async (patientId, lang = 'en') => {
    try {
      const url = lang === 'en'
        ? `${API_BASE}/timeline/summary/${patientId}`
        : `${API_BASE}/timeline/summary/${patientId}/translated?lang=${lang}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        return lang === 'en' ? data.timeline_summary : data.translated;
      }
    } catch {
      // Backend unreachable or offline
    }
    // Sovereign Sarvam fallback for Vercel / offline demo
    const fallback = getSarvamDispatch(patientId, lang);
    return `${fallback.title}\n\n${fallback.summary}\n\n${fallback.action_steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`;
  };

  const handleTriggerOfflineSync = async () => {
    const duplicateCapsule = {
      patient_id: "PT-101",
      patient_name: "Sgt. Marcus Vance",
      time_to_help: 0.4,
      vitals: { heart_rate: 135, spo2: 87, systolic_bp: 90, diastolic_bp: 60, respiratory_rate: 30, fall_detected: true },
      medications: [
        {
          medication: "Morphine",
          dose: "5mg IV",
          administered_at: "15:00",
          administered_by: "Medic Gamma",
          entry_id: `M_REPLAY_${Date.now()}`
        }
      ],
      offline_cached: true,
      sequence_id: Math.floor(Math.random() * 1000)
    };

    await fetch(`${API_BASE}/capsule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(duplicateCapsule)
    });
    fetchAllData();
  };

  const handleUpdateCapacity = async (payload) => {
    try {
      const res = await fetch(`${API_BASE}/hospital-capacity/reallocate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const data = await res.json();
        setCapacityData(data);
        return data;
      }
    } catch (err) {
      console.error('Failed to update capacity:', err);
    }
  };

  const handleBloodBankAction = async (payload) => {
    try {
      const res = await fetch(`${API_BASE}/bloodbank/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const data = await res.json();
        setBloodBankData(data);
        return data;
      }
    } catch (err) {
      console.error('Failed blood bank action:', err);
    }
  };

  return (
    <div className="rq min-h-screen bg-[#06090f] text-[#f1f5f9] flex font-sans selection:bg-blue-600 selection:text-white">
      
      {/* ================= LEFT TABLET SIDEBAR ================= */}
      <Sidebar activeTab={activeTab} onSelectTab={setActiveTab} />

      {/* ================= MAIN TABLET CONTENT AREA ================= */}
      <div className="flex-1 flex flex-col min-w-0 p-4 md:p-6 max-h-screen overflow-y-auto">
        
        {/* Top Header & Search Bar */}
        <NetworkBar 
          networkStatus={networkStatus} 
          onSimulateNetwork={handleSimulateNetwork}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          isOnline={wsConnected}
        />

        {/* Tactical Simulator Controls Bar - Neumorphic Extruded Panel */}
        <div className="mb-5 flex items-center justify-between gap-3 flex-wrap nm-flat rounded-2xl p-3 border border-white/80">
          <div className="flex items-center gap-2.5 text-xs font-semibold text-[#556455]">
            <div className="w-6 h-6 rounded-lg nm-inset flex items-center justify-center">
              <Sparkles className="w-3.5 h-3.5 text-[#2D6A4F]" />
            </div>
            <span className="text-[#1A241C] tracking-wide font-bold">TACTICAL SIMULATOR:</span>
            <span className="text-[#758475] hidden sm:inline">&bull; TRIARCH Telemetry, Golden Hour &amp; HMAC Replay</span>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap text-xs">
            <a
              href="/?console=triarch"
              className="nm-btn px-3 py-1.5 rounded-xl text-[#1d4ed8] font-bold flex items-center gap-1.5 transition-all text-xs"
            >
              <Cpu className="w-3.5 h-3.5 text-[#2563eb]" />
              <span>TRIARCH NODES</span>
            </a>

            <button
              onClick={handleSimulateTamperedCapsule}
              className="nm-alert-inset px-3 py-1.5 rounded-xl text-[#C84B31] font-bold flex items-center gap-1.5 transition-all text-xs border border-[#C84B31]/30 hover:border-[#C84B31]/60"
            >
              <ShieldAlert className="w-3.5 h-3.5 text-[#C84B31]" />
              <span>SIM TAMPERED HMAC</span>
            </button>

            <button
              onClick={handleTriggerOfflineSync}
              className="nm-btn px-3 py-1.5 rounded-xl text-[#556455] hover:text-[#1A241C] font-bold flex items-center gap-1.5 transition-all text-xs"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#2D6A4F]" />
              <span>DUPLICATE MED SYNC</span>
            </button>
          </div>
        </div>

        {/* Tab Views */}
        {activeTab === 'overview' && (
          <ClinicalOverview 
            patients={patients}
            selectedPatientId={selectedPatientId}
            onSelectPatient={handleSelectPatient}
            networkStatus={networkStatus}
            onNavigateTab={setActiveTab}
          />
        )}

        {activeTab === 'capacity' && (
          <HospitalCapacity 
            capacityData={capacityData}
            onUpdateCapacity={handleUpdateCapacity}
            onSelectPatient={(id) => handleSelectPatient(id, true)}
            patients={patients}
            onNavigateTab={setActiveTab}
            bloodBankData={bloodBankData}
          />
        )}

        {activeTab === 'bloodbank' && (
          <BloodBankNetwork 
            bloodBankData={bloodBankData}
            onBloodBankAction={handleBloodBankAction}
            patients={patients}
            onSelectPatient={handleSelectPatient}
          />
        )}

        {activeTab === 'patients' && (
          <PatientsRegistry 
            patients={patients}
            selectedPatientId={selectedPatientId}
            onSelectPatient={handleSelectPatient}
            searchQuery={searchQuery}
            onOpenChart={(id) => {
              handleSelectPatient(id);
              setIsDetailOpen(true);
            }}
          />
        )}

        {activeTab === 'pharmacy' && (
          <PharmacyNetwork 
            patients={patients}
            onSelectPatient={handleSelectPatient}
          />
        )}

        {activeTab === 'triage' && (
          <div className="h-[calc(100vh-180px)]">
            <HarmRankedQueue 
              patients={patients}
              selectedPatientId={selectedPatientId}
              onSelectPatient={handleSelectPatient}
              searchQuery={searchQuery}
            />
          </div>
        )}

        {activeTab === 'map' && (
          <div className="h-[calc(100vh-180px)] overflow-hidden rounded-2xl border border-slate-800/80">
            <TriageMap 
              patients={patients}
              selectedPatientId={selectedPatientId}
              onSelectPatient={handleSelectPatient}
            />
          </div>
        )}

        {activeTab === 'failover' && (
          <FailoverTinyMLView />
        )}

        {activeTab === 'timeline' && (
          <div className="h-[calc(100vh-180px)]">
            <SyncConflictTimeline 
              timeline={incidentTimeline}
              patients={patients}
              onTriggerOfflineSync={handleTriggerOfflineSync}
              selectedPatientId={selectedPatientId}
              onSelectPatient={handleSelectPatient}
              onFetchTimelineNarrative={handleFetchTimelineNarrative}
            />
          </div>
        )}

        {activeTab === 'reports' && (
          <AIReports 
            patients={patients}
            selectedPatientId={selectedPatientId}
            onSelectPatient={handleSelectPatient}
            onFetchTimelineNarrative={handleFetchTimelineNarrative}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView 
            networkStatus={networkStatus}
            onSimulateNetwork={handleSimulateNetwork}
          />
        )}

      </div>

      {/* ================= PATIENT DETAIL CLINICAL CHART MODAL ================= */}
      {isDetailOpen && selectedPatientDetail && (
        <PatientDetailModal 
          patient={selectedPatientDetail}
          onClose={() => setIsDetailOpen(false)}
          onReevaluateTriage={() => fetchPatientDetail(selectedPatientId)}
          onRequestBlood={(patId) => {
            setIsDetailOpen(false);
            setSelectedPatientId(patId);
            setActiveTab('bloodbank');
          }}
        />
      )}

    </div>
  );
}
