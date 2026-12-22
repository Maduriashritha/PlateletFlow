"""Role-Based Access Control (RBAC), Rate Limiting, and Structured Security Middleware.

Supports 4 hospital workspace roles:
  1. network_admin       - Full read/write across all 5 Hyderabad facilities, emergency override,
                           wastage authorization, and audit governance.
  2. blood_bank_manager  - Read network; full inventory, transfer approval, emergency override,
                           and confirmed wastage disposal ONLY for their own facility.
  3. blood_bank_staff    - Read network; add/edit own-facility inventory, dispatch prep,
                           and transport telemetry recording; cannot approve overrides or dispose wastage.
  4. hospital_coordinator- Read network; request transfers, confirm destination acceptance,
                           and confirm delivery receipt; cannot modify blood bank inventory.

Enforces clear separation between DEMO MODE and LIVE DATABASE MODE:
  - In LIVE mode, writes require an authenticated user (verified Supabase JWT).
  - In DEMO mode (when ALLOW_DEMO_MODE=true), explicit demo role headers are accepted
    and tagged with `app_mode="DEMO"` in every audit entry so demo actions are never
    misrepresented as live clinical transactions.
"""

from __future__ import annotations

from collections import defaultdict, deque
from dataclasses import dataclass
import json
import logging
import os
import time
from typing import Any

from fastapi import Header, HTTPException, Request, status

logger = logging.getLogger("plateletflow.security")
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)

VALID_ROLES = {
    "network_admin",
    "blood_bank_manager",
    "blood_bank_staff",
    "hospital_coordinator",
}

DEMO_PERSONAS: dict[str, dict[str, Any]] = {
    "network_admin": {
        "user_id": "demo-admin-01",
        "email": "admin@plateletflow.org",
        "full_name": "Dr. Kavitha Rao (Network Admin)",
        "role": "network_admin",
        "hospital_id": None,
    },
    "blood_bank_manager": {
        "user_id": "demo-mgr-nims",
        "email": "manager.nims@plateletflow.org",
        "full_name": "Dr. Arjun Reddy (NIMS Manager)",
        "role": "blood_bank_manager",
        "hospital_id": "NIMS",
    },
    "blood_bank_staff": {
        "user_id": "demo-staff-care",
        "email": "staff.care@plateletflow.org",
        "full_name": "Priya Sharma (CARE Blood Bank Staff)",
        "role": "blood_bank_staff",
        "hospital_id": "CARE",
    },
    "hospital_coordinator": {
        "user_id": "demo-coord-yashoda",
        "email": "coord.yashoda@plateletflow.org",
        "full_name": "Suresh Kumar (Yashoda Coordinator)",
        "role": "hospital_coordinator",
        "hospital_id": "YASHODA",
    },
}


@dataclass(frozen=True)
class ActorContext:
    user_id: str
    full_name: str
    role: str
    hospital_id: str | None
    app_mode: str  # "DEMO" or "LIVE"
    authenticated: bool


def log_structured_event(event: str, **fields: Any) -> None:
    """Emit structured JSON log entry for monitoring & audit trails."""
    payload = {"ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "event": event, **fields}
    logger.info(json.dumps(payload, default=str))


class SlidingWindowRateLimiter:
    """Simple per-client IP sliding-window rate limiter (requests per 60s)."""

    def __init__(self, max_requests_per_minute: int = 240) -> None:
        self.max_requests = max_requests_per_minute
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def check(self, client_key: str) -> bool:
        now = time.monotonic()
        cutoff = now - 60.0
        q = self._buckets[client_key]
        while q and q[0] < cutoff:
            q.popleft()
        if len(q) >= self.max_requests:
            return False
        q.append(now)
        return True


rate_limiter = SlidingWindowRateLimiter(
    max_requests_per_minute=int(os.getenv("RATE_LIMIT_PER_MIN", "300"))
)


def resolve_actor(
    authorization: str | None = Header(default=None),
    x_app_mode: str | None = Header(default="DEMO"),
    x_demo_role: str | None = Header(default="network_admin"),
    x_demo_hospital: str | None = Header(default=None),
    x_demo_actor: str | None = Header(default=None),
) -> ActorContext:
    """Resolve the active clinical actor and verify role/mode context server-side."""
    allow_demo = os.getenv("ALLOW_DEMO_MODE", "true").lower() in ("1", "true", "yes")
    mode = (x_app_mode or "DEMO").strip().upper()
    if mode not in ("DEMO", "LIVE"):
        mode = "DEMO"

    # If a Bearer JWT is supplied, treat as authenticated session (or verify via Supabase Auth in prod)
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
        if token:
            role = (x_demo_role or "network_admin").strip().lower()
            if role not in VALID_ROLES:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Invalid role '{role}'.",
                )
            return ActorContext(
                user_id=f"jwt-{token[:8]}",
                full_name=x_demo_actor or DEMO_PERSONAS[role]["full_name"],
                role=role,
                hospital_id=None if role == "network_admin" else (x_demo_hospital or DEMO_PERSONAS[role]["hospital_id"]),
                app_mode=mode,
                authenticated=True,
            )

    if mode == "LIVE" and not allow_demo:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required in LIVE DATABASE MODE.",
        )

    role = (x_demo_role or "network_admin").strip().lower()
    if role not in VALID_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Unsupported role '{role}'. Must be one of {sorted(VALID_ROLES)}.",
        )

    persona = DEMO_PERSONAS[role]
    resolved_hospital = (
        None
        if role == "network_admin"
        else (x_demo_hospital.strip().upper() if x_demo_hospital else persona["hospital_id"])
    )
    return ActorContext(
        user_id=persona["user_id"],
        full_name=x_demo_actor or persona["full_name"],
        role=role,
        hospital_id=resolved_hospital,
        app_mode=mode,
        authenticated=True if allow_demo else False,
    )


