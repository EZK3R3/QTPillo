"""Backoffice/acceso a evidencias: default-derivada (T4 del plan).

Reglas del contrato (no rediseniar):
- VLM y consultas ordinarias usan SOLO la derivada; nunca el original, ni
  como fallback.
- El backoffice lista/muestra la derivada por defecto. El original solo se
  sirve tras registrar_acceso_evidencia() como administrador con motivo
  codificado (peritaje_judicial|auditoria_custodia|investigacion_fraude).
- El enlace temporal solo existe DESPUES del evento evidencia_accedida
  (ver GET /v1/evidencias/{id}/url en services/api/README.md).
- TTLs reutilizados: 60s originales / 300s derivadas.
- Higiene: nunca persistir codificaciones de binarios, enlaces, recortes de
  terceros, texto OCR de placas no-objetivo ni el analisis interno del VLM.

Este modulo es logica pura (sin IO/DB): decide QUe servir; la emision del
evento y del enlace la hace la capa HTTP/Storage.
"""

from __future__ import annotations

MOTIVOS_VALIDOS = (
    "peritaje_judicial",
    "auditoria_custodia",
    "investigacion_fraude",
)

TIPOS_DERIVADA = ("redactada", "miniatura")

TTL_ORIGINAL = 60
TTL_DERIVADA = 300

CONSUMIDORES_ORDINARIOS = ("vlm", "backoffice", "consulta", "ocr")


def es_consumidor_ordinario(consumidor: str) -> bool:
    return consumidor in CONSUMIDORES_ORDINARIOS


def resolver_vista(evidencia: dict, consumidor: str = "backoffice") -> dict:
    """Vista por defecto: siempre la derivada para consumidores ordinarios.

    Retorna {evidencia_id, tipo_servido, nota}. Si la evidencia pedida es el
    original y el consumidor es ordinario, se indica la derivada asociada
    (derivada_de) sin exponer el original.
    """
    evidencia = evidencia or {}
    tipo = evidencia.get("tipo")
    if es_consumidor_ordinario(consumidor) and tipo == "original":
        return {
            "evidencia_id": evidencia.get("derivada_sugerida"),
            "tipo_servido": "redactada",
            "nota": "default_derivada",
        }
    return {
        "evidencia_id": evidencia.get("id"),
        "tipo_servido": tipo,
        "nota": "directa",
    }


def autorizar_original(rol: str, motivo: str | None) -> dict:
    """Autoriza el acceso excepcional al original (solo-A + motivo codificado).

    Retorna {permitido, ttl, motivo_codigo} o {permitido: False, codigo}.
    """
    if rol != "administrador":
        return {"permitido": False, "codigo": "acceso_denegado"}
    if motivo not in MOTIVOS_VALIDOS:
        return {"permitido": False, "codigo": "MOTIVO_NO_CODIFICADO"}
    return {"permitido": True, "ttl": TTL_ORIGINAL, "motivo_codigo": motivo}


def ttl_para(tipo: str) -> int:
    return TTL_ORIGINAL if tipo == "original" else TTL_DERIVADA


def afirmar_evento_antes_de_enlace(evento_emitido: bool) -> None:
    """El enlace temporal NO existe antes del evento evidencia_accedida."""
    if not evento_emitido:
        raise PermissionError("enlace_sin_evento: primero evidencia_accedida")
