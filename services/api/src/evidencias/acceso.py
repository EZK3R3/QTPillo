"""Reglas de acceso a evidencias como logica pura: default-derivada y original solo con motivo.

Quien lo usa: solo las pruebas de contrato del worker (services/worker/tests/test_neuralmask_contrato.py), que lo
importan desde services/api/src. La API NO lo usa para servir evidencias: GET /v1/evidencias/{id}/url pasa por
qtpillo_dominio.casos_uso.evidencias.url_evidencia (rutas/evidencias.py), que llama a registrar_acceso_evidencia()
con el JWT del usuario y solo despues firma la URL. Cambiar algo aqui no cambia lo que la API entrega.

Reglas del contrato (no rediseniar):
- VLM y consultas ordinarias usan SOLO la derivada; nunca el original, ni como
  alternativa (sin retorno al original ante ningun fallo).
- El backoffice lista/muestra la derivada por defecto. El original solo se
  sirve tras registrar_acceso_evidencia() como administrador con motivo
  codificado (peritaje_judicial|auditoria_custodia|investigacion_fraude).
- El enlace temporal solo existe DESPUES del evento evidencia_accedida.
- TTLs reutilizados: 60s originales / 300s derivadas.
- Higiene: nunca persistir codificaciones de binarios, enlaces, recortes de
  terceros, texto OCR de placas no-objetivo ni el analisis interno del VLM.

Limite explicito: este
modulo es logica pura de decision (sin IO/DB) y NO emite ni verifica la
auditoria. La auditoria efectiva vive en
public.registrar_acceso_evidencia (migracion 20260909000100): valida rol +
motivo en transaccion, emite custodia_eventos, inserta auditoria_log y solo
despues retorna bucket/ruta/TTL (verificado por pgTAP 16). Ningun helper
Python de este modulo afirma auditoria: autorizar_original solo decide
permitido/denegado y afirmar_evento_antes_de_enlace solo ordena
(enlace despues de evento); la entrega del original la hace la capa con la
funcion SQL, nunca este modulo. Este modulo nunca retorna bytes del original.

Este modulo es logica pura (sin IO/DB): decide QUe servir; la emision del
evento y del enlace la hace la capa con la funcion SQL citada.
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


def solicitar_original_excepcional(
    rol: str, motivo: str | None, evento_emitido: bool,
    ref_ejecucion: str = "",
) -> dict:
    """Excepcion auditada-previa al original (pura, sin IO/DB).

    Orden estricto: sin evento evidencia_accedida previo no hay decision
    (PermissionError enlace_sin_evento); luego solo administrador; luego
    motivo codificado. El evento real lo emite
    public.registrar_acceso_evidencia: este helper solo ordena (evento antes
    del enlace) y decide. Nunca retorna bytes, rutas ni enlaces del
    original: el ok es {permitido, ttl, motivo_codigo}.
    """
    if not evento_emitido:
        raise PermissionError("enlace_sin_evento: primero evidencia_accedida")
    return autorizar_original(rol, motivo)


def ttl_para(tipo: str) -> int:
    return TTL_ORIGINAL if tipo == "original" else TTL_DERIVADA


def afirmar_evento_antes_de_enlace(evento_emitido: bool) -> None:
    """El enlace temporal NO existe antes del evento evidencia_accedida.

    Guardia de orden local, no prueba de auditoria: el evento real lo emite
    public.registrar_acceso_evidencia (ver limite en el docstring del modulo).
    """
    if not evento_emitido:
        raise PermissionError("enlace_sin_evento: primero evidencia_accedida")
