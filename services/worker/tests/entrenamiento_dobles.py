"""Dobles de la exportación del dataset (sin base ni red): repositorio del lote 144, Storage, objetos en memoria y
validadores sobre los JSON Schema publicados de ``caso_entrenamiento.v1`` y ``manifiesto_entrenamiento.v1``."""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from functools import cache
from pathlib import Path
from typing import Any, Callable

ESQUEMAS = Path(__file__).resolve().parents[3] / "packages" / "contracts" / "schemas"
REPORTE_A = "11111111-1111-4111-8111-111111111111"
REPORTE_B = "22222222-2222-4222-8222-222222222222"
EVIDENCIA_A1 = "aaaaaaaa-0000-4000-8000-000000000001"
EVIDENCIA_A2 = "aaaaaaaa-0000-4000-8000-000000000002"
EXPORTACION = "eeeeeeee-0000-4000-8000-00000000e001"
SAL = "sal-de-prueba-con-mas-de-treinta-y-dos-bytes-0123456789"
PLACA = "ABC123"


def jpeg(texto: str) -> bytes:
    return b"\xff\xd8\xff\xe0" + texto.encode("utf-8")


def ruta_redactada(evidencia_id: str) -> str:
    return f"{evidencia_id}/{evidencia_id}/{evidencia_id}_redactada.jpg"


def materia_completo() -> dict[str, Any]:
    """Materia del nivel completo como la arma ``casos_entrenamiento_pendientes``: todo salvo seudónimo y fotos."""
    return {
        "aviso_version": "2026-10-v4",
        "territorio": {"ciudad_id": "05001", "comuna": "La Candelaria", "barrio": "San Benito"},
        "contexto": {"posicion_sol": "dia", "es_dia_habil": True, "es_festivo": False, "weather_code": 3,
                     "tipo_via": "secondary"},
        "reporte": {"tipo_vehiculo_declarado": "moto", "origen_captura": "live"},
        "placa": {"ocr": PLACA, "ocr_confianza": 0.71, "ocr_legible": True, "corregida": {"placa": "ABC124"}},
        "vehiculos": [{"posicion": 1, "evidencia_orden": 1, "es_objetivo": True, "tipo_vehiculo": "moto",
                       "bbox": [0.31, 0.42, 0.22, 0.3], "color": None, "marca": None}],
        "salidas": {
            "clasificaciones": [{"fuente": "neurocnt", "codigo": "C.24", "literal": "e", "confianza": 0.77,
                                 "prompt_version": "neurocnt-evaluacion.v3"}],
            "score": {"score": 81.5, "banda": "aceptar", "calibrado": False},
            "senales": [{"evidencia_orden": 1, "clave": "ela_maximo", "valor": 0.12}],
            "hechos": [{"clave": "conductor.casco", "valor": "ausente", "indeterminado": False, "confianza": 0.9}],
        },
        "retroalimentacion": [{"campo": "placa", "fuente": "ocr", "clave": None, "veredicto": "incorrecto",
                               "valor_corregido": {"placa": "ABC124"}}],
        "decision": {"accion": "aprobar", "codigo_confirmado": "C.24", "literal_confirmado": "e",
                     "categoria_motivo": None},
    }


def materia_reducido() -> dict[str, Any]:
    materia = materia_completo()
    del materia["placa"]
    materia["aviso_version"] = "2026-09-v3"
    materia["retroalimentacion"] = [{"campo": "infraccion", "fuente": "neurocnt", "clave": None,
                                     "veredicto": "correcto", "valor_corregido": None}]
    materia["decision"] = {"accion": "rechazar", "codigo_confirmado": None, "literal_confirmado": None,
                           "categoria_motivo": "evidencia_insuficiente"}
    return materia


def fila_completo(reporte_id: str = REPORTE_A, evidencias: tuple[str, ...] = (EVIDENCIA_A1,), *,
                  con_sha: dict[str, str] | None = None, materia: dict[str, Any] | None = None) -> dict[str, Any]:
    redactadas = []
    for orden, evidencia_id in enumerate(evidencias, start=1):
        item: dict[str, Any] = {"evidencia_id": evidencia_id, "orden": orden, "ruta": ruta_redactada(evidencia_id)}
        if con_sha and evidencia_id in con_sha:
            item["sha256"] = con_sha[evidencia_id]
        redactadas.append(item)
    return {"reporte_id": reporte_id, "nivel": "completo", "materia": materia or materia_completo(),
            "redactadas": redactadas}


def fila_reducido(reporte_id: str = REPORTE_B, **extra: Any) -> dict[str, Any]:
    return {"reporte_id": reporte_id, "nivel": "reducido", "materia": materia_reducido(), "redactadas": None, **extra}


@cache
def _validador(nombre: str):
    from jsonschema import Draft202012Validator, FormatChecker

    esquema = json.loads((ESQUEMAS / f"{nombre}.json").read_text(encoding="utf-8"))
    return Draft202012Validator(esquema, format_checker=FormatChecker())


def _validar(nombre: str, documento) -> None:
    from qtpillo_worker.exportacion_entrenamiento import ErrorCaso

    errores = sorted(_validador(nombre).iter_errors(dict(documento)), key=lambda e: list(e.absolute_path))
    if errores:
        rutas = "; ".join("$" + "".join(f"/{p}" for p in e.absolute_path) + f": no cumple '{e.validator}'"
                          for e in errores[:5])
        raise ErrorCaso(f"{nombre} inválido: {rutas}", codigo="contrato_invalido")


def validador_caso(documento) -> None:
    """``caso_entrenamiento.v1`` publicado en packages/contracts/schemas (el mismo que valida el modelo generado)."""
    _validar("caso_entrenamiento.v1", documento)


