"""Smoke mínimo opt-in de interoperabilidad de NeuroCNT VLM."""

from __future__ import annotations

import json
import os
import sys
from io import BytesIO
from typing import Any
from uuid import uuid4

from PIL import Image

from qtpillo_clasificador.contratos import HechosInvalidos
from qtpillo_clasificador.percepcion import componer_solicitud_visual, extraer_hechos
from qtpillo_worker.adaptadores.inferencia.neurocnt_vlm import (
    CATALOGO_VERSION_NEUROCNT_VLM,
    CLAVE_MODELO_NEUROCNT_VLM,
    PROMPT_VERSIONS_NEUROCNT_VLM_ADMITIDAS,
    ErrorNeuroCNTVLM,
    NeuroCNTVLMInntiDev,
)
from qtpillo_worker.config import ConfiguracionInvalida, ConfiguracionNeuroCNTVLM, cargar_configuracion_neurocnt_vlm

_ID_EVIDENCIA = "44444444-4444-4444-8444-444444444444"
_MAX_MOTIVOS = 5
_LARGO_MOTIVO = 160


def _imagen_sintetica() -> bytes:
    buffer = BytesIO()
    imagen = Image.new("RGB", (32, 32), (220, 220, 220))
    for x in range(8, 24):
        for y in range(8, 24):
            imagen.putpixel((x, y), (20, 80, 140))
    imagen.save(buffer, format="PNG")
    return buffer.getvalue()


