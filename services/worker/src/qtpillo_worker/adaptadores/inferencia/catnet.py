"""CAT-Net v2 splicing/copy-move: frontera aislada y productor shadow (CA9).

El worker Python 3.13 NUNCA importa torch ni CAT-Net: delega a
``runtime-catnet/infer.py`` por subprocess con una línea JSON por stdin/stdout,
CPU-only y sin red. El ``runtime_python`` por defecto es el envoltorio Docker
versionado ``runtime-catnet/runtime_python_docker.py`` (imagen
``CATNET_DOCKER_IMAGE``, sin Python 3.6 en el host); docker o imagen ausentes
fallan cerrado con ``contenedor_no_disponible``. Antes de invocar verifica
runtime, manifiesto, pesos y el shim versionado ``runtime-catnet/catnet_shim.py``
(contrato ``catnet_shim.v1``) contra el SHA atestado en el manifiesto local; un
hash discordante desactiva el productor con ``revision_no_autorizada``.

El productor produce ``splicing_prob`` en shadow: valor, mapa y área son
observables; peso, contribución, veto y umbral son cero/null. El mapa se publica
por callbacks inyectados (Storage + registro) y su UUID se enlaza en
``evidencia_salida_id``/``detalle.mapa_evidencia_id``. Si el registro falla, se
compensa el objeto subido y la medición queda fallida sin valor ni referencia.
Un reintento de la corrida reutiliza el mapa ya registrado del mismo original y
modelo cuando sus bytes coinciden (SHA-256); si difieren, la medición queda
fallida con ``mapa_registrado_distinto`` y el mapa registrado no se toca.

Sin subprocess real, sin pesos y sin red en la suite normal: runner, reloj,
Storage y registro se inyectan.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import math
import os
import shutil
import subprocess
import tempfile
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Mapping, Optional

REVISION_CODIGO = "331b8059c3f55efec1d9075de79dd153413f2061"
MODELO_CLAVE = "splicing-catnet"
PRODUCTOR_ID = "catnet_splicing_shadow"
PESOS_CLAVE = "CAT_full_v2"
SHIM_NOMBRE = "catnet_shim.py"
SHIM_CONTRATO = "catnet_shim.v1"
EXPLICACION = "indicios compatibles con manipulación local (splicing o clonado)"
TIMEOUT_MS_POR_EVIDENCIA = 150000
TIMEOUT_MS_CORRIDA = 450000
MAX_MAPA_BYTES = 2 * 1024 * 1024
MAPA_MAX_LADO_PX = 1024
CORTE_LOCALIZACION = 0.5
CATEGORIAS_FORENSES = ("splicing", "copy_move")

# Margen que el productor debe dejar al resto del Worker y presupuesto mínimo
# por debajo del cual no se inventa una corrida acotada: CAT se desactiva.
MARGEN_WORKER_MS = 90000
PRESUPUESTO_MINIMO_MS = 1000

# Runtime congelado aprobado: el padre exige que la atestación local lo declare
# exactamente así antes de inferir (Python 3.6.x, torch 1.1.0, torchvision
# 0.3.0, CPU-only). No se autoriza rama flotante ni versión distinta.
FREEZE_PYTHON = "3.6."
FREEZE_TORCH = "1.1.0"
FREEZE_TORCHVISION = "0.3.0"

# Códigos cerrados y seguros: nunca se colapsan entre sí ni se ocultan como
# resultado favorable.
CODS = {
    "desactivada": "desactivada_por_configuracion",
    "revision_no_autorizada": "revision_no_autorizada",
    "dependencia_incompatible": "dependencia_incompatible",
    "runtime_no_verificado": "runtime_no_verificado",
    "presupuesto_incompatible": "presupuesto_incompatible",
    "original_ausente": "original_ausente",
    "formato_no_soportado": "formato_no_soportado_catnet",
    "timeout": "timeout",
    "contenedor_no_disponible": "contenedor_no_disponible",
    "salida_invalida": "salida_invalida",
    "fallo_interno": "fallo_productor",
    "compensacion": "registro_derivada_fallido",
    "mapa_distinto": "mapa_registrado_distinto",
}

CAMPOS_EXITO = (
    "ok", "revision_codigo", "revision_pesos_sha256", "indicador",
    "area_sospechosa_pct", "mapa_png_b64", "ancho_px", "alto_px", "duracion_ms",
)
CAMPOS_FALLO = ("ok", "codigo")


class CATNetError(RuntimeError):
    """Fallo de la frontera CAT-Net con código cerrado y seguro."""

    def __init__(self, codigo: str, *, estado: str = "fallida") -> None:
        super().__init__(codigo)
        self.codigo = codigo
        self.estado = estado


@dataclass(frozen=True)
class ConfiguracionCATNet:
    runtime_dir: str = ""
    runtime_python: str = ""
    source_dir: str = ""
    pesos: str = ""
    manifiesto: str = ""
    timeout_ms: int = TIMEOUT_MS_POR_EVIDENCIA
    timeout_ms_corrida: int = TIMEOUT_MS_CORRIDA
    num_threads: int = 4
    # Causa estable cuando el presupuesto no puede respetar el margen del Worker.
    # No vacío = productor desactivado: nunca se corre con un timeout por encima
    # del margen ni se degrada silenciosamente a un valor fabricado.
    motivo_presupuesto: str = ""

    @property
    def activa(self) -> bool:
        return bool(
            self.runtime_dir and self.source_dir and self.pesos and self.manifiesto
            and not self.motivo_presupuesto
        )


def presupuesto_catnet(
    timeout_ms: int, *, max_run_seconds: float | int | str | None,
) -> tuple[int, str]:
    """Presupuesto efectivo (por evidencia y por corrida) y causa si no es apto.

    El presupuesto nunca excede ``TIMEOUT_MS_CORRIDA`` ni
    ``WORKER_MAX_RUN_SECONDS*1000 - MARGEN_WORKER_MS``. Si el margen del Worker
    deja menos de ``PRESUPUESTO_MINIMO_MS`` devuelve ``(0, causa)`` para que la
    frontera quede desactivada en vez de correr por encima del margen.
    """
    try:
        limite = min(
            TIMEOUT_MS_CORRIDA,
            int(float(max_run_seconds) * 1000) - MARGEN_WORKER_MS,
        )
    except (TypeError, ValueError):
        limite = TIMEOUT_MS_CORRIDA
    if limite < PRESUPUESTO_MINIMO_MS:
        return 0, CODS["presupuesto_incompatible"]
    try:
        solicitado = int(timeout_ms)
    except (TypeError, ValueError):
        solicitado = TIMEOUT_MS_POR_EVIDENCIA
    if solicitado <= 0:
        solicitado = TIMEOUT_MS_POR_EVIDENCIA
    return min(solicitado, limite), ""


def configuracion_validada(
    *,
    runtime_dir: str = "",
    runtime_python: str = "",
    source_dir: str = "",
    pesos: str = "",
    manifiesto: str = "",
    timeout_ms: int = TIMEOUT_MS_POR_EVIDENCIA,
    num_threads: int = 4,
    max_run_seconds: float | int | str | None = None,
) -> ConfiguracionCATNet:
    """Única construcción validada de la configuración productiva de CAT-Net.

    El resolver de entorno y el wiring del worker pasan por aquí: el presupuesto
    se acota contra el margen del Worker *antes* de habilitar el productor y un
    presupuesto incompatible lo deja desactivado con causa estable.
    """
    presupuesto, motivo = presupuesto_catnet(timeout_ms, max_run_seconds=max_run_seconds)
    try:
        threads = int(num_threads)
    except (TypeError, ValueError):
        threads = 4
    efectivo = presupuesto or TIMEOUT_MS_POR_EVIDENCIA
    return ConfiguracionCATNet(
        runtime_dir=runtime_dir, runtime_python=runtime_python, source_dir=source_dir,
        pesos=pesos, manifiesto=manifiesto, timeout_ms=efectivo,
        timeout_ms_corrida=efectivo, num_threads=max(1, min(8, threads)),
        motivo_presupuesto=motivo,
    )


def resolver_configuracion(env: Mapping[str, str] | None = None) -> ConfiguracionCATNet:
    """Resuelve la configuración del runtime desde entorno. Sin defaults ocultos."""
    env = os.environ if env is None else env
    runtime_dir = str(env.get("CATNET_RUNTIME_DIR", "")).strip()
    source_dir = str(env.get("CATNET_SOURCE_DIR", "")).strip()
    pesos = str(env.get("CATNET_PESOS", "")).strip()
    manifiesto = str(env.get("CATNET_MANIFIESTO", "")).strip()
    python_bin = str(env.get("CATNET_RUNTIME_PYTHON", "")).strip() or (
        os.path.join(runtime_dir, "runtime_python_docker.py") if runtime_dir else ""
    )
    try:
        timeout = int(env.get("CATNET_TIMEOUT_MS", str(TIMEOUT_MS_POR_EVIDENCIA)))
    except (TypeError, ValueError):
        timeout = TIMEOUT_MS_POR_EVIDENCIA
    try:
        threads = int(env.get("CATNET_NUM_THREADS", "4"))
    except (TypeError, ValueError):
        threads = 4
    return configuracion_validada(
        runtime_dir=runtime_dir, runtime_python=python_bin, source_dir=source_dir,
        pesos=pesos, manifiesto=manifiesto, timeout_ms=timeout,
        num_threads=threads, max_run_seconds=env.get("WORKER_MAX_RUN_SECONDS", "540"),
    )


def validar_runtime_freeze(freeze: Mapping[str, Any]) -> str:
    """Causa estable si el freeze atestado no es el runtime aprobado.

    Vacío/ausente -> ``runtime_no_verificado`` (no hay atestación que exigir).
    Presente pero discordante -> ``dependencia_incompatible``. Cadena vacía =
    el runtime congelado es exactamente el aprobado.
    """
    if not isinstance(freeze, Mapping) or not freeze:
        return CODS["runtime_no_verificado"]
    if not str(freeze.get("python", "")).strip().startswith(FREEZE_PYTHON):
        return CODS["dependencia_incompatible"]
    if str(freeze.get("torch", "")).strip() != FREEZE_TORCH:
        return CODS["dependencia_incompatible"]
    if str(freeze.get("torchvision", "")).strip() != FREEZE_TORCHVISION:
        return CODS["dependencia_incompatible"]
    if bool(freeze.get("cuda", False)):
        return CODS["dependencia_incompatible"]
    return ""


@dataclass(frozen=True)
class ManifiestoCATNet:
    """Atestación local autorizada de código y pesos. Fail-closed si falta algo."""

    revision_codigo: str
    pesos_sha256: str
    pesos_tamano_bytes: int
    shim_sha256: str
    licencia_codigo: str
    licencia_pesos: str
    evidencia_licencia: str
    aprobador: str
    aprobado_en: str
    runtime_freeze: Mapping[str, Any] = field(default_factory=dict)

    @classmethod
    def cargar(cls, ruta: str) -> "ManifiestoCATNet":
        try:
            with open(ruta, encoding="utf-8") as fh:
                bruto = json.load(fh)
        except Exception as exc:  # noqa: BLE001
            raise CATNetError(CODS["revision_no_autorizada"]) from exc
        if not isinstance(bruto, dict):
            raise CATNetError(CODS["revision_no_autorizada"])
        requeridos = (
            "revision_codigo", "pesos_sha256", "shim_sha256",
            "licencia_codigo", "licencia_pesos", "evidencia_licencia",
            "aprobador", "aprobado_en",
        )
        for clave in requeridos:
            valor = bruto.get(clave)
            if not isinstance(valor, str) or not valor.strip() or valor.strip().upper() in {
                "NO_APTO", "PENDIENTE", "PLACEHOLDER", "TODO",
            }:
                raise CATNetError(CODS["revision_no_autorizada"])
        sha = str(bruto.get("pesos_sha256", "")).strip().lower()
        if len(sha) != 64 or any(c not in "0123456789abcdef" for c in sha):
            raise CATNetError(CODS["revision_no_autorizada"])
        shim_sha = str(bruto.get("shim_sha256", "")).strip().lower()
        if len(shim_sha) != 64 or any(c not in "0123456789abcdef" for c in shim_sha):
            raise CATNetError(CODS["revision_no_autorizada"])
        try:
            tamano = int(bruto.get("pesos_tamano_bytes"))
        except (TypeError, ValueError) as exc:
            raise CATNetError(CODS["revision_no_autorizada"]) from exc
        if tamano <= 0:
            raise CATNetError(CODS["revision_no_autorizada"])
        if str(bruto.get("revision_codigo")) != REVISION_CODIGO:
            raise CATNetError(CODS["revision_no_autorizada"])
        return cls(
            revision_codigo=str(bruto["revision_codigo"]),
            pesos_sha256=sha,
            pesos_tamano_bytes=tamano,
            shim_sha256=shim_sha,
            licencia_codigo=str(bruto["licencia_codigo"]),
            licencia_pesos=str(bruto["licencia_pesos"]),
            evidencia_licencia=str(bruto["evidencia_licencia"]),
            aprobador=str(bruto["aprobador"]),
            aprobado_en=str(bruto["aprobado_en"]),
            runtime_freeze=dict(bruto.get("runtime_freeze", {}) or {}),
        )


def _sha256_archivo(ruta: str) -> str:
    digest = hashlib.sha256()
    with open(ruta, "rb") as fh:
        while True:
            bloque = fh.read(65536)
            if not bloque:
                break
            digest.update(bloque)
    return digest.hexdigest()


def entorno_child_catnet(timeout_ms: int, directorio_temporal: str) -> dict[str, str]:
    """Entorno explícito del child: sin credenciales del worker.

    El child decodifica bytes del ciudadano con Python 3.6 y Pillow 8.4; recibe solo
    lo necesario para arrancar, las variables ``CATNET_*`` sin nombre de secreto, las
    del cliente Docker (envoltorio de desarrollo), el techo de píxeles de OpenCV y su
    directorio temporal (``TMPDIR``). El envoltorio Docker deriva su `timeout`
    interno de ``CATNET_CHILD_TIMEOUT_MS`` para matar el contenedor antes que el
    plazo del padre; sin él falla cerrado con `fallo_interno`.
    """
    from neuralmask.entorno_subproceso import VARIABLES_DOCKER, entorno_minimo

    return entorno_minimo(
        prefijos=("CATNET_",),
        nombres=VARIABLES_DOCKER,
        extra={
            "CATNET_CHILD_TIMEOUT_MS": str(max(1, int(timeout_ms))),
            "TMPDIR": directorio_temporal,
            "TMP": directorio_temporal,
            "TEMP": directorio_temporal,
        },
    )


@dataclass
class FronteraCATNet:
    """Verifica runtime/manifiesto/pesos y ejecuta el child aislado.

    ``runner`` es inyectable: recibe el pedido y retorna la respuesta cruda del
    child (dict). El default arranca el subprocess real.
    """

    configuracion: ConfiguracionCATNet
    runner: Optional[Callable[[dict[str, Any], float], dict[str, Any]]] = None
    reloj: Callable[[], float] = time.perf_counter
    manifiesto_loader: Callable[[str], ManifiestoCATNet] = ManifiestoCATNet.cargar

    def verificar(self) -> ManifiestoCATNet:
        cfg = self.configuracion
        if cfg.motivo_presupuesto:
            raise CATNetError(cfg.motivo_presupuesto, estado="desactivada")
        if not cfg.activa:
            raise CATNetError(CODS["desactivada"], estado="desactivada")
        if not os.path.isfile(cfg.manifiesto):
            raise CATNetError(CODS["revision_no_autorizada"], estado="desactivada")
        manifiesto = self.manifiesto_loader(cfg.manifiesto)
        # El runtime aislado no se autoriza por confianza: la atestación local
        # debe declarar exactamente el freeze aprobado antes de inferir.
        causa_freeze = validar_runtime_freeze(manifiesto.runtime_freeze)
        if causa_freeze:
            raise CATNetError(causa_freeze, estado="desactivada")
        if not os.path.isfile(cfg.pesos):
            raise CATNetError(CODS["dependencia_incompatible"], estado="desactivada")
        if os.path.getsize(cfg.pesos) != manifiesto.pesos_tamano_bytes:
            raise CATNetError(CODS["dependencia_incompatible"], estado="desactivada")
        if _sha256_archivo(cfg.pesos) != manifiesto.pesos_sha256:
            raise CATNetError(CODS["dependencia_incompatible"], estado="desactivada")
        if not os.path.isfile(os.path.join(cfg.runtime_dir, "infer.py")):
            raise CATNetError(CODS["desactivada"], estado="desactivada")
        shim = os.path.join(cfg.runtime_dir, SHIM_NOMBRE)
        if not os.path.isfile(shim):
            raise CATNetError(CODS["revision_no_autorizada"], estado="desactivada")
        if _sha256_archivo(shim) != manifiesto.shim_sha256:
            raise CATNetError(CODS["revision_no_autorizada"], estado="desactivada")
        if not (os.path.isfile(cfg.runtime_python) and os.access(cfg.runtime_python, os.X_OK)):
            raise CATNetError(CODS["desactivada"], estado="desactivada")
        return manifiesto

    def _runner_default(self, pedido: dict[str, Any], timeout_ms: int) -> dict[str, Any]:
        cfg = self.configuracion
        # El padre crea el directorio temporal del child y lo borra siempre: si el
        # timeout mata al child, la copia efímera del original no queda en /tmp.
        temporal = tempfile.mkdtemp(prefix="qtpillo-catnet-")
        try:
            proc = subprocess.run(
                [cfg.runtime_python, os.path.join(cfg.runtime_dir, "infer.py")],
                input=json.dumps(pedido), capture_output=True, text=True,
                timeout=max(1, timeout_ms) / 1000.0,
                env=entorno_child_catnet(timeout_ms, temporal),
            )
        except subprocess.TimeoutExpired as exc:
            raise CATNetError(CODS["timeout"], estado="fallida") from exc
        except Exception as exc:  # noqa: BLE001
            raise CATNetError(CODS["desactivada"], estado="desactivada") from exc
        finally:
            shutil.rmtree(temporal, ignore_errors=True)
        salida = (proc.stdout or "").strip().splitlines()
        if not salida:
            raise CATNetError(CODS["salida_invalida"])
        try:
            respuesta = json.loads(salida[-1])
        except Exception as exc:  # noqa: BLE001
            raise CATNetError(CODS["salida_invalida"]) from exc
        if not isinstance(respuesta, dict):
            raise CATNetError(CODS["salida_invalida"])
        return respuesta

    def inferir(
        self, imagen_bytes: bytes, *, mime: str, timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Ejecuta el child y valida su salida cerrada. Nunca confía en el child."""
        if mime != "image/jpeg":
            raise CATNetError(CODS["formato_no_soportado"], estado="no_evaluable")
        if not imagen_bytes:
            raise CATNetError(CODS["original_ausente"], estado="no_evaluable")
        manifiesto = self.verificar()
        pedido = {
            "imagen_b64": base64.b64encode(bytes(imagen_bytes)).decode("ascii"),
            "pesos": self.configuracion.pesos,
            "source_dir": self.configuracion.source_dir,
            "num_threads": self.configuracion.num_threads,
            "corte_localizacion": CORTE_LOCALIZACION,
            "mapa_max_lado_px": MAPA_MAX_LADO_PX,
        }
        solicitado = self.configuracion.timeout_ms if timeout_ms is None else int(timeout_ms)
        if solicitado <= 0:
            raise CATNetError(CODS["timeout"], estado="fallida")
        timeout_ms_final = min(solicitado, TIMEOUT_MS_POR_EVIDENCIA, self.configuracion.timeout_ms)
        inicio = self.reloj()
        respuesta = (self.runner or self._runner_default)(pedido, timeout_ms_final)
        duracion_propia_ms = (self.reloj() - inicio) * 1000.0
        if not isinstance(respuesta, dict) or respuesta.get("ok") is not True:
            codigo = respuesta.get("codigo") if isinstance(respuesta, dict) else None
            if codigo in CODS.values():
                raise CATNetError(codigo)
            raise CATNetError(CODS["salida_invalida"])
        return self._validar_salida(respuesta, manifiesto, duracion_propia_ms)

    def _validar_salida(
        self, respuesta: dict[str, Any], manifiesto: ManifiestoCATNet,
        duracion_propia_ms: float,
    ) -> dict[str, Any]:
        if set(respuesta) != set(CAMPOS_EXITO):
            raise CATNetError(CODS["salida_invalida"])
        if respuesta.get("revision_codigo") != REVISION_CODIGO:
            raise CATNetError(CODS["revision_no_autorizada"])
        if respuesta.get("revision_pesos_sha256") != manifiesto.pesos_sha256:
            raise CATNetError(CODS["salida_invalida"])
        indicador = respuesta.get("indicador")
        area = respuesta.get("area_sospechosa_pct")
        for valor in (indicador, area):
            if isinstance(valor, bool) or not isinstance(valor, (int, float)) or not math.isfinite(float(valor)):
                raise CATNetError(CODS["salida_invalida"])
        if not 0.0 <= float(indicador) <= 1.0:
            raise CATNetError(CODS["salida_invalida"])
        if not 0.0 <= float(area) <= 100.0:
            raise CATNetError(CODS["salida_invalida"])
        ancho = respuesta.get("ancho_px")
        alto = respuesta.get("alto_px")
        if any(isinstance(v, bool) or not isinstance(v, int) or v <= 0 for v in (ancho, alto)):
            raise CATNetError(CODS["salida_invalida"])
        try:
            png = base64.b64decode(str(respuesta.get("mapa_png_b64")), validate=True)
        except (binascii.Error, ValueError) as exc:
            raise CATNetError(CODS["salida_invalida"]) from exc
        if not png or len(png) > MAX_MAPA_BYTES or not png.startswith(b"\x89PNG\r\n\x1a\n"):
            raise CATNetError(CODS["salida_invalida"])
        if max(int(ancho), int(alto)) > MAPA_MAX_LADO_PX:
            raise CATNetError(CODS["salida_invalida"])
        duracion = respuesta.get("duracion_ms")
        if isinstance(duracion, bool) or not isinstance(duracion, (int, float)) or not math.isfinite(float(duracion)) or float(duracion) < 0:
            raise CATNetError(CODS["salida_invalida"])
        return {
            "indicador": round(float(indicador), 6),
            "area_sospechosa_pct": round(float(area), 6),
            "mapa_png": png,
            "ancho_px": int(ancho),
            "alto_px": int(alto),
            "duracion_ms": round(float(duracion), 2),
            "revision_codigo": REVISION_CODIGO,
            "revision_pesos_sha256": manifiesto.pesos_sha256,
        }


