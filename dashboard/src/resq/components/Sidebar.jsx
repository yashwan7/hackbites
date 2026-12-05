import React from 'react';
import { 
  LayoutGrid, Users, Activity, MapPin, 
  Zap, GitMerge, FileText, Settings, 
  ChevronRight, Building2, Droplet, Pill, Cpu, Monitor
} from 'lucide-react';

export default function Sidebar({ activeTab, onSelectTab }) {
  const sections = [
    {
      heading: 'CLINICAL COMMAND',
      items: [
        { id: 'overview', label: 'Overview', icon: LayoutGrid },
        { id: 'capacity', label: 'Hospital Capacity', icon: Building2, badge: 'SURGE' },
        { id: 'bloodbank', label: 'Blood Bank Network', icon: Droplet, badge: 'HEMO' },
        { id: 'patients', label: 'Patients', icon: Users },
        { id: 'pharmacy', label: 'Pharmacy', icon: Pill, badge: 'RX' },
        { id: 'triage', label: 'Triage Queue', icon: Activity, badge: 'AUTO' },
        { id: 'map', label: 'GPS Radar', icon: MapPin },
      ]
    },
    {
      heading: 'HARDWARE & TELEMETRY',
      items: [
        { id: 'failover', label: 'Failover & TinyML', icon: Zap, badge: '500ms' },
      ]
    },
    {
      heading: 'INTELLIGENCE & AUDIT',
      items: [
        { id: 'timeline', label: 'Golden Hour & Audit', icon: GitMerge, badge: 'HANDOFF' },
        { id: 'reports', label: 'AI Reports', icon: FileText, badge: 'LLM' },
        { id: 'settings', label: 'Settings & Lab', icon: Settings },
      ]
    }
  ];

  return (
    <aside className="w-64 bg-gradient-to-b from-[#06090f] via-[#0a0f18] to-[#0f1623] text-slate-100 flex flex-col justify-between p-4 shrink-0 min-h-screen max-h-screen overflow-y-auto sticky top-0 select-none shadow-2xl border-r border-slate-800/80">
      
      {/* Top Profile / Brand */}
      <div>
        <div className="flex items-center gap-3 mb-6 px-3 py-2.5 bg-white/[0.04] backdrop-blur-md rounded-2xl border border-white/10">
          <div className="relative">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-teal-400 to-blue-600 flex items-center justify-center font-bold text-white shadow-inner">
              <span className="text-xs font-mono font-black tracking-wider text-white">KZ</span>
            </div>
            <span className="w-2.5 h-2.5 bg-emerald-400 rounded-full absolute -bottom-0.5 -right-0.5 shadow-[0_0_8px_rgba(52,211,153,0.8)] border border-[#06090f]" />
          </div>
          <div>
            <h1 className="text-xs font-black text-white m-0 tracking-widest uppercase font-mono">KSHITIJ EMR</h1>
            <p className="text-[10px] text-slate-400 m-0 font-mono tracking-tight font-medium">OBSIDIAN BIO-CAPSULE OS</p>
          </div>
        </div>

        {/* Grouped Menu Navigation */}
        <nav className="space-y-4">
          {sections.map((sec, secIdx) => (
            <div key={secIdx} className="space-y-1">
              <div className="px-3 text-[10px] font-mono tracking-wider text-slate-500 font-semibold uppercase">
                {sec.heading}
              </div>

              {sec.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;

                return (
                  <button
                    key={item.id}
                    onClick={() => onSelectTab(item.id)}
                    className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl text-xs font-medium transition-all text-left border ${
                      isActive
                        ? 'bg-gradient-to-r from-slate-800 via-blue-600/85 to-cyan-600/75 text-white font-bold border-cyan-400/35 shadow-[0_6px_18px_rgba(37,99,235,0.28)]'
                        : 'text-slate-300 border-transparent hover:text-white hover:bg-white/[0.06] hover:border-white/10'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <Icon className={`w-4 h-4 shrink-0 transition-transform ${isActive ? 'text-white scale-105' : 'text-slate-400'}`} />
                      <span className="truncate">{item.label}</span>
                    </div>

                    {item.badge && (
                      <span className={`text-[9px] font-mono px-2 py-0.5 rounded-lg shrink-0 font-bold ${
                        isActive 
                          ? 'bg-white/20 text-white' 
                          : 'bg-white/[0.07] text-slate-300'
                      }`}>
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
      </div>

      {/* Console Switcher + Bottom Officer Card */}
      <div className="space-y-2.5 mt-4">
        <div className="px-3 text-[10px] font-mono tracking-wider text-slate-500 font-semibold uppercase">
          SWITCH CONSOLE
        </div>
        <div className="space-y-1">
          <a
            href="/?console=triarch"
            className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium bg-white/[0.05] text-slate-100 hover:bg-white/10 transition-all border border-white/10"
          >
            <span className="flex items-center gap-2.5">
              <Cpu className="w-3.5 h-3.5 text-teal-400" />
              <span>TRIARCH Command</span>
            </span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-teal-400/20 text-teal-300 font-bold">LIVE</span>
          </a>
          <div className="grid grid-cols-2 gap-1.5">
            <a
              href="/?classic=1"
              className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-medium text-slate-300 hover:text-white hover:bg-white/[0.08] transition-all border border-white/10"
            >
              <Building2 className="w-3 h-3" />
              <span>Classic</span>
            </a>
            <a
              href="/kiosk"
              className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-medium text-slate-300 hover:text-white hover:bg-white/[0.08] transition-all border border-white/10"
            >
              <Monitor className="w-3 h-3" />
              <span>Kiosk</span>
            </a>
          </div>
        </div>

        <div
          onClick={() => onSelectTab('settings')}
          className="p-3 bg-white/[0.04] backdrop-blur-md rounded-2xl flex items-center justify-between cursor-pointer hover:bg-white/[0.08] transition-all border border-white/10"
        >
          <div className="flex items-center gap-3">
            <div className="relative">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-teal-400 to-blue-600 flex items-center justify-center text-[10px] font-mono font-black text-white shadow-sm">
                FST
              </div>
              <span className="w-2 h-2 bg-emerald-400 rounded-full absolute -bottom-0.5 -right-0.5 shadow-[0_0_6px_rgba(52,211,153,0.8)] border border-[#06090f]" />
            </div>
            <div>
              <div className="text-xs font-bold text-white leading-tight font-mono">Forward Surg Team</div>
              <div className="text-[10px] text-slate-400 leading-tight font-mono">TRIARCH + REsq-mesh</div>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-slate-400" />
        </div>
      </div>

    </aside>
  );
}
