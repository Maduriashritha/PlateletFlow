import React from 'react';
import { useNavigate } from 'react-router-dom';
import { usePlateletFlow } from '../context/PlateletFlowContext';
import GuidedDemoBar from '../components/GuidedDemoBar';
import ControlsBar from '../components/ControlsBar';
import VerdictTelemetry from '../components/VerdictTelemetry';
import BloodGroupFilterBar from '../components/BloodGroupFilterBar';
import InventoryPanel from '../components/InventoryPanel';
import HyderabadRouteMap from '../components/HyderabadRouteMap';
import OpenAgenticWebRuntime from '../components/OpenAgenticWebRuntime';

export default function CommandCenterPage() {
  const navigate = useNavigate();
  const {
    hospitals,
    presets,
    units,
    dataSourceMode,
    selectedBloodGroup,
    setSelectedBloodGroup,
    handleSaveUnit,
    handleDeleteUnit,
    handleResetReseedDb,
    selectedPresetId,
    handleSelectPreset,
    originId,
    destinationId,
    handleChangeOrigin,
    handleChangeDestination,
    handleSwapHospitals,
    userLocation,
    userRoutes,
    requestUserLocation,
    detectingLocation,
    locationNotice,
    confirmedEmergency,
    handleToggleEmergency,
    riskCeiling,
    setRiskCeiling,
    rateMultiplier,
    setRateMultiplier,
    updateEditableParam,
    primaryOsrmRoute,
    rerouteOsrmRoute,
    loadingOsrm,
    evaluation,
    loadingEval,
    activeDemoStep,
    setActiveDemoStep,
    applyPresetById,
    handleApproveDispatch,
    handleApproveReroute,
    handleKeepInPlace,
    handleSubmitOverride,
    launchDispatch,
    lastActionNotice,
  } = usePlateletFlow();

  const onSelectDemoStep = (stepNum) => {
    setActiveDemoStep(stepNum);
    if (stepNum === 1) {
      applyPresetById('proof_trauma_keep');
    } else if (stepNum === 2) {
      applyPresetById('emergency_override');
    } else if (stepNum === 3) {
      launchDispatch();
      navigate('/dispatch');
    }
  };

  const onApproveAndGo = async () => {
    await handleApproveDispatch();
    navigate('/dispatch');
  };

  const onRerouteAndGo = async () => {
    await handleApproveReroute();
    navigate('/dispatch');
  };

  const onOverrideAndMaybeGo = async (overrideType, reason) => {
    const shouldNavigate = await handleSubmitOverride(overrideType, reason);
    if (shouldNavigate) {
      navigate('/dispatch');
    }
  };

  return (
    <div className="space-y-4">
      <GuidedDemoBar activeStep={activeDemoStep} onSelectStep={onSelectDemoStep} />

      {/* When Manual Entry mode is active, bring Inventory Input Panel right up for immediate what-if editing */}
      {dataSourceMode === 'manual' && (
        <>
          <BloodGroupFilterBar
            selectedBloodGroup={selectedBloodGroup}
            onSelectBloodGroup={setSelectedBloodGroup}
            units={units}
          />
          <InventoryPanel
            hospitals={hospitals}
            units={units}
            selectedBloodGroup={selectedBloodGroup}
            dataSourceMode={dataSourceMode}
            onSaveUnit={handleSaveUnit}
            onDeleteUnit={handleDeleteUnit}
            onResetReseedDb={handleResetReseedDb}
          />
        </>
      )}

      <VerdictTelemetry
        evaluation={evaluation}
        primaryOsrmRoute={primaryOsrmRoute}
        onApproveDispatch={onApproveAndGo}
        onApproveReroute={onRerouteAndGo}
        onKeepInPlace={handleKeepInPlace}
        onSubmitOverride={onOverrideAndMaybeGo}
        lastActionNotice={lastActionNotice}
      />

      <ControlsBar
        hospitals={hospitals}
        presets={presets}
        selectedPresetId={selectedPresetId}
        onSelectPreset={handleSelectPreset}
        originId={originId}
        destinationId={destinationId}
        onChangeOrigin={handleChangeOrigin}
        onChangeDestination={handleChangeDestination}
        onSwapHospitals={handleSwapHospitals}
        onUseMyLocation={requestUserLocation}
        userLocation={userLocation}
        detectingLocation={detectingLocation}
        locationNotice={locationNotice}
        confirmedEmergency={confirmedEmergency}
        onToggleEmergency={handleToggleEmergency}
        riskCeiling={riskCeiling}
        onChangeRiskCeiling={setRiskCeiling}
        rateMultiplier={rateMultiplier}
        onChangeRateMultiplier={setRateMultiplier}
        evaluation={evaluation}
        onUpdateEditableParam={updateEditableParam}
        loadingEval={loadingEval}
      />

      {/* Blood Group Filter Bar above Map & Inventory Table (in Live Database mode) */}
      {dataSourceMode !== 'manual' && (
        <BloodGroupFilterBar
          selectedBloodGroup={selectedBloodGroup}
          onSelectBloodGroup={setSelectedBloodGroup}
          units={units}
        />
      )}

      {/* Interactive Real Hyderabad Map (OSRM Static Decision Polylines + Compatible Donor Highlights + Live GPS Pin) */}
      <HyderabadRouteMap
        hospitals={hospitals}
        originId={originId}
        destinationId={destinationId}
        evaluation={evaluation}
        primaryOsrmRoute={primaryOsrmRoute}
        rerouteOsrmRoute={rerouteOsrmRoute}
        loadingOsrm={loadingOsrm}
        userLocation={userLocation}
        userRoutes={userRoutes}
        detectingLocation={detectingLocation}
        onUseMyLocation={requestUserLocation}
        onSelectOrigin={handleChangeOrigin}
        onSelectDestination={handleChangeDestination}
        selectedBloodGroup={selectedBloodGroup}
        heightClass="h-[380px]"
      />

      {/* Full Inventory Ledger Table (also accessible in Live Database mode below map) */}
      {dataSourceMode !== 'manual' && (
        <InventoryPanel
          hospitals={hospitals}
          units={units}
          selectedBloodGroup={selectedBloodGroup}
          dataSourceMode={dataSourceMode}
          onSaveUnit={handleSaveUnit}
          onDeleteUnit={handleDeleteUnit}
          onResetReseedDb={handleResetReseedDb}
        />
      )}

      {/* Open Agentic Web (WWAW 0.3) Live Browser Runtime — Mounted inline on / for instant judge & conformance access */}
      <section
        id="oaw-assistant-section"
        aria-label="Open Agentic Web Browser Runtime"
        className="scroll-mt-32 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-[#0F172A] px-5 py-3 text-white">
          <div>
            <h3 className="text-sm font-extrabold tracking-tight text-white">
              PlateletFlow Open Agentic Web Assistant (WWAW 0.3)
            </h3>
            <p className="text-[11px] text-slate-300">
              5 specialised agents · 11 validated tools · Cross-network partner discovery · Shared Gemini AI (no key required; optional BYOK)
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/agents')}
            className="rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-[11px] font-bold text-cyan-200 transition hover:bg-cyan-500/25"
          >
            Open Full Agent Control Center →
          </button>
        </div>
        <div className="min-h-[540px]">
          <OpenAgenticWebRuntime />
        </div>
      </section>
    </div>
  );
}