# Estados crudos fail-closed del detector -> estado del contrato de señales.
# El contrato solo admite ``ESTADOS_SENAL`` ("evaluada|shadow|omitida|fallida",
# contratos.py:80) y ``score.calcular_evidencia`` lo valida antes de serializar.
# Mismo criterio que el precedente ``ia_generada._medicion``
# (ia_generada.py:302-309): ``no_evaluable``/``desactivada`` se publican como
# ``omitida`` y ``fallida`` se conserva. El estado crudo queda en
# ``detalle.estado_detector`` para no perder la causa.
ESTADOS_DETECTOR_A_CONTRATO = {
    "no_evaluable": "omitida",
    "desactivada": "omitida",
    "fallida": "fallida",
}


def _medicion_no_evaluable(
    clave: str, estado: str, causa: str, modelo_id: str, origen_dato: str,
) -> dict[str, Any]:
    return {
        "clave": clave,
        "familia": "splicing",
        "estado": ESTADOS_DETECTOR_A_CONTRATO.get(estado, "fallida"),
        "motivo_omision": (
            "recurso_no_accesible" if causa in (
                CODS["timeout"], CODS["contenedor_no_disponible"],
            )
            else "desactivada_por_configuracion" if estado == "desactivada"
            else "dato_ausente" if estado == "no_evaluable"
            else "error_modelo"
        ),
        "valor": None,
        "valor_bool": None,
        "confianza": None,
        "modelo_id": modelo_id,
        "explicacion": "splicing no evaluable: causa segura registrada",
        "detalle": {
            "estado_detector": estado,
            "causa": causa,
            "modo": "shadow",
            "pipeline": "v9",
            "productor_id": PRODUCTOR_ID,
            "revision_modelo": REVISION_CODIGO,
            "origen_dato": origen_dato,
        },
    }


