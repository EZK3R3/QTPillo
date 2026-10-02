"""Payloads canónicos y dobles de los tres proveedores para las pruebas del núcleo NeuroCNT.

Sin red ni base. Los dobles registran las solicitudes que reciben y devuelven la respuesta configurada,
o lanzan la excepción configurada, para probar la frontera del núcleo.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from typing import Any

U = "11111111-1111-4111-8111-111111111111"
OTRO = "22222222-2222-4222-8222-222222222222"
EJECUCION = "33333333-3333-4333-8333-333333333333"
MOMENTO = "2026-09-09T12:00:00Z"
HOST_FUENTE = "www.mintransporte.gov.co"
URL_FUENTE = "https://www.mintransporte.gov.co/norma"
CONTEXTO_INDISPONIBLE = {"disponible": False, "ciudad_id": None, "fecha_hora_local": None}
CONTEXTO_DISPONIBLE = {"disponible": True, "ciudad_id": "bogota", "fecha_hora_local": "2026-09-09T07:00:00-05:00"}
VEHICULO_CON_DIGITO = {"vehiculo_id": U, "tipo": "automovil", "placa_confianza": 0.8, "digito_restriccion": 7}
VEHICULO_SIN_DIGITO = {"vehiculo_id": U, "tipo": "automovil", "placa_confianza": 0.8, "digito_restriccion": None}


def payload(nombre: str, **valores: Any) -> dict[str, Any]:
    return {"schema_version": f"neurocnt_{nombre}.v1", **valores}


def catalogo_v1() -> list[dict[str, Any]]:
    return [
        {"clave": "conductor.casco", "tipo_valor": "texto", "valores_permitidos": ["presente", "ausente"], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "vehiculo.tipo", "tipo_valor": "texto", "valores_permitidos": ["motocicleta", "automovil", "camion", "bus", "bicicleta", "otro"], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "vehiculo.posicion", "tipo_valor": "texto", "valores_permitidos": ["calzada", "anden", "cicloruta", "zona_prohibida", "otro"], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "calzada.bloqueada", "tipo_valor": "booleano", "valores_permitidos": None, "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "personas.cantidad", "tipo_valor": "numero", "valores_permitidos": None, "cardinalidad": "multiple", "requiere_soporte_visual": True, "version": 1},
    ]


def catalogo_video() -> list[dict[str, Any]]:
    """Catálogo de video v1: 5 claves de imagen + 10 observacionales temporales (orden estable)."""
    definicion: list[tuple[str, str, list[Any] | None, str]] = [
        ("conductor.casco", "texto", ["presente", "ausente"], "unico"),
        ("vehiculo.tipo", "texto", ["motocicleta", "automovil", "camion", "bus", "bicicleta", "otro"], "unico"),
        ("vehiculo.posicion", "texto", ["calzada", "anden", "cicloruta", "zona_prohibida", "otro"], "unico"),
        ("calzada.bloqueada", "booleano", None, "unico"),
        ("personas.cantidad", "numero", None, "multiple"),
        ("adelantamiento.trayectoria", "texto", ["por_derecha", "entre_vehiculos", "otro"], "unico"),
        ("sentido.contrario_indicio", "booleano", None, "unico"),
        ("detencion.pasajeros_lugar", "texto", ["lugar_no_demarcado", "paradero_autorizado", "otro"], "unico"),
        ("peaton.cruce_relacion", "texto", ["en_cruce", "fuera_cruce", "otro"], "unico"),
        ("senal.detencion_secuencia", "texto", ["roja", "amarilla", "pare", "rojo_intermitente"], "unico"),
        ("ceda_paso.conducta", "texto", ["reduce", "detiene", "continua_sin_ceder", "otro"], "unico"),
        ("espacio.prohibido_trayectoria", "texto", ["acera", "plaza", "via_peatonal", "separador", "berma", "canalizacion", "zona_verde", "via_no_motorizados", "otro"], "unico"),
        ("adelantamiento.lugar_restringido", "texto", ["berma", "tunel", "puente", "curva", "paso_nivel", "cruce_no_regulado", "cima_cuesta", "senal_restriccion", "otro"], "unico"),
        ("senal_agente.respuesta", "texto", ["atiende", "no_atiende", "otro"], "unico"),
        ("emergencia.respuesta", "texto", ["orilla", "detiene", "continua", "otro"], "unico"),
    ]
    return [
        {"clave": clave, "tipo_valor": tipo, "valores_permitidos": valores,
         "cardinalidad": cardinalidad, "requiere_soporte_visual": True, "version": 1}
        for clave, tipo, valores, cardinalidad in definicion
    ]


def evidencia(evidencia_id: str = U, orden: int = 1) -> dict[str, Any]:
    return {
        "evidencia_id": evidencia_id,
        "orden": orden,
        "transformacion_version": "minimizada.v1",
        "mime_type": "image/jpeg",
        "bytes": 1024,
        "longitud_px": 100,
        "altura_px": 100,
    }


def soporte(evidencia_id: str = U, bbox: list[float] | None = None, descripcion: str = "Cabeza observable") -> dict[str, Any]:
    return {"evidencia_id": evidencia_id, "bbox": list(bbox if bbox is not None else [0.2, 0.2, 0.1, 0.1]), "descripcion": descripcion}


def _hecho(clave: str, valor: Any, indeterminado: bool, catalogo_version: int) -> dict[str, Any]:
    return {
        "clave": clave,
        "catalogo_version": catalogo_version,
        "valor": valor,
        "indeterminado": indeterminado,
        "confianza": 0.9,
    }


def hecho_visual(
    clave: str = "conductor.casco",
    valor: Any = "ausente",
    *,
    indeterminado: bool = False,
    soportes: list[dict[str, Any]] | None = None,
    catalogo_version: int = 1,
) -> dict[str, Any]:
    hecho = _hecho(clave, valor, indeterminado, catalogo_version)
    hecho["soportes"] = soportes if soportes is not None else [soporte()]
    return hecho


def hecho_canonico(
    clave: str = "conductor.casco",
    valor: Any = "ausente",
    *,
    indeterminado: bool = False,
    hecho_id: str = U,
    catalogo_version: int = 1,
) -> dict[str, Any]:
    hecho = _hecho(clave, valor, indeterminado, catalogo_version)
    hecho["hecho_id"] = hecho_id
    return hecho


def hechos_visuales(hechos: list[dict[str, Any]]) -> dict[str, Any]:
    return payload("hechos_visuales", hechos=hechos)


def fragmento(
    orden: int = 1,
    *,
    snapshot: str = "Fragmento institucional de prueba",
    url: str = URL_FUENTE,
    recuperado_en: str = MOMENTO,
    titulo: str | None = "Norma",
    referencia: str | None = None,
    puntaje: float | None = None,
) -> dict[str, Any]:
    return {
        "orden": orden,
        "url_final": url,
        "titulo": titulo,
        "referencia_detectada": referencia,
        "fragmento_snapshot": snapshot,
        "hash_fragmento": hashlib.sha256(snapshot.encode("utf-8")).hexdigest(),
        "recuperado_en": recuperado_en,
        "puntaje_recuperacion": puntaje,
    }


def consulta(
    *,
    consulta_id: str = U,
    fuente_id: str = U,
    estado: str = "completada",
    resultados: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    if resultados is None:
        resultados = [fragmento()] if estado == "completada" else []
    return {"consulta_id": consulta_id, "fuente_id": fuente_id, "estado": estado, "resultados": resultados}


def resultado_consulta(consultas: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    return payload("resultado_consulta_normativa", consultas=consultas if consultas is not None else [consulta()])


def caso(
    hechos: list[dict[str, Any]],
    *,
    capacidades_evaluables: list[str],
    capacidades_omitidas: list[dict[str, str]] | None = None,
    contexto: dict[str, Any] | None = None,
    vehiculo: dict[str, Any] | None = None,
    ejecucion_id: str = U,
) -> dict[str, Any]:
    return payload(
        "caso_clasificacion",
        ejecucion_id=ejecucion_id,
        hechos=list(hechos),
        contexto=dict(contexto if contexto is not None else CONTEXTO_INDISPONIBLE),
        vehiculo=vehiculo,
        capacidades_evaluables=list(capacidades_evaluables),
        capacidades_omitidas=list(capacidades_omitidas or []),
    )


def candidato(
    *,
    codigo: str = "C24",
    literal: str | None = None,
    hechos_ids: list[str] | None = None,
    soportes: list[dict[str, Any]] | None = None,
    confianza: float = 0.9,
    explicacion: str = "Hecho respaldado por fragmento entregado.",
    incertidumbres: list[str] | None = None,
) -> dict[str, Any]:
    return {
        "codigo": codigo,
        "literal": literal,
        "confianza": confianza,
        "hechos_ids": list(hechos_ids if hechos_ids is not None else [U]),
        "soportes_normativos": list(soportes if soportes is not None else [{"consulta_id": U, "resultado_orden": 1}]),
        "explicacion": explicacion,
        "incertidumbres": list(incertidumbres or []),
    }


def resultado_normativo(
    *,
    estado: str = "con_candidatas",
    candidatas: list[dict[str, Any]] | None = None,
    omisiones: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    if candidatas is None:
        candidatas = [candidato()] if estado == "con_candidatas" else []
    return payload("resultado_normativo", estado=estado, candidatas=candidatas, omisiones=list(omisiones or []))


def payloads_canonicos() -> dict[str, dict[str, Any]]:
    """Un payload válido de cada uno de los diez contratos, con referencias cruzadas reales."""
    consulta_v1 = consulta()
    solicitud_consulta = payload(
        "solicitud_consulta_normativa",
        ejecucion_id=U,
        fuente_id=U,
        hechos=[hecho_canonico()],
        jurisdiccion=None,
        fecha=None,
        codigos_habilitados=["C24"],
    )
    caso_v1 = caso([hecho_canonico()], capacidades_evaluables=["casco"])
    solicitud_evaluacion = payload(
        "solicitud_evaluacion_normativa",
        evaluacion_id=U,
        modelo_id=U,
        prompt_version="evaluacion.v1",
        schema_salida="neurocnt_resultado_normativo.v1",
        catalogo_version=1,
        confianza_version="declarada.v1",
        caso=caso_v1,
        consultas=[consulta_v1],
        catalogo_habilitado=[{"codigo": "C24", "literal": None}],
    )
    return {
        "trabajo": payload("trabajo", analisis_id=U, reporte_id=U, pipeline_version="neurocnt.v1", idempotency_key="job:1"),
        "solicitud_visual": payload(
            "solicitud_visual",
            extraccion_id=U,
            modelo_id=U,
            prompt_version="observacion.v1",
            schema_salida="neurocnt_hechos_visuales.v1",
            catalogo_version=1,
            evidencias=[evidencia()],
            catalogo=catalogo_v1(),
        ),
        "hechos_visuales": hechos_visuales([hecho_visual()]),
        "caso_clasificacion": caso_v1,
        "solicitud_consulta_normativa": solicitud_consulta,
        "resultado_consulta_normativa": resultado_consulta([consulta_v1]),
        "solicitud_evaluacion_normativa": solicitud_evaluacion,
        "resultado_normativo": resultado_normativo(),
        "completado": payload("completado", ejecucion_id=U, analisis_id=U, estado="completada", clasificaciones_ids=[U], capacidades_omitidas=[]),
        "error": payload("error", ejecucion_id=U, codigo="salida_vlm_invalida", reintentable=True, etapa="extraccion_visual", mensaje_seguro="Salida fuera de contrato."),
    }


@dataclass
class ProveedorFalso:
    """Proveedor de prueba: devuelve `respuesta` o lanza si es una excepción; registra cada solicitud."""

    respuesta: Any = None
    llamadas: list[Any] = field(default_factory=list)

    def _devolver(self, solicitud: Any) -> Any:
        self.llamadas.append(solicitud)
        if isinstance(self.respuesta, BaseException):
            raise self.respuesta
        return self.respuesta


@dataclass
class PercepcionFalsa(ProveedorFalso):
    def observar(self, solicitud: Any) -> Any:
        return self._devolver(solicitud)


@dataclass
class ConsultaFalsa(ProveedorFalso):
    def consultar(self, solicitud: Any) -> Any:
        return self._devolver(solicitud)


@dataclass
class EvaluacionFalsa(ProveedorFalso):
    def evaluar(self, solicitud: Any) -> Any:
        return self._devolver(solicitud)
