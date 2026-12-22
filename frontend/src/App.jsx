import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { PlateletFlowProvider } from './context/PlateletFlowContext';
import AppShell from './components/AppShell';
import CommandCenterPage from './pages/CommandCenterPage';
import AgentControlCenterPage from './pages/AgentControlCenterPage';
import ForecastExpiryPage from './pages/ForecastExpiryPage';
import TransfersPage from './pages/TransfersPage';
import AnalyticsPage from './pages/AnalyticsPage';
import NetworkScannerPage from './pages/NetworkScannerPage';
import DispatchPage from './pages/DispatchPage';
import ScenarioLabPage from './pages/ScenarioLabPage';
import AuditPage from './pages/AuditPage';

export default function App() {
  return (
    <BrowserRouter>
      <PlateletFlowProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<CommandCenterPage />} />
            <Route path="/agents" element={<AgentControlCenterPage />} />
            <Route path="/forecast" element={<ForecastExpiryPage />} />
            <Route path="/transfers" element={<TransfersPage />} />
            <Route path="/analytics" element={<AnalyticsPage />} />
            <Route path="/network" element={<NetworkScannerPage />} />
            <Route path="/dispatch" element={<DispatchPage />} />
            <Route path="/scenario-lab" element={<ScenarioLabPage />} />
            <Route path="/audit" element={<AuditPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </PlateletFlowProvider>
    </BrowserRouter>
  );
}