JPEG_MAGIC = bytes((0xFF, 0xD8, 0xFF))


class CATNetProductor:
    """Productor local de splicing por evidencia, en shadow y fail-closed."""

    def __init__(
        self,
        *,
        frontera: FronteraCATNet,
        modelo_id: str,
        origen_dato: str = "real",
        escribir_derivada: Optional[Callable[..., dict]] = None,
        confirmar_registro: Optional[Callable[[dict], dict]] = None,
        borrar_derivada: Optional[Callable[[str], None]] = None,
        consultar_mapa: Optional[Callable[[str, str], Optional[dict]]] = None,
        log: Optional[Callable[[str], None]] = None,
    ) -> None:
        self.frontera = frontera
        self.modelo_id = modelo_id
        self.origen_dato = origen_dato
        self.escribir_derivada = escribir_derivada
        self.confirmar_registro = confirmar_registro
        self.borrar_derivada = borrar_derivada
        # (evidencia_id, modelo_id) -> {"id", "sha256"} del mapa ya registrado, o None.
        self.consultar_mapa = consultar_mapa
        self.log = log or (lambda _mensaje: None)

    def __call__(self, contextos: dict[str, dict[str, Any]]) -> dict[str, Any]:
        mediciones: dict[str, list[dict[str, Any]]] = {}
        artefactos: list[dict[str, Any]] = []
        evaluadas = 0
        fallidas = 0
        latencias: list[float] = []
        inicio_corrida = self.frontera.reloj()
        for evidencia_id, ctx in contextos.items():
            restante = (
                self.frontera.configuracion.timeout_ms_corrida
                - (self.frontera.reloj() - inicio_corrida) * 1000.0
            )
            if restante <= 0:
                medicion, artefacto = _medicion_no_evaluable(
                    "splicing_prob", "fallida", CODS["timeout"], self.modelo_id,
                    str(ctx.get("origen_dato", self.origen_dato) or self.origen_dato),
                ), None
            else:
                medicion, artefacto = self._evaluar(
                    evidencia_id, ctx, timeout_ms=int(restante),
                )
            mediciones[evidencia_id] = [medicion]
            if artefacto is not None:
                artefactos.append(artefacto)
            if medicion["estado"] == "shadow":
                evaluadas += 1
            else:
                fallidas += 1
            latencias.append(float((medicion.get("detalle") or {}).get("duracion_ms") or 0.0))
        return {
            "mediciones_por_evidencia": mediciones,
            "artefactos": artefactos,
            "embeddings": [],
            "metricas": {
                "evaluadas": evaluadas,
                "fallidas": fallidas,
                "latencia_p50_ms": round(sorted(latencias)[len(latencias) // 2], 3) if latencias else 0.0,
                "latencia_max_ms": round(max(latencias, default=0.0), 3),
                "revision_modelo": REVISION_CODIGO,
            },
        }

    def _evaluar(
        self, evidencia_id: str, ctx: dict[str, Any], timeout_ms: int | None = None,
    ) -> tuple[dict[str, Any], Optional[dict[str, Any]]]:
        origen = str(ctx.get("origen_dato", self.origen_dato) or self.origen_dato)
        original = ctx.get("original")
        if not isinstance(original, (bytes, bytearray)) or not original:
            return _medicion_no_evaluable(
                "splicing_prob", "no_evaluable", CODS["original_ausente"],
                self.modelo_id, origen,
            ), None
        # Los insumos del perfil son solo el original: el formato se decide por
        # magic bytes, nunca por un MIME declarado que el productor no recibe.
        mime = "image/jpeg" if bytes(original[:3]) == JPEG_MAGIC else ""
        if mime != "image/jpeg":
            # No se recomprime otro formato: fabricaría la huella medida.
            return _medicion_no_evaluable(
                "splicing_prob", "no_evaluable", CODS["formato_no_soportado"],
                self.modelo_id, origen,
            ), None
        try:
            salida = self.frontera.inferir(bytes(original), mime=mime, timeout_ms=timeout_ms)
        except CATNetError as exc:
            return _medicion_no_evaluable(
                "splicing_prob", exc.estado, exc.codigo, self.modelo_id, origen,
            ), None
        except Exception:  # noqa: BLE001 — nunca se oculta como indicador bajo
            return _medicion_no_evaluable(
                "splicing_prob", "fallida", CODS["fallo_interno"],
                self.modelo_id, origen,
            ), None
        return self._publicar(evidencia_id, salida, origen)

    def _publicar(
        self, evidencia_id: str, salida: dict[str, Any], origen: str,
    ) -> tuple[dict[str, Any], Optional[dict[str, Any]]]:
        # Un reintento de la corrida encuentra el mapa que un intento anterior ya subió
        # y registró (uno por original y modelo). Si los bytes medidos ahora son los
        # mismos, se enlaza ese mapa sin volver a subirlo; si difieren, no se sobrescribe
        # ni se enlaza un mapa que no corresponde a esta medición.
        if self.consultar_mapa is not None:
            try:
                existente = self.consultar_mapa(evidencia_id, self.modelo_id)
            except Exception:  # noqa: BLE001 — sin consulta no se decide a ciegas
                return _medicion_no_evaluable(
                    "splicing_prob", "fallida", CODS["fallo_interno"],
                    self.modelo_id, origen,
                ), None
            if existente:
                if existente.get("sha256") != hashlib.sha256(salida["mapa_png"]).hexdigest():
                    return _medicion_no_evaluable(
                        "splicing_prob", "fallida", CODS["mapa_distinto"],
                        self.modelo_id, origen,
                    ), None
                return self._medicion_shadow(salida, origen, str(existente["id"])), None
        ruta = None
        artefacto = None
        try:
            if self.escribir_derivada is None or self.confirmar_registro is None:
                raise CATNetError(CODS["fallo_interno"])
            artefacto = self.escribir_derivada(
                evidencia_id, "mapa_forense", salida["mapa_png"],
                ancho_px=salida["ancho_px"], alto_px=salida["alto_px"],
                modelo_id=self.modelo_id, mime="image/png", sufijo="png",
            )
            ruta = str(artefacto["ruta_storage"])
            registro = self.confirmar_registro(artefacto)
            mapa_id = str(registro.get("id") or "")
            if not mapa_id:
                raise CATNetError(CODS["compensacion"])
        except CATNetError as exc:
            self._compensar(ruta)
            return _medicion_no_evaluable(
                "splicing_prob", "fallida", exc.codigo, self.modelo_id, origen,
            ), None
        except Exception:  # noqa: BLE001
            self._compensar(ruta)
            return _medicion_no_evaluable(
                "splicing_prob", "fallida", CODS["fallo_interno"],
                self.modelo_id, origen,
            ), None
        return self._medicion_shadow(salida, origen, mapa_id), artefacto

    def _medicion_shadow(
        self, salida: dict[str, Any], origen: str, mapa_id: str,
    ) -> dict[str, Any]:
        return {
            "clave": "splicing_prob",
            "familia": "splicing",
            "estado": "shadow",
            "motivo_omision": None,
            "valor": salida["indicador"],
            "valor_bool": None,
            "confianza": None,
            "modelo_id": self.modelo_id,
            "explicacion": EXPLICACION,
            "evidencia_salida_id": mapa_id,
            "detalle": {
                "revision_modelo": salida["revision_codigo"],
                "revision_pesos_sha256": salida["revision_pesos_sha256"],
                "estado_detector": "evaluada",
                "causa": None,
                "modo": "shadow",
                "pipeline": "v9",
                "productor_id": PRODUCTOR_ID,
                "categorias_forenses": list(CATEGORIAS_FORENSES),
                "indicador_agregacion": "percentil_99",
                "formato_entrada": "jpeg",
                "area_sospechosa_pct": salida["area_sospechosa_pct"],
                "mapa_evidencia_id": mapa_id,
                "duracion_ms": salida["duracion_ms"],
                "origen_dato": origen,
            },
        }

    def _compensar(self, ruta: Optional[str]) -> None:
        if ruta and self.borrar_derivada is not None:
            try:
                self.borrar_derivada(ruta)
            except Exception:  # noqa: BLE001 — best effort
                self.log("compensacion_derivada_fallida")


def productor_catnet_desactivado(
    contextos: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Stub fail-closed para modo desactivado: nunca fabrica un cero neutral."""
    mediciones = {
        evidencia_id: [
            _medicion_no_evaluable(
                "splicing_prob", "desactivada", CODS["desactivada"],
                "00000000-0000-4000-8000-000000000000",
                str(ctx.get("origen_dato", "real")),
            )
        ]
        for evidencia_id, ctx in contextos.items()
    }
    return {
        "mediciones_por_evidencia": mediciones,
        "embeddings": [], "artefactos": [],
        "metricas": {"estado_detector": "desactivada"},
    }


__all__ = [
    "CATEGORIAS_FORENSES",
    "CAMPOS_EXITO",
    "CAMPOS_FALLO",
    "CATNetError",
    "CATNetProductor",
    "CODS",
    "ConfiguracionCATNet",
    "CORTE_LOCALIZACION",
    "EXPLICACION",
    "FREEZE_PYTHON",
    "FREEZE_TORCH",
    "FREEZE_TORCHVISION",
    "FronteraCATNet",
    "MAPA_MAX_LADO_PX",
    "MARGEN_WORKER_MS",
    "MAX_MAPA_BYTES",
    "MODELO_CLAVE",
    "ManifiestoCATNet",
    "PESOS_CLAVE",
    "PRESUPUESTO_MINIMO_MS",
    "PRODUCTOR_ID",
    "REVISION_CODIGO",
    "SHIM_CONTRATO",
    "SHIM_NOMBRE",
    "TIMEOUT_MS_CORRIDA",
    "TIMEOUT_MS_POR_EVIDENCIA",
    "configuracion_validada",
    "presupuesto_catnet",
    "productor_catnet_desactivado",
    "resolver_configuracion",
    "validar_runtime_freeze",
]
