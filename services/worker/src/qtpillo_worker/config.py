"""Configuración operativa validada y sin secretos serializables."""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Mapping


class ConfiguracionInvalida(ValueError):
    """El proceso no puede arrancar con la configuración recibida."""


@dataclass(frozen=True, slots=True)
class ConfiguracionWorker:
    worker_id: str
    database_url: str
    supabase_url: str
    service_role_key: str
    concurrency: int = 1
    poll_interval_s: float = 5
    heartbeat_interval_s: float = 30
    max_run_seconds: float = 540
    log_level: str = "INFO"

    def __repr__(self) -> str:  # never expose credentials in diagnostics
        return ("ConfiguracionWorker(worker_id={!r}, concurrency={!r}, "
                "poll_interval_s={!r}, heartbeat_interval_s={!r}, "
                "max_run_seconds={!r}, log_level={!r})").format(
                    self.worker_id, self.concurrency, self.poll_interval_s,
                    self.heartbeat_interval_s, self.max_run_seconds, self.log_level)


def _required(env: Mapping[str, str], name: str) -> str:
    value = env.get(name, "").strip()
    if not value:
        raise ConfiguracionInvalida(f"{name} requerido")
    return value


def _number(env: Mapping[str, str], name: str, default: str, *, integer=False) -> float | int:
    raw = env.get(name, default)
    try:
        value = int(raw) if integer else float(raw)
    except (TypeError, ValueError) as exc:
        raise ConfiguracionInvalida(f"{name} inválido") from exc
    if value <= 0:
        raise ConfiguracionInvalida(f"{name} debe ser positivo")
    return value


def cargar_configuracion(env: Mapping[str, str] | None = None, *, produccion: bool = True) -> ConfiguracionWorker:
    env = os.environ if env is None else env
    service_key = _required(env, "SUPABASE_SERVICE_ROLE_KEY") if produccion else env.get("SUPABASE_SERVICE_ROLE_KEY", "")
    concurrency = _number(env, "WORKER_CONCURRENCY", "1", integer=True)
    if concurrency > 8:
        raise ConfiguracionInvalida("WORKER_CONCURRENCY máximo 8")
    heartbeat = _number(env, "WORKER_HEARTBEAT_INTERVAL_S", "30")
    if heartbeat >= 600:
        raise ConfiguracionInvalida("WORKER_HEARTBEAT_INTERVAL_S debe ser menor que 600")
    return ConfiguracionWorker(
        worker_id=_required(env, "QTPILLO_WORKER_ID"),
        database_url=_required(env, "QTPILLO_DATABASE_URL"),
        supabase_url=_required(env, "SUPABASE_URL").rstrip("/"),
        service_role_key=service_key,
        concurrency=concurrency,
        poll_interval_s=_number(env, "WORKER_POLL_INTERVAL_S", "5"),
        heartbeat_interval_s=heartbeat,
        max_run_seconds=_number(env, "WORKER_MAX_RUN_SECONDS", "540"),
        log_level=env.get("WORKER_LOG_LEVEL", "INFO").upper(),
    )
