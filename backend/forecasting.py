"""Module 1: Intelligent Platelet Demand Forecasting (24h, 72h, 7d horizons).

Provides statistical demand forecasting appropriate for limited hospital datasets:
  - Compares a Simple Moving-Average Baseline against the fitted PoissonRegressor GLM
    on the identical held-out chronological fold (transparent MAE & RMSE, never fabricated).
  - Forecasts next 24h, 72h, and 7d demand per hospital with:
      * Blood-group-specific stratification (Indian blood-group distribution priors)
      * Component-type breakdown (SDP vs RDP)
      * Day-of-week & weekday/weekend seasonality from historical_demand.csv
      * 90% Poisson prediction intervals (uncertainty bounds)
      * Current available inventory, expected shortage, and recommended safety reserve
      * Historical vs. predicted daily demand chart series
  - Clearly labels synthetic/simulated training data as EXPERIMENTAL_DEMO_MODE.
  - Exposes a clean interface (`get_forecast_lambda_12h`) that feeds into `engine.py`
    without silently changing `engine.py`'s mathematical assumptions.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import numpy as np
import pandas as pd
from scipy.stats import poisson
from sklearn.metrics import mean_absolute_error, root_mean_squared_error

from engine import PlateletFlowEngine

# Empirical Indian population ABO/Rh transfusion demand shares (sum = 1.0)
BLOOD_GROUP_DEMAND_SHARES: dict[str, float] = {
    "O+": 0.34,
    "O-": 0.05,
    "A+": 0.21,
    "A-": 0.03,
    "B+": 0.26,
    "B-": 0.04,
    "AB+": 0.06,
    "AB-": 0.01,
}

COMPONENT_DEMAND_SHARES: dict[str, float] = {
    "SDP": 0.62,
    "RDP": 0.38,
}

HORIZON_MAP: dict[str, int] = {
    "24h": 24,
    "72h": 72,
    "7d": 168,
}


class DemandForecastService:
    """Statistical multi-horizon demand forecaster connected cleanly to PlateletFlowEngine."""

    def __init__(self, engine: PlateletFlowEngine) -> None:
        self.engine = engine
        self.baseline_comparison = self._compute_model_comparison()

    def _compute_model_comparison(self) -> dict[str, Any]:
        """Compare 14-shift Simple Moving Average baseline vs PoissonRegressor on identical held-out split."""
        df = self.engine.demand_df.sort_values(["window_id", "hospital_id"]).reset_index(drop=True)
        unique_windows = df["window_id"].unique()
        split_idx = int(len(unique_windows) * 0.8)
        cutoff = unique_windows[split_idx - 1]

        train_df = df[df["window_id"] <= cutoff]
        test_df = df[df["window_id"] > cutoff].copy()

        # Simple baseline: hospital-specific trailing 14-window (7-day) moving average from training end
        trailing_windows = unique_windows[max(0, split_idx - 14) : split_idx]
        recent_train = train_df[train_df["window_id"].isin(trailing_windows)]
        ma_means = recent_train.groupby("hospital_id")["demand_units"].mean().to_dict()

        y_true = test_df["demand_units"].astype(float).values
        y_pred_ma = test_df["hospital_id"].map(ma_means).fillna(0.5).values

        feature_cols = self.engine.forecaster.CATEGORICAL_FEATURES + self.engine.forecaster.NUMERIC_FEATURES
        y_pred_glm = self.engine.forecaster.pipeline.predict(test_df[feature_cols])

        ma_mae = round(float(mean_absolute_error(y_true, y_pred_ma)), 4)
        ma_rmse = round(float(root_mean_squared_error(y_true, y_pred_ma)), 4)
        glm_mae = round(float(mean_absolute_error(y_true, y_pred_glm)), 4)
        glm_rmse = round(float(root_mean_squared_error(y_true, y_pred_glm)), 4)

        improvement_pct = (
            round(((ma_rmse - glm_rmse) / ma_rmse) * 100.0, 2) if ma_rmse > 0 else 0.0
        )

        return {
            "evaluation_split": "Chronological 80/20 held-out split (last 36 days / 72 shifts)",
            "data_provenance": "EXPERIMENTAL_DEMO_MODE (180-day synthetic Hyderabad demand logs)",
            "simple_baseline": {
                "model": "7-Day Trailing Moving Average",
                "mae": ma_mae,
                "rmse": ma_rmse,
            },
            "poisson_glm": {
                "model": "Scikit-Learn PoissonRegressor (Hospital + Shift + DOW + Surgery + Trauma)",
                "mae": glm_mae,
                "rmse": glm_rmse,
            },
            "rmse_improvement_pct": improvement_pct,
        }

    def _day_of_week_multipliers(self, hospital_id: str) -> dict[int, float]:
        """Compute empirical day-of-week demand ratio for a hospital from historical logs."""
        sub = self.engine.demand_df[self.engine.demand_df["hospital_id"] == hospital_id]
        overall = float(sub["demand_units"].mean()) if len(sub) > 0 else 1.0
        if overall <= 0:
            return {d: 1.0 for d in range(7)}
        by_dow = sub.groupby("day_of_week")["demand_units"].mean().to_dict()
        # Shrink lightly toward 1.0 to avoid overfitting limited data
        return {
            d: round(0.75 * (float(by_dow.get(d, overall)) / overall) + 0.25 * 1.0, 3)
            for d in range(7)
        }

    def get_forecast_lambda_12h(
        self,
        hospital_id: str,
        blood_group: str | None = None,
        component_type: str | None = None,
    ) -> float:
        """Clean read-only interface returning expected 12h demand mean for engine.py."""
        base_12h = self.engine.forecaster.get_hospital_lambda(hospital_id)
        share = 1.0
        if blood_group and blood_group in BLOOD_GROUP_DEMAND_SHARES:
            share *= BLOOD_GROUP_DEMAND_SHARES[blood_group]
        if component_type and component_type in COMPONENT_DEMAND_SHARES:
            share *= COMPONENT_DEMAND_SHARES[component_type]
        return round(float(base_12h * share), 4)

    def forecast_network(
        self,
        *,
        horizon: str = "24h",
        hospital_id: str | None = None,
        blood_group: str | None = None,
        component_type: str | None = None,
        live_inventory_counts: dict[str, int] | None = None,
    ) -> dict[str, Any]:
        """Generate multi-horizon demand forecasts (24h, 72h, 7d) with uncertainty & reserves."""
        if horizon not in HORIZON_MAP:
            raise ValueError(f"Unsupported horizon '{horizon}'. Choose from {list(HORIZON_MAP.keys())}.")

        horizon_hours = HORIZON_MAP[horizon]
        num_12h_windows = horizon_hours // 12
        today = date.today()

        bg_filter = blood_group if (blood_group and blood_group in BLOOD_GROUP_DEMAND_SHARES) else None
        comp_filter = component_type if (component_type and component_type in COMPONENT_DEMAND_SHARES) else None
        bg_share = BLOOD_GROUP_DEMAND_SHARES[bg_filter] if bg_filter else 1.0
        comp_share = COMPONENT_DEMAND_SHARES[comp_filter] if comp_filter else 1.0

        target_hospitals = (
            [hospital_id]
            if hospital_id and hospital_id in self.engine.hospitals_by_id
            else list(self.engine.hospitals_by_id.keys())
        )

        forecasts: list[dict[str, Any]] = []
        for hid in target_hospitals:
            row = self.engine.hospitals_by_id[hid]
            base_12h = self.engine.forecaster.get_hospital_lambda(hid)
            dow_mults = self._day_of_week_multipliers(hid)

            # Sum expected Poisson mean across each 12-hour window in the horizon
            window_means: list[float] = []
            for w in range(num_12h_windows):
                d = today + timedelta(days=w // 2)
                dow = d.weekday()
                w_mean = base_12h * dow_mults[dow] * bg_share * comp_share
                window_means.append(w_mean)

            total_predicted = float(sum(window_means))
            # 90% Poisson prediction interval (5th to 95th percentile)
            p05 = int(poisson.ppf(0.05, total_predicted)) if total_predicted > 0 else 0
            p95 = int(poisson.ppf(0.95, total_predicted)) if total_predicted > 0 else 0
            # Recommended safety reserve: 95th percentile for next 24h (min hard_floor)
            lam_24h = float(sum(window_means[:2]))
            recommended_reserve = max(
                int(row["hard_floor"]),
                int(poisson.ppf(0.95, lam_24h)) if lam_24h > 0 else int(row["hard_floor"]),
            )

            if live_inventory_counts and hid in live_inventory_counts:
                current_inv = int(live_inventory_counts[hid])
            else:
                current_inv = len(self.engine.get_hospital_inventory(hid))

            # Expected shortage E[max(0, D - current_inv)] via exact Poisson expectation
            if total_predicted <= 0:
                expected_shortage = 0.0
            else:
                # E[max(0, D - k)] = lam * P(D >= k) - k * P(D >= k+1)
                p_ge_k = float(poisson.sf(current_inv - 1, total_predicted)) if current_inv > 0 else 1.0
                p_ge_k1 = float(poisson.sf(current_inv, total_predicted))
                expected_shortage = max(0.0, total_predicted * p_ge_k - current_inv * p_ge_k1)

            # Historical last 14 days actual vs model-fitted daily series + next 7 days forecast
            hist_sub = (
                self.engine.demand_df[self.engine.demand_df["hospital_id"] == hid]
                .sort_values("window_id")
                .tail(28)
                .copy()
            )
            feature_cols = self.engine.forecaster.CATEGORICAL_FEATURES + self.engine.forecaster.NUMERIC_FEATURES
            hist_sub["pred"] = self.engine.forecaster.pipeline.predict(hist_sub[feature_cols]) * bg_share * comp_share
            hist_sub["actual_scaled"] = hist_sub["demand_units"] * bg_share * comp_share
            daily_hist = (
                hist_sub.groupby("date", as_index=False)[["actual_scaled", "pred"]]
                .sum()
                .tail(14)
            )

            chart_series: list[dict[str, Any]] = []
            for _, hrow in daily_hist.iterrows():
                chart_series.append(
                    {
                        "label": str(hrow["date"])[5:],
                        "kind": "historical",
                        "actual": round(float(hrow["actual_scaled"]), 2),
                        "predicted": round(float(hrow["pred"]), 2),
                        "ci_low": None,
                        "ci_high": None,
                    }
                )

            forecast_days = max(1, horizon_hours // 24)
            for fd in range(forecast_days):
                f_date = today + timedelta(days=fd + 1)
                day_lam = base_12h * 2.0 * dow_mults[f_date.weekday()] * bg_share * comp_share
                chart_series.append(
                    {
                        "label": f"+{fd + 1}d",
                        "kind": "forecast",
                        "actual": None,
                        "predicted": round(day_lam, 2),
                        "ci_low": int(poisson.ppf(0.05, day_lam)) if day_lam > 0 else 0,
                        "ci_high": int(poisson.ppf(0.95, day_lam)) if day_lam > 0 else 0,
                    }
                )

            # Blood-group breakdown for this hospital over the selected horizon
            bg_breakdown = [
                {
                    "blood_group": bg,
                    "predicted_units": round(total_predicted / bg_share * share, 2),
                }
                for bg, share in BLOOD_GROUP_DEMAND_SHARES.items()
            ]
            comp_breakdown = [
                {
                    "component_type": comp,
                    "predicted_units": round(total_predicted / comp_share * share, 2),
                }
                for comp, share in COMPONENT_DEMAND_SHARES.items()
            ]

            forecasts.append(
                {
                    "hospital_id": hid,
                    "name": str(row["name"]),
                    "short_name": str(row.get("short_name", row["name"])),
                    "tier": str(row["tier"]),
                    "horizon": horizon,
                    "horizon_hours": horizon_hours,
                    "predicted_demand": round(total_predicted, 2),
                    "current_available_inventory": current_inv,
                    "expected_shortage": round(expected_shortage, 2),
                    "recommended_safety_reserve": recommended_reserve,
                    "uncertainty_interval_90": {"low": p05, "high": p95},
                    "shortage_risk_pct": round(
                        (float(poisson.sf(current_inv - 1, total_predicted)) if current_inv > 0 else 1.0)
                        * 100.0,
                        1,
                    )
                    if total_predicted > 0
                    else 0.0,
                    "blood_group_breakdown": bg_breakdown,
                    "component_breakdown": comp_breakdown,
                    "chart_series": chart_series,
                }
            )

        forecasts.sort(key=lambda x: x["expected_shortage"], reverse=True)

        return {
            "mode_label": "EXPERIMENTAL DEMO FORECASTING (Synthetic 180-Day Hyderabad Demand History)",
            "horizon": horizon,
            "horizon_hours": horizon_hours,
            "filters": {
                "hospital_id": hospital_id,
                "blood_group": bg_filter or "All",
                "component_type": comp_filter or "All",
            },
            "model_comparison": self.baseline_comparison,
            "hospitals": forecasts,
        }