def validador_manifiesto(documento) -> None:
    _validar("manifiesto_entrenamiento.v1", documento)


VALIDADORES = (validador_caso, validador_manifiesto)


@dataclass
class RepositorioFalso:
    pendientes: list[dict[str, Any]] = field(default_factory=list)
    retiros: list[dict[str, Any]] = field(default_factory=list)
    llamadas: list[str] = field(default_factory=list)
    registrados: list[dict[str, Any]] = field(default_factory=list)
    confirmados: list[dict[str, Any]] = field(default_factory=list)
    cierres: list[tuple[str, dict[str, Any]]] = field(default_factory=list)
    accesos: list[str] = field(default_factory=list)
    accesos_denegados: set[str] = field(default_factory=set)
    bucket_acceso: str = "evidencias-derivadas"
    tras_confirmar: Callable[["RepositorioFalso"], None] | None = None
    fallar_en: str | None = None

    def _llamada(self, nombre: str) -> None:
        self.llamadas.append(nombre)
        if self.fallar_en == nombre:
            raise RuntimeError(f"{nombre}: base no disponible")

    def abrir_exportacion(self, *, bucket: str, prefijo: str, contrato: str, herramienta_version: str) -> str:
        self._llamada("abrir")
        assert prefijo == "casos/v1/" and contrato == "caso_entrenamiento.v1" and herramienta_version
        return EXPORTACION

    def casos_pendientes(self, limite: int) -> list[dict[str, Any]]:
        self._llamada("pendientes")
        return [dict(fila) for fila in self.pendientes[:limite]]

    def registrar_casos(self, exportacion_id: str, casos) -> None:
        self._llamada("registrar")
        assert exportacion_id == EXPORTACION
        self.registrados.extend(dict(caso) for caso in casos)

    def retiros_pendientes(self) -> list[dict[str, Any]]:
        self._llamada("retiros")
        return [dict(fila) for fila in self.retiros]

    def confirmar_retiros(self, exportacion_id: str, retiros) -> None:
        self._llamada("confirmar")
        self.confirmados.extend(dict(retiro) for retiro in retiros)
        hechos = {retiro["reporte_id"] for retiro in retiros}
        self.retiros = [fila for fila in self.retiros if fila["reporte_id"] not in hechos]
        if self.tras_confirmar:
            self.tras_confirmar(self)

    def cerrar_exportacion(self, exportacion_id: str, *, estado: str, resumen) -> None:
        self._llamada("cerrar")
        self.cierres.append((estado, dict(resumen)))

    def registrar_acceso(self, evidencia_id: str) -> dict[str, Any] | None:
        self._llamada(f"acceso:{evidencia_id}")
        if evidencia_id in self.accesos_denegados:
            return None
        self.accesos.append(evidencia_id)
        return {"bucket": self.bucket_acceso, "ruta_storage": ruta_redactada(evidencia_id), "ttl_segundos": 60}


@dataclass
class StorageFalso:
    contenidos: dict[str, bytes] = field(default_factory=dict)
    descargas: list[tuple[str, str]] = field(default_factory=list)
    repositorio: RepositorioFalso | None = None

    def descargar_origen(self, bucket: str, ruta: str, *, timeout: float = 30) -> bytes:
        evidencia_id = ruta.split("/", 1)[0]
        if self.repositorio is not None:  # el acceso se registra ANTES de descargar
            assert evidencia_id in self.repositorio.accesos, "descarga sin registrar_acceso_evidencia"
        self.descargas.append((bucket, ruta))
        return self.contenidos[evidencia_id]


@dataclass
class Meta:
    tamano: int
    etag: str
    sha256: str | None
    tipo_contenido: str | None


@dataclass
class ObjetosEnMemoria:
    bucket: str = "qtpillo-dataset-pruebas"
    objetos: dict[str, tuple[bytes, str | None, str]] = field(default_factory=dict)
    operaciones: list[tuple[str, str]] = field(default_factory=list)
    fallar: Callable[[str, str], bool] | None = None

    def _op(self, metodo: str, clave: str) -> None:
        self.operaciones.append((metodo, clave))
        if self.fallar and self.fallar(metodo, clave):
            raise RuntimeError(f"{metodo} {clave.split('/', 1)[0]}/…: HTTP 503")

    def poner(self, clave: str, contenido: bytes, *, tipo_contenido: str, sha256: str | None = None) -> str:
        self._op("PUT", clave)
        sha = hashlib.sha256(contenido).hexdigest()
        assert sha256 in (None, sha)
        self.objetos[clave] = (contenido, sha, tipo_contenido)
        return hashlib.md5(contenido).hexdigest()

    def metadatos(self, clave: str) -> Meta | None:
        self._op("HEAD", clave)
        if clave not in self.objetos:
            return None
        contenido, sha, tipo = self.objetos[clave]
        return Meta(len(contenido), hashlib.md5(contenido).hexdigest(), sha, tipo)

    def obtener(self, clave: str, *, max_bytes: int = 8 * 1024 * 1024) -> bytes | None:
        self._op("GET", clave)
        return self.objetos[clave][0] if clave in self.objetos else None

    def borrar(self, clave: str) -> None:
        self._op("DELETE", clave)
        self.objetos.pop(clave, None)

    def claves(self, prefijo: str = "") -> list[str]:
        return sorted(clave for clave in self.objetos if clave.startswith(prefijo))

    def json(self, clave: str) -> dict[str, Any]:
        return json.loads(self.objetos[clave][0])

    def escrituras(self, prefijo: str = "") -> list[str]:
        return [clave for metodo, clave in self.operaciones if metodo == "PUT" and clave.startswith(prefijo)]