def _catalogo() -> list[dict[str, Any]]:
    """Catálogo de percepción v1 tal como lo publica la base (`hechos_catalogo`): todas las claves únicas."""
    return [
        {"clave": "conductor.casco", "tipo_valor": "texto", "valores_permitidos": ["presente", "ausente"], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "vehiculo.tipo", "tipo_valor": "texto", "valores_permitidos": ["motocicleta", "automovil", "camion", "bus", "bicicleta", "otro"], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "vehiculo.posicion", "tipo_valor": "texto", "valores_permitidos": ["calzada", "anden", "cicloruta", "zona_prohibida", "otro"], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "calzada.bloqueada", "tipo_valor": "booleano", "valores_permitidos": [True, False], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "personas.cantidad", "tipo_valor": "numero", "valores_permitidos": None, "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
    ]


def _leer_identidad(database_url: str) -> dict[str, Any] | None:
    """Identidad visual publicada en `modelos_ia` (solo lectura)."""
    from qtpillo_worker.adaptadores.persistencia.neurocnt import RepositorioNeuroCNTPostgres

    return RepositorioNeuroCNTPostgres(database_url).identidad_modelo(CLAVE_MODELO_NEUROCNT_VLM)


def _prompt_version_publicada(
    configuracion: ConfiguracionNeuroCNTVLM, env: Any = None,
) -> tuple[str, str]:
    """Versión del prompt con la que corre producción y su origen.

    `NEUROCNT_VLM_SMOKE_PROMPT_VERSION` la fija explícitamente; si no, se lee la identidad publicada
    en `modelos_ia` con `QTPILLO_DATABASE_URL` (activa, `vlm` y con el id configurado). Sin ninguna de
    las dos el smoke no adivina la versión: falla cerrado.
    """
    env = os.environ if env is None else env
    fijada = str(env.get("NEUROCNT_VLM_SMOKE_PROMPT_VERSION", "")).strip()
    if fijada:
        if fijada not in PROMPT_VERSIONS_NEUROCNT_VLM_ADMITIDAS:
            raise ConfiguracionInvalida("NEUROCNT_VLM_SMOKE_PROMPT_VERSION no admitida")
        return fijada, "variable"
    url = str(env.get("QTPILLO_DATABASE_URL", "")).strip()
    if not url:
        raise ConfiguracionInvalida("identidad visual publicada no disponible")
    identidad = _leer_identidad(url) or {}
    version = identidad.get("prompt_version")
    if (not identidad.get("activo") or str(identidad.get("tipo")) != "vlm"
            or version not in PROMPT_VERSIONS_NEUROCNT_VLM_ADMITIDAS
            or str(identidad.get("id")).lower() != str(configuracion.modelo_id).lower()):
        raise ConfiguracionInvalida("identidad visual publicada incompatible")
    return str(version), "modelos_ia"


def _solicitud(configuracion: ConfiguracionNeuroCNTVLM, imagen: bytes, prompt_version: str) -> dict[str, Any]:
    return componer_solicitud_visual(
        extraccion_id=str(uuid4()),
        modelo_id=configuracion.modelo_id,
        prompt_version=prompt_version,
        catalogo_version=CATALOGO_VERSION_NEUROCNT_VLM,
        evidencias=[{
            "evidencia_id": _ID_EVIDENCIA,
            "orden": 1,
            "transformacion_version": "smoke-sintetico.v1",
            "mime_type": "image/png",
            "bytes": len(imagen),
            "longitud_px": 32,
            "altura_px": 32,
        }],
        catalogo=_catalogo(),
    )


def _crear_adaptador(
    configuracion: ConfiguracionNeuroCNTVLM,
    imagen: bytes,
    *,
    observador: Any = None,
) -> NeuroCNTVLMInntiDev:
    return NeuroCNTVLMInntiDev(
        configuracion=configuracion,
        resolver_derivada=lambda _evidencia_id: imagen,
        observador=observador,
    )


def _motivos_seguros(exc: HechosInvalidos) -> list[str]:
    """Hasta cinco motivos del núcleo: rutas y palabras clave, nunca valores ni respuesta cruda."""
    crudos = exc.detalle.get("errores") or exc.detalle.get("esquema") or ()
    motivos: list[str] = []
    for motivo in crudos:
        motivos.append(str(motivo)[:_LARGO_MOTIVO])
        if len(motivos) >= _MAX_MOTIVOS:
            break
    return motivos


def main() -> int:
    if os.environ.get("NEUROCNT_VLM_SMOKE_LIVE", "0").strip() != "1":
        print(json.dumps({"ok": False, "resultado": "no_habilitado", "codigo": "neurocnt_vlm_smoke_no_habilitado"}, separators=(",", ":")))
        return 3
    eventos: list[dict[str, Any]] = []
    try:
        configuracion = cargar_configuracion_neurocnt_vlm()
        if not configuracion.habilitado:
            raise ConfiguracionInvalida("NEUROCNT_VLM_HABILITADO requerido")
        prompt_version, origen_prompt = _prompt_version_publicada(configuracion)
        imagen = _imagen_sintetica()
        solicitud = _solicitud(configuracion, imagen, prompt_version)
        adaptador = _crear_adaptador(configuracion, imagen, observador=eventos.append)
        salida = extraer_hechos(solicitud, proveedor=adaptador)
        evento = eventos[-1] if eventos else {}
        print(json.dumps({
            "ok": True,
            "resultado": "valido",
            "trace_id": evento.get("traza_id"),
            "intentos": evento.get("intentos"),
            "hechos": len(salida.get("hechos", [])),
            "schema_version": salida.get("schema_version"),
            "prompt_version": prompt_version,
            "origen_prompt": origen_prompt,
        }, separators=(",", ":")))
        return 0
    except HechosInvalidos as exc:
        evento = eventos[-1] if eventos else {}
        print(json.dumps({
            "ok": False,
            "resultado": "defecto_integracion",
            "codigo": "neurocnt_vlm_hechos_invalidos",
            "etapa": "validacion_nucleo",
            "reintentable": False,
            "trace_id": evento.get("traza_id"),
            "intentos": evento.get("intentos"),
            "motivos": _motivos_seguros(exc),
        }, separators=(",", ":")))
        return 2
    except ErrorNeuroCNTVLM as exc:
        resultado = "dependencia_externa" if exc.reintentable else "defecto_integracion"
        salida_error: dict[str, Any] = {"ok": False, "resultado": resultado, "codigo": exc.codigo, "etapa": exc.etapa, "reintentable": exc.reintentable}
        if exc.motivos:
            salida_error["motivos"] = [str(motivo)[:_LARGO_MOTIVO] for motivo in exc.motivos[:_MAX_MOTIVOS]]
        print(json.dumps(salida_error, separators=(",", ":")))
        return 4 if exc.reintentable else 2
    except (ConfiguracionInvalida, ValueError, TypeError) as exc:
        del exc
        print(json.dumps({"ok": False, "resultado": "defecto_integracion", "codigo": "neurocnt_vlm_configuracion_invalida", "etapa": "configuracion", "reintentable": False}, separators=(",", ":")))
        return 2
    except Exception:
        print(json.dumps({"ok": False, "resultado": "defecto_integracion", "codigo": "neurocnt_vlm_integracion_invalida", "etapa": "integracion", "reintentable": False}, separators=(",", ":")))
        return 2


if __name__ == "__main__":
    sys.exit(main())
