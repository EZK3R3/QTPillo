"""Reloj del sistema en UTC (puerto `Reloj`)."""

from __future__ import annotations

from datetime import UTC, datetime


class RelojSistema:
    def ahora(self) -> datetime:
        return datetime.now(UTC)


__all__ = ["RelojSistema"]
