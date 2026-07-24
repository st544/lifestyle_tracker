import React, { useEffect, useState } from 'react';
import { StoreProvider, useStore } from './data/StoreContext';
import { FileLoader } from './components/FileLoader';
import { CloudSyncPanel } from './components/CloudSyncPanel';
import { Dashboard } from './views/Dashboard';
import { YearCalendar } from './views/YearCalendar';
import { Trends } from './views/Trends';
import { SessionsTable } from './views/SessionsTable';
import { applyThemeVars } from './theme-vars';

type Tab = 'dashboard' | 'calendar' | 'trends' | 'sessions';

function AppShell() {
  const { store } = useStore();
  const [tab, setTab] = useState<Tab>('dashboard');

  return (
    <div className="app">
      <div className="app__header">
        <h1 className="app__title">Lifestyle Tracker</h1>
        {store && <FileLoader />}
        <CloudSyncPanel />
      </div>
      {!store && <FileLoader />}
      {store && (
        <>
          <div className="tabs">
            <TabBtn active={tab === 'dashboard'} onClick={() => setTab('dashboard')}>
              Dashboard
            </TabBtn>
            <TabBtn active={tab === 'calendar'} onClick={() => setTab('calendar')}>
              Year
            </TabBtn>
            <TabBtn active={tab === 'trends'} onClick={() => setTab('trends')}>
              Trends
            </TabBtn>
            <TabBtn active={tab === 'sessions'} onClick={() => setTab('sessions')}>
              Sessions
            </TabBtn>
          </div>
          {tab === 'dashboard' && <Dashboard />}
          {tab === 'calendar' && <YearCalendar />}
          {tab === 'trends' && <Trends />}
          {tab === 'sessions' && <SessionsTable />}
        </>
      )}
    </div>
  );
}

function TabBtn({
  active, onClick, children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button className={`tab ${active ? 'tab--active' : ''}`} onClick={onClick}>
      {children}
    </button>
  );
}

export default function App() {
  useEffect(() => {
    applyThemeVars();
  }, []);
  return (
    <StoreProvider>
      <AppShell />
    </StoreProvider>
  );
}
