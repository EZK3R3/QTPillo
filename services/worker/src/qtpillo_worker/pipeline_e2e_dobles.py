"""Dobles congelados del recorrido E2E local del pipeline completo (T5).

La inteligencia se congela por semilla del registro (el mismo mecanismo de
``setdefault`` que producción) y por vectores deterministas derivados de sha256:
sin red, sin proveedores reales y repetible. El transporte (Postgres, cola,
Storage, RPC de perfil y persistencia) es real.
"""

from __future__ import annotations

import base64
import hashlib
import math
from typing import Any, Callable

DIMENSION = 768

#: JPEG mínimo determinista (1x1) para las derivadas publicadas por el doble.
_BINARIO_DERIVADA: bytes = base64.b64decode(
    "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a"
    "HBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAA"
    "AAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=="
)

MODELO_CLAVE_IA_GENERADA = "ia_generada_remota_shadow"
MODELO_CLAVE_SPLICING = "catnet_splicing_shadow"

#: Regiones canónicas (`regiones_redactadas.v1`: `{tipo, bbox}` normalizada 0..1)
#: que publica el doble de redacción. Reemplazan al `[]` previo para que el
#: arnés local cubra el seam de formato con el mismo valor que emite NeuralMask.
REGIONES_REDACTADAS_CANONICAS: list[dict[str, Any]] = [
    {"tipo": "rostro", "bbox": [0.10, 0.20, 0.30, 0.40]},
    {"tipo": "placa", "bbox": [0.50, 0.55, 0.70, 0.80]},
]


def vector_determinista(datos: bytes) -> list[float]:
    """Vector de 768 floats normalizado (norma L2 1) derivado de sha256.

    Determinista por bytes: dos corridas sobre la misma imagen producen el mismo
    vector y, con él, la misma medición de near-duplicate.
    """
    valores: list[float] = []
    bloque = hashlib.sha256(datos).digest()
    contador = 0
    while len(valores) < DIMENSION:
        bloque = hashlib.sha256(bloque + contador.to_bytes(4, "big")).digest()
        for indice in range(0, 32, 4):
            entero = int.from_bytes(bloque[indice:indice + 4], "big")
            valores.append((entero / 0xFFFFFFFF) * 2.0 - 1.0)
        contador += 1
    valores = valores[:DIMENSION]
    norma = math.sqrt(sum(valor * valor for valor in valores)) or 1.0
    return [valor / norma for valor in valores]


class DobleEmbeddings:
    """Doble de generación CA5: vector determinista por bytes del original."""

    def __init__(self) -> None:
        self.llamadas = 0

    def __call__(self, contextos: dict[str, dict[str, Any]]) -> dict[str, Any]:
        self.llamadas += 1
        embeddings = []
        for evidencia_id, contexto in contextos.items():
            original = contexto.get("original") or b""
            embeddings.append({
                "evidencia_id": evidencia_id,
                "modelo_id": contexto.get("modelo_id"),
                "revision_modelo": contexto.get("revision_modelo"),
                "embedding": vector_determinista(original),
            })
        return {"embeddings": embeddings}


def productor_embeddings(contextos: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Productor de la etapa `embeddings`: no se ejecuta (CA5 la reutiliza)."""
    return {"mediciones_por_evidencia": {}, "embeddings": [], "artefactos": [],
            "metricas": {}}


def doble_redaccion(
    evidencia_id: str,
    original_bytes: bytes,
    *,
    modelo_id: str | None = None,
    consultar_derivada: Callable[..., Any] | None = None,
    escribir_derivada: Callable[..., dict[str, Any]] | None = None,
    confirmar_registro: Callable[..., Any] | None = None,
    **_ignorados: Any,
) -> dict[str, Any]:
    """Doble de `coordinar_redaccion`: publica redactada+miniatura por callbacks.

    Reutiliza si `consultar_derivada` responde; nunca abre red ni procesa
    píxeles reales.
    """
    consultar = consultar_derivada or (lambda *_args: None)
    existente = consultar(evidencia_id, modelo_id)
    if existente is not None:
        return {"evidencia_id": evidencia_id, "derivada_id": existente,
                "reutilizada": True, "artefactos": [], "ocr_entrega": None}
    artefactos: list[dict[str, Any]] = []
    for tipo in ("redactada", "miniatura"):
        if escribir_derivada is None:
            continue
        artefacto = escribir_derivada(
            evidencia_id, tipo, _BINARIO_DERIVADA,
            ancho_px=1, alto_px=1, modelo_id=modelo_id,
            regiones_redactadas=REGIONES_REDACTADAS_CANONICAS,
        )
        if confirmar_registro is not None:
            confirmar_registro(artefacto)
        artefactos.append(artefacto)
    return {"evidencia_id": evidencia_id, "derivada_id": evidencia_id,
            "reutilizada": False, "artefactos": artefactos, "ocr_entrega": None}


def _medicion_shadow(clave: str, familia: str, valor: float, explicacion: str) -> dict[str, Any]:
    return {
        "clave": clave, "familia": familia, "estado": "shadow",
        "motivo_omision": None, "valor": valor, "valor_bool": None,
        "confianza": 0.9, "explicacion": explicacion,
        "detalle": {"origen_dato": "simulado"},
    }


def doble_ia_generada(contextos: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Doble de `ia_generada_remota_shadow`/`innti-dev`: medición fija sin red."""
    mediciones = {
        evidencia_id: [_medicion_shadow(
            "ia_generada_prob", "ia_generada", 0.1,
            "indicio IA congelado del arnés E2E",
        )]
        for evidencia_id in contextos
    }
    return {"mediciones_por_evidencia": mediciones, "embeddings": [],
            "artefactos": [], "metricas": {}}


def doble_catnet(contextos: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Doble de `catnet_splicing_shadow`/`splicing-catnet`: medición fija sin red."""
    mediciones = {
        evidencia_id: [_medicion_shadow(
            "splicing_prob", "splicing", 0.2,
            "indicio de splicing congelado del arnés E2E",
        )]
        for evidencia_id in contextos
    }
    return {"mediciones_por_evidencia": mediciones, "embeddings": [],
            "artefactos": [], "metricas": {}}


__all__ = [
    "DIMENSION",
    "DobleEmbeddings",
    "doble_catnet",
    "doble_ia_generada",
    "doble_redaccion",
    "productor_embeddings",
    "vector_determinista",
]
