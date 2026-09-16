"""`GET /v1/salud`: la aplicación responde; no consulta la base ni Storage."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict

from qtpillo_api import __version__

router = APIRouter(tags=["salud"])


class Salud(BaseModel):
    model_config = ConfigDict(extra="forbid")
    estado: Literal["ok"]
    version: str


@router.get("/salud", response_model=Salud, summary="Estado del servicio", operation_id="salud", openapi_extra={"security": []})
def salud() -> Salud:
    return Salud(estado="ok", version=__version__)


__all__ = ["Salud", "router"]