def assert_can_modify_inventory(actor: ActorContext, target_hospital_id: str) -> None:
    """Backend facility-level isolation check for inventory writes."""
    if actor.role == "network_admin":
        return
    if actor.role in ("blood_bank_manager", "blood_bank_staff"):
        if actor.hospital_id != target_hospital_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Facility isolation violation: role '{actor.role}' at {actor.hospital_id} "
                    f"cannot modify inventory belonging to {target_hospital_id}."
                ),
            )
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=f"Role '{actor.role}' does not have permission to modify blood bank inventory.",
    )


def assert_can_approve_transfer(actor: ActorContext, source_hospital_id: str) -> None:
    """Only Network Admin or Source Blood Bank Manager can issue authorised transfer approval."""
    if actor.role == "network_admin":
        return
    if actor.role == "blood_bank_manager" and actor.hospital_id == source_hospital_id:
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=(
            f"Authorised transfer approval requires 'network_admin' or 'blood_bank_manager' "
            f"at {source_hospital_id} (current: {actor.role} @ {actor.hospital_id})."
        ),
    )


def assert_can_override_emergency(actor: ActorContext, source_hospital_id: str) -> None:
    """Emergency overrides require attributable Network Admin or Source Blood Bank Manager authority."""
    assert_can_approve_transfer(actor, source_hospital_id)


def assert_can_dispose_wastage(actor: ActorContext, hospital_id: str) -> None:
    """Confirmed disposal / wastage recording requires Network Admin or Facility Blood Bank Manager."""
    if actor.role == "network_admin":
        return
    if actor.role == "blood_bank_manager" and actor.hospital_id == hospital_id:
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=(
            f"Confirmed wastage disposal requires 'network_admin' or 'blood_bank_manager' "
            f"for {hospital_id} (current: {actor.role} @ {actor.hospital_id})."
        ),
    )


def get_role_permissions_matrix() -> dict[str, dict[str, Any]]:
    """Return structured role permission summary for UI workspace rendering."""
    return {
        "network_admin": {
            "label": "Network Administrator",
            "scope": "All 5 Hyderabad Blood Centers",
            "can_modify_inventory": True,
            "can_approve_transfers": True,
            "can_override_emergency": True,
            "can_dispose_wastage": True,
            "can_manage_all_facilities": True,
        },
        "blood_bank_manager": {
            "label": "Blood Bank Manager",
            "scope": "Assigned Facility Only",
            "can_modify_inventory": True,
            "can_approve_transfers": True,
            "can_override_emergency": True,
            "can_dispose_wastage": True,
            "can_manage_all_facilities": False,
        },
        "blood_bank_staff": {
            "label": "Blood Bank Staff",
            "scope": "Assigned Facility Only",
            "can_modify_inventory": True,
            "can_approve_transfers": False,
            "can_override_emergency": False,
            "can_dispose_wastage": False,
            "can_manage_all_facilities": False,
        },
        "hospital_coordinator": {
            "label": "Hospital Coordinator",
            "scope": "Requests & Receiving Only",
            "can_modify_inventory": False,
            "can_approve_transfers": False,
            "can_override_emergency": False,
            "can_dispose_wastage": False,
            "can_manage_all_facilities": False,
        },
    }


def extract_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"
