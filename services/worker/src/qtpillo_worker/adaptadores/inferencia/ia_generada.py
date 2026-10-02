"""Productor remoto gobernado de indicios de imagen generada por IA (shadow).

El adaptador es la única frontera entre la evidencia original y un proveedor
remoto OpenAI-compatible. No decide activación, umbral ni peso: emite un
indicador continuo no calibrado en ``estado=shadow`` con valor y confianza
crudos, y deja score/peso/contribución en cero.

Gobierno: autorización persistida, aceptación de smoke, reserva previa,
request único, caché reproducible y cierre de transferencia. Sin autorización,
aceptación o destino HTTPS no se construye ni envía el request, y el destino de
la autorización debe estar además en la allowlist de hosts del proveedor dueño
de la clave: la base decide a quién se transfiere, el worker acota a dónde puede
viajar cada clave. Los buffers del original y la respuesta se liberan en
``finally`` y nunca se incluyen en los resultados ni en los logs.
"""

from __future__ import annotations

import base64
import hashlib
import logging
import math
import time
import uuid
from concurrent.futures import ThreadPoolExecutor, TimeoutError
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

from ...config import HOSTS_APROBADOS_INNTI_DEV, HOSTS_APROBADOS_OPENCODE_GO
from .innti_http import destino_https_aprobado
from .resiliencia import timeout_acotado_s

log = logging.getLogger(__name__)

SERVICIO_IA_GENERADA = "innti-dev"
SERVICIO_SECUNDARIO_IA_GENERADA = "deepseek-v4-flash-vision-exp"

#: Hosts a los que puede viajar la clave de cada proveedor de IA generada. La
#: clave de un candidato solo va al gateway de su proveedor: `innti-dev` al de
#: Quipux y el secundario (retirado, solo smoke/benchmark opt-in) al de OpenCode
#: Go. Un servicio fuera de la tabla no tiene destino aprobado.
HOSTS_APROBADOS_IA_GENERADA: dict[str, frozenset[str]] = {
    SERVICIO_IA_GENERADA: HOSTS_APROBADOS_INNTI_DEV,
    SERVICIO_SECUNDARIO_IA_GENERADA: HOSTS_APROBADOS_OPENCODE_GO,
}


def hosts_aprobados_ia_generada(servicio: str) -> frozenset[str]:
    """Allowlist de hosts del proveedor de ``servicio``; vacía si no está aprobado."""
    return HOSTS_APROBADOS_IA_GENERADA.get(servicio, frozenset())


PROMPT_VERSION_IA_GENERADA = "ia-generada.v2"
# El gateway de opencode-go exige un User-Agent propio de la aplicación (no el
# default de la librería HTTP). `httpx` se identifica como `python-httpx/x.y.z`,
# que el gateway no acepta como cliente. Si el proyecto adopta una versión
# canónica, enlazarla acá.
USER_AGENT_IA_GENERADA = "qtpillo-pixelguard-worker/1.0"

# Texto canónico del pedido (revisión ia-generada.v2). Comunicar la semántica de
# cada campo es lo que hace que el proveedor devuelva salidas que `_parsear`
# acepta. Un test fija sha256(PROMPT_IA_GENERADA): cambiar una sola palabra exige
# actualizar el pin de forma deliberada y revisar la versión del prompt.
PROMPT_IA_GENERADA = "\n".join([
    "Analiza la imagen adjunta (si está presente) y decide si muestra o no indicios de haber sido generada por IA.",
    "Devuelve EXCLUSIVAMENTE un objeto JSON con exactamente estas cuatro claves: estado, clasificacion, indicador, confianza.",
    "",
    "Semántica obligatoria:",
    '- estado: "evaluada" si analizaste la imagen y puedes sostener un juicio; "abstencion" si no pudiste analizarla (por ejemplo, si no hay imagen).',
    '- Si estado="evaluada": clasificacion debe ser exactamente "ia_generada" o "no_ia" (nunca null); indicador y confianza deben ser números finitos entre 0 y 1 (nunca null).',
    '- Si estado="abstencion": clasificacion, indicador y confianza deben ser exactamente null.',
    "",
    "Reglas duras:",
    "- No agregues claves adicionales, explicaciones ni markdown.",
    '- estado="evaluada" con clasificacion, indicador o confianza en null es inválido y será rechazado.',
    '- estado="abstencion" con clasificacion, indicador o confianza no-null es inválido y será rechazado.',
    "- indicador = probabilidad estimada [0,1] de que la imagen sea generada por IA; confianza = seguridad [0,1] en tu análisis.",
    "",
    "Devuelve únicamente el JSON.",
])


def revision_autorizada(
    servicio: str, prompt_version: str = PROMPT_VERSION_IA_GENERADA
) -> str:
    """Revisión compuesta exacta que emite un candidato.

    El plan fija una revisión por combinación servicio+prompt
    (``innti-dev+prompt:ia-generada.v2`` y
    ``deepseek-v4-flash-vision-exp+prompt:ia-generada.v2``). Reutilizar la
    revisión de otro candidato rompería la trazabilidad de la aceptación de
    smoke y la clave de caché reproducible.
    """
    return f"{servicio}+prompt:{prompt_version}"


REVISION_IA_GENERADA = revision_autorizada(SERVICIO_IA_GENERADA)
MODELO_IA_GENERADA = SERVICIO_IA_GENERADA
PRODUCTOR_IA_GENERADA = "ia_generada_remota_shadow"
SENAL_IA_GENERADA = "ia_generada_prob"
PIPELINE_IA_GENERADA = "v8"

CLASIFICACIONES_IA = ("ia_generada", "no_ia")
ESTADOS_IA = (
    "evaluada", "abstencion", "no_evaluable", "desactivada",
    "timeout", "servicio_no_disponible", "rechazo", "salida_invalida", "error_interno",
)
CAUSAS_IA = (
    "servicio_no_configurado",
    "proveedor_no_autorizado",
    # El destino HTTPS de la autorización no está en la allowlist de hosts del
    # proveedor dueño de la clave: ni reserva ni request.
    "destino_no_aprobado",
    "aceptacion_pendiente",
    "original_ausente",
    "original_ilegible",
    "timeout",
    "servicio_no_disponible",
    "rechazo",
    "salida_invalida",
    "error_interno",
)
LIMITE_RESPUESTA_BYTES = 65536
MAX_TOKENS = 128

ESQUEMA_SALIDA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "required": ["estado", "clasificacion", "indicador", "confianza"],
    "properties": {
        "estado": {"enum": ["evaluada", "abstencion"]},
        "clasificacion": {"type": ["string", "null"], "enum": ["ia_generada", "no_ia", None]},
        "indicador": {"type": ["number", "null"]},
        "confianza": {"type": ["number", "null"]},
    },
}


class IAGeneradaError(RuntimeError):
    """Error seguro del productor, sin datos del original ni de la respuesta."""

    def __init__(self, causa: str, estado: str = "error_interno") -> None:
        super().__init__("evaluación no disponible")
        self.causa = causa if causa in CAUSAS_IA else "error_interno"
        self.estado = estado if estado in ESTADOS_IA else "error_interno"


@dataclass
class GobiernoIA:
    """Callbacks de gobierno inyectados; ninguno toca red por sí solo."""

    autorizacion: Optional[Callable[[], Optional[dict[str, Any]]]] = None
    aceptacion: Optional[Callable[[str, str, str, str], bool]] = None
    reservar: Optional[Callable[..., Optional[str]]] = None
    cerrar: Optional[Callable[..., None]] = None
    consultar_cache: Optional[Callable[[str, str, str, str, str], Optional[dict[str, Any]]]] = None
    fijar_cache: Optional[Callable[..., Optional[dict[str, Any]]]] = None
    extras: dict[str, Any] = field(default_factory=dict)


def _sha256_original(original: bytes) -> str:
    return hashlib.sha256(original).hexdigest()


def _round(value: float) -> float:
    return round(float(max(0.0, min(1.0, value))), 6)


def _imagen_valida(original: bytes) -> tuple[bool, str]:
    """Valida presencia y legibilidad sin retener el binario."""
    if not original:
        return False, "original_ausente"
    try:
        from PIL import Image  # type: ignore[import-not-found]  # noqa: F401
        from neuralmask.imagen_segura import abrir_imagen
        # Solo JPEG/PNG/WebP y dentro del techo de píxeles; verify() no decodifica.
        with abrir_imagen(original) as imagen:
            imagen.verify()
        return True, ""
    except ImportError:
        # Sin Pillow, un JPEG/PNG firmado sigue siendo reconocible por cabecera.
        if original[:2] == b"\xff\xd8" or original[:8] == b"\x89PNG\r\n\x1a\n":
            return True, ""
        return False, "original_ilegible"
    except Exception:  # noqa: BLE001
        return False, "original_ilegible"


class IAGeneradaRemota:
    """Adaptador OpenAI-compatible gobernado, determinista y fail-closed."""

    def __init__(
        self,
        *,
        servicio: str = SERVICIO_IA_GENERADA,
        revision: str | None = None,
        prompt_version: str = PROMPT_VERSION_IA_GENERADA,
        api_key: str = "",
        transporte: Any = None,
        gobierno: GobiernoIA | None = None,
        monotonic: Callable[[], float] = time.monotonic,
        timeout_ms_por_evidencia: int = 10000,
        timeout_ms_corrida: int = 30000,
        limite_respuesta_bytes: int = LIMITE_RESPUESTA_BYTES,
        validador_imagen: Callable[[bytes], tuple[bool, str]] | None = None,
        version_dataset: str | None = None,
        hosts_aprobados: frozenset[str] | None = None,
    ) -> None:
        if timeout_ms_por_evidencia <= 0 or timeout_ms_corrida <= 0:
            raise ValueError("timeout_ia_generada_invalido")
        self.servicio = servicio
        # Quien elige la clave declara a qué hosts puede viajar; sin declaración
        # rige la allowlist del proveedor del servicio (vacía si no está aprobado).
        self.hosts_aprobados = (
            frozenset(hosts_aprobados) if hosts_aprobados is not None
            else hosts_aprobados_ia_generada(servicio)
        )
        self.revision = revision or revision_autorizada(servicio, prompt_version)
        self.prompt_version = prompt_version
        self._api_key = api_key or ""
        self._transporte = transporte
        self._gobierno = gobierno or GobiernoIA()
        self._monotonic = monotonic
        self.timeout_ms_por_evidencia = timeout_ms_por_evidencia
        self.timeout_ms_corrida = timeout_ms_corrida
        self.limite_respuesta_bytes = limite_respuesta_bytes
        self._validador_imagen = validador_imagen or _imagen_valida
        self.version_dataset = version_dataset

    # -- configuración -----------------------------------------------------
    @property
    def configurado(self) -> bool:
        return bool(self._api_key)

    def __repr__(self) -> str:  # nunca exponer la API key
        return (
            f"IAGeneradaRemota(servicio={self.servicio!r}, revision={self.revision!r}, "
            f"configurado={self.configurado!r})"
        )

    # -- transporte --------------------------------------------------------
    def _cliente(self, timeout_s: float) -> Any:
        import httpx

        return httpx.Client(
            transport=self._transporte, follow_redirects=False, timeout=timeout_s
        )

    def destino_aprobado(self, destino: str) -> bool:
        """El destino de la autorización está en la allowlist del dueño de la clave."""
        return destino_https_aprobado(destino, self.hosts_aprobados)

    def _request(self, original: bytes, destino: str, timeout_s: float) -> Any:
        # La clave solo viaja a un host aprobado, aunque se llame sin pasar por
        # `evaluar` (que ya lo comprobó antes de reservar).
        if not self.destino_aprobado(destino):
            raise IAGeneradaError("destino_no_aprobado")
        # Al proveedor viajan los píxeles, no los metadatos: sin EXIF (GPS exacto,
        # altitud, marca/modelo), XMP, IPTC ni texto, y con el MIME real. Sin
        # reencodificar: la señal forense mide la compresión de los mismos bytes.
        from neuralmask.imagen_segura import ImagenRechazada, quitar_metadatos

        try:
            limpia, mime = quitar_metadatos(original)
        except ImagenRechazada as exc:
            raise IAGeneradaError("original_ilegible") from exc
        cuerpo = {
            "model": self.servicio,
            "temperature": 0,
            "max_tokens": MAX_TOKENS,
            "response_format": {"type": "json_schema", "json_schema": {
                "name": "ia_generada", "strict": True, "schema": ESQUEMA_SALIDA}},
            "messages": [{
                "role": "user",
                "content": [
                    {"type": "text", "text": PROMPT_IA_GENERADA},
                    {"type": "image_url", "image_url": {
                        "url": f"data:{mime};base64," + base64.b64encode(limpia).decode("ascii")}},
                ],
            }],
        }
        cabeceras = {
            "Authorization": f"Bearer {self._api_key}",
            "User-Agent": USER_AGENT_IA_GENERADA,
            # Un UUID nuevo por request: en el benchmark/runtime cada muestra es
            # una conversación independiente de un solo turno. El adaptador ya
            # hace un único request por evidencia, sin reintentos internos.
            "x-opencode-session": str(uuid.uuid4()),
        }
        with self._cliente(timeout_s) as cliente:
            return cliente.post(
                destino.rstrip("/") + "/chat/completions", json=cuerpo, headers=cabeceras
            )

    # -- parsing -----------------------------------------------------------
    @staticmethod
    def _parsear(contenido: bytes) -> tuple[str, Optional[str], Optional[float], Optional[float]]:
        import json

        if len(contenido) > LIMITE_RESPUESTA_BYTES:
            raise IAGeneradaError("salida_invalida", "salida_invalida")
        try:
            documento = json.loads(contenido.decode("utf-8"))
        except Exception as exc:  # noqa: BLE001
            raise IAGeneradaError("salida_invalida", "salida_invalida") from exc
        if not isinstance(documento, dict):
            raise IAGeneradaError("salida_invalida", "salida_invalida")
        elecciones = documento.get("choices")
        if not isinstance(elecciones, list) or not elecciones:
            raise IAGeneradaError("salida_invalida", "salida_invalida")
        mensaje = elecciones[0].get("message", {}) if isinstance(elecciones[0], dict) else {}
        texto = mensaje.get("content") if isinstance(mensaje, dict) else None
        if not isinstance(texto, str):
            raise IAGeneradaError("salida_invalida", "salida_invalida")
        try:
            salida = json.loads(texto)
        except Exception as exc:  # noqa: BLE001
            raise IAGeneradaError("salida_invalida", "salida_invalida") from exc
        if not isinstance(salida, dict) or set(salida) != {"estado", "clasificacion", "indicador", "confianza"}:
            raise IAGeneradaError("salida_invalida", "salida_invalida")
        estado = salida["estado"]
        if estado == "abstencion":
            if any(salida[campo] is not None for campo in ("clasificacion", "indicador", "confianza")):
                raise IAGeneradaError("salida_invalida", "salida_invalida")
            return "abstencion", None, None, None
        if estado != "evaluada" or salida["clasificacion"] not in CLASIFICACIONES_IA:
            raise IAGeneradaError("salida_invalida", "salida_invalida")
        try:
            indicador = float(salida["indicador"])
            confianza = float(salida["confianza"])
        except (TypeError, ValueError) as exc:
            raise IAGeneradaError("salida_invalida", "salida_invalida") from exc
        if not (math.isfinite(indicador) and math.isfinite(confianza)):
            raise IAGeneradaError("salida_invalida", "salida_invalida")
        if not (0.0 <= indicador <= 1.0 and 0.0 <= confianza <= 1.0):
            raise IAGeneradaError("salida_invalida", "salida_invalida")
        return "evaluada", str(salida["clasificacion"]), _round(indicador), _round(confianza)

    # -- resultado ---------------------------------------------------------
    def _detalle(
        self, *, estado_detector: str, causa: Optional[str], origen_dato: str,
        duracion_ms: float, categorias_ia: list[str], clasificacion: Optional[str],
    ) -> dict[str, Any]:
        return {
            "servicio": self.servicio,
            "prompt_version": self.prompt_version,
            "revision_modelo": self.revision,
            "categorias_ia": list(categorias_ia),
            "estado_detector": estado_detector,
            "causa": causa,
            "modo": "shadow",
            "pipeline": PIPELINE_IA_GENERADA,
            "productor_id": PRODUCTOR_IA_GENERADA,
            "origen_dato": origen_dato if origen_dato in ("real", "simulado") else "simulado",
            "duracion_ms": round(max(0.0, duracion_ms), 3),
        }

    def _medicion(
        self, detalle: dict[str, Any], *, valor: Optional[float], confianza: Optional[float],
        estado: str, explicacion: str,
    ) -> dict[str, Any]:
        # El contrato de la evidencia solo admite evaluada|shadow|omitida|fallida.
        # Igual que CA7, toda evaluación intentada se publica como `shadow` con
        # la causa segura en el detalle; solo la desactivación es `omitida`.
        if estado == "desactivada":
            estado_final, motivo = "omitida", "desactivada_por_configuracion"
        else:
            estado_final, motivo = "shadow", None
        return {
            "clave": SENAL_IA_GENERADA,
            "familia": "ia_generada",
            "estado": estado_final,
            "motivo_omision": motivo,
            "valor": valor,
            "valor_bool": None,
            "confianza": confianza,
            "modelo_clave": MODELO_IA_GENERADA,
            "revision_modelo": self.revision,
            "origen_dato": detalle["origen_dato"],
            "explicacion": explicacion,
            "detalle": detalle,
        }

    @staticmethod
    def _estado_desde_causa(causa: str) -> str:
        """Mapea la causa segura al enum cerrado de ``senal_detalle.v1``.

        El contrato solo admite ``evaluada|no_evaluable|desactivada|abstencion|
        fallida``. Toda causa operativa (timeout, servicio no disponible,
        rechazo, salida inválida, error interno) se publica como ``fallida``;
        la causa específica se conserva en ``detalle.causa``. Mismo patrón que
        CA7: la DB nunca recibe un estado fuera del enum.
        """
        # `destino_no_aprobado` no es un estado esperado de configuración sino un
        # desacuerdo entre la autorización de la base y la allowlist del worker:
        # se publica como `fallida` para que la causa quede visible en el detalle
        # persistido (una omisión lo descartaría).
        if causa in ("servicio_no_configurado", "proveedor_no_autorizado", "aceptacion_pendiente"):
            return "desactivada"
        if causa in ("original_ausente", "original_ilegible"):
            return "no_evaluable"
        return "fallida"

    def evaluar(
        self, original: bytes, *, origen_dato: str = "real",
        evidencia_id: Optional[str] = None, muestra_id: Optional[str] = None,
        contexto: str = "corrida",
    ) -> dict[str, Any]:
        """Evalúa una evidencia con gobierno completo y salida segura."""
        inicio = self._monotonic()
        evidencia_id = evidencia_id or ""
        # 1. validar original
        valido, causa = self._validador_imagen(original)
        if not valido:
            return self._no_evaluable(causa, origen_dato, inicio)
        sha = _sha256_original(original)
        # 2. caché reproducible (un hit no abre HTTP ni registra transferencia)
        cache = self._cache_consultar(sha)
        if cache is not None:
            return self._desde_cache(cache, origen_dato, inicio)
        # 3. autorización + aceptación + presupuesto
        try:
            autorizacion = self._gobierno.autorizacion() if self._gobierno.autorizacion else None
        except Exception:  # noqa: BLE001
            autorizacion = None
        if not autorizacion or not autorizacion.get("autorizado", False):
            return self._no_evaluable("proveedor_no_autorizado", origen_dato, inicio)
        if not self.configurado:
            return self._no_evaluable("servicio_no_configurado", origen_dato, inicio)
        destino = str(autorizacion.get("destino_base_url") or "")
        if not destino.startswith("https://"):
            return self._no_evaluable("proveedor_no_autorizado", origen_dato, inicio)
        # La base autoriza el destino; el worker solo deja viajar la clave a los
        # hosts de su proveedor. Fuera de la lista: ni aceptación, ni reserva,
        # ni request (la señal queda fallida con causa estable y visible).
        if not self.destino_aprobado(destino):
            # Solo el servicio: nunca el destino, que podría llevar datos de la base.
            log.warning("ia_generada_destino_no_aprobado servicio=%s", self.servicio)
            return self._no_evaluable("destino_no_aprobado", origen_dato, inicio)
        # El smoke es la evidencia que CREA la aceptación: exigirla antes sería
        # un deadlock (la reserva de smoke está exenta del guard en DB). La
        # aceptación real se consulta para corrida y benchmark.
        if contexto != "smoke" and self._gobierno.aceptacion is not None:
            try:
                aceptado = bool(self._gobierno.aceptacion(
                    self.servicio, self.servicio, self.revision, self.prompt_version))
            except Exception:  # noqa: BLE001
                aceptado = False
            if not aceptado:
                return self._no_evaluable("aceptacion_pendiente", origen_dato, inicio)

        # 4. reservar ANTES de red
        # Sin versión de dataset no hay reserva posible: el RPC la rechazaría
        # (`version_inexistente`) y el resultado observable sería el mismo
        # `no_evaluable`. El wiring documenta el fail-closed (`__main__.py`).
        if self.version_dataset is None:
            return self._no_evaluable("proveedor_no_autorizado", origen_dato, inicio)
        transferencia_id: Optional[str] = None
        if self._gobierno.reservar is not None:
            try:
                transferencia_id = self._gobierno.reservar(
                    version=self.version_dataset, proveedor_nombre=self.servicio,
                    contexto=contexto, muestra_id=muestra_id, servicio=self.servicio,
                    modelo=self.servicio, revision=self.revision,
                    prompt=self.prompt_version, costo_estimado=self._costo_estimado(),
                    datos=["imagen_original", "metadatos_saneados"],
                )
            except Exception:  # noqa: BLE001
                return self._no_evaluable("proveedor_no_autorizado", origen_dato, inicio)
        if transferencia_id is None:
            return self._no_evaluable("proveedor_no_autorizado", origen_dato, inicio)

        # 5. request único
        respuesta: bytes | None = None
        try:
            restante_ms = float(self.timeout_ms_por_evidencia)
            limite_autorizacion = autorizacion.get("limite_segundos")
            if limite_autorizacion is not None:
                try:
                    # El presupuesto del proveedor acota el request aunque el
                    # timeout del perfil sea mayor.
                    restante_ms = min(
                        restante_ms, max(1.0, float(limite_autorizacion) * 1000.0)
                    )
                except (TypeError, ValueError):
                    pass
            # Ni más allá del final de la corrida (WORKER_MAX_RUN_SECONDS).
            restante_ms = timeout_acotado_s(restante_ms / 1000.0) * 1000.0
            if restante_ms <= 0:
                return self._cerrar_con_fallo(transferencia_id, "timeout", origen_dato, inicio)
            salida_http = self._request(original, destino, max(0.001, restante_ms) / 1000.0)
            if salida_http.status_code >= 500:
                return self._cerrar_con_fallo(transferencia_id, "servicio_no_disponible", origen_dato, inicio)
            if salida_http.status_code >= 400:
                return self._cerrar_con_fallo(transferencia_id, "rechazo", origen_dato, inicio)
            respuesta = salida_http.content
        except IAGeneradaError as exc:
            return self._cerrar_con_fallo(transferencia_id, exc.causa, origen_dato, inicio)
        except Exception as exc:  # noqa: BLE001
            import httpx
            if isinstance(exc, httpx.TimeoutException):
                return self._cerrar_con_fallo(transferencia_id, "timeout", origen_dato, inicio)
            return self._cerrar_con_fallo(transferencia_id, "servicio_no_disponible", origen_dato, inicio)
        finally:
            original = b""  # el buffer del request no sobrevive al método
        # 6. validar salida
        try:
            estado, clasificacion, indicador, confianza = self._parsear(respuesta)
        except IAGeneradaError as exc:
            return self._cerrar_con_fallo(transferencia_id, exc.causa, origen_dato, inicio)
        finally:
            respuesta = None

        categorias = [clasificacion] if clasificacion == "ia_generada" else []
        detalle = self._detalle(
            estado_detector=estado, causa=None, origen_dato=origen_dato,
            duracion_ms=(self._monotonic() - inicio) * 1000.0,
            categorias_ia=categorias, clasificacion=clasificacion,
        )
        # 7. fijar caché canónica y cerrar transferencia
        self._cache_fijar(sha, estado, clasificacion, indicador, confianza)
        try:
            self._cerrar(transferencia_id, "abstencion" if estado == "abstencion" else "exito",
                         eliminacion=self._eliminacion_verificada(autorizacion))
        except Exception:  # noqa: BLE001
            # Un cierre que falla deja la transferencia abierta: la evidencia se
            # publica como fallida y la oficialidad queda bloqueada. Nunca se
            # reporta éxito con una transferencia sin cerrar.
            return self._no_evaluable("error_interno", origen_dato, inicio)
        medicion = self._medicion(
            detalle, valor=indicador, confianza=confianza, estado=estado,
            explicacion="indicios compatibles con imagen generada por IA",
        )
        return {
            **detalle,
            "detalle": detalle,
            "modelo_clave": MODELO_IA_GENERADA,
            "clasificacion": clasificacion,
            "indicador": indicador,
            "confianza": confianza,
            "medicion": medicion,
        }

    # -- helpers de gobierno ----------------------------------------------
    def _costo_estimado(self) -> float:
        return 0.0

    @staticmethod
    def _eliminacion_verificada(autorizacion: dict[str, Any]) -> bool:
        return (autorizacion.get("retencion_modo") == "zdr_contrato"
                and int(autorizacion.get("retencion_dias") or 0) == 0)

    def _cache_consultar(self, sha: str) -> Optional[dict[str, Any]]:
        if self._gobierno.consultar_cache is None:
            return None
        try:
            return self._gobierno.consultar_cache(
                sha, self.servicio, self.servicio, self.revision, self.prompt_version)
        except Exception:  # noqa: BLE001
            return None

    def _cache_fijar(self, sha: str, estado: str, clasificacion: Optional[str],
                     indicador: Optional[float], confianza: Optional[float]) -> None:
        if self._gobierno.fijar_cache is None or estado not in ("evaluada", "abstencion"):
            return
        try:
            self._gobierno.fijar_cache(
                sha, self.servicio, self.servicio, self.servicio,
                self.revision, self.prompt_version, estado, clasificacion, indicador, confianza)
        except Exception:  # noqa: BLE001
            pass

    def _cerrar(self, transferencia_id: Optional[str], resultado: str, *, eliminacion: bool) -> None:
        # Sin `except: pass`: un cierre fallido debe ser visible. La transferencia
        # queda `iniciada` y la oficialidad del benchmark lo detecta al consultar
        # la DB. El llamador decide cómo degradar la evidencia.
        if self._gobierno.cerrar is None or transferencia_id is None:
            return
        self._gobierno.cerrar(transferencia_id, resultado, None, None, eliminacion)

    def _cerrar_con_fallo(self, transferencia_id: Optional[str], causa: str,
                          origen_dato: str, inicio: float) -> dict[str, Any]:
        try:
            self._cerrar(transferencia_id, "fallo", eliminacion=False)
        except Exception:  # noqa: BLE001
            # El cierre falló: la transferencia permanece abierta y no se puede
            # fabricar un cierre exitoso. La evidencia queda fallida igual.
            return self._no_evaluable("error_interno", origen_dato, inicio)
        return self._no_evaluable(causa, origen_dato, inicio)

    def _desde_cache(self, cache: dict[str, Any], origen_dato: str, inicio: float) -> dict[str, Any]:
        indicador = cache.get("indicador")
        confianza = cache.get("confianza")
        clasificacion = cache.get("clasificacion")
        estado = str(cache.get("estado") or "abstencion")
        categorias = [clasificacion] if clasificacion == "ia_generada" else []
        detalle = self._detalle(
            estado_detector=estado, causa=None, origen_dato=origen_dato,
            duracion_ms=(self._monotonic() - inicio) * 1000.0,
            categorias_ia=categorias, clasificacion=clasificacion,
        )
        medicion = self._medicion(
            detalle, valor=None if indicador is None else float(indicador),
            confianza=None if confianza is None else float(confianza), estado=estado,
            explicacion="resultado canónico desde caché",
        )
        return {
            **detalle, "detalle": detalle, "modelo_clave": MODELO_IA_GENERADA,
            "clasificacion": clasificacion,
            "indicador": None if indicador is None else float(indicador),
            "confianza": None if confianza is None else float(confianza),
            "cache": True, "medicion": medicion,
        }

    def _no_evaluable(self, causa: str, origen_dato: str, inicio: float) -> dict[str, Any]:
        estado = self._estado_desde_causa(causa)
        detalle = self._detalle(
            estado_detector=estado, causa=causa, origen_dato=origen_dato,
            duracion_ms=(self._monotonic() - inicio) * 1000.0,
            categorias_ia=[], clasificacion=None,
        )
        medicion = self._medicion(
            detalle, valor=None, confianza=None, estado=estado,
            explicacion="indicios IA no evaluables",
        )
        return {
            **detalle, "detalle": detalle, "modelo_clave": MODELO_IA_GENERADA,
            "clasificacion": None, "indicador": None, "confianza": None,
            "medicion": medicion,
        }

    # -- pipeline ----------------------------------------------------------
    def producir(self, contextos: dict[str, dict[str, Any]]) -> dict[str, Any]:
        """Procesa 1..3 evidencias con presupuesto de corrida acotado."""
        if not isinstance(contextos, dict) or not 1 <= len(contextos) <= 3:
            raise IAGeneradaError("salida_invalida")
        mediciones: dict[str, list[dict[str, Any]]] = {}
        evaluadas = no_evaluables = 0
        latencias: list[float] = []
        inicio_corrida = self._monotonic()
        for eid, ctx in contextos.items():
            restante = self.timeout_ms_corrida - (self._monotonic() - inicio_corrida) * 1000.0
            if restante <= 0:
                resultado = self._no_evaluable("timeout", str(ctx.get("origen_dato", "real")), self._monotonic())
            else:
                resultado = self._evaluar_con_timeout(ctx, restante)
            mediciones[eid] = [resultado["medicion"]]
            if resultado["medicion"]["estado"] == "shadow" and resultado["indicador"] is not None:
                evaluadas += 1
            elif resultado["indicador"] is None:
                no_evaluables += 1
            latencias.append(float(resultado["detalle"]["duracion_ms"]))
        return {
            "mediciones_por_evidencia": mediciones,
            "embeddings": [],
            "artefactos": [],
            "metricas": {
                "evidencias_evaluadas": evaluadas,
                "evidencias_no_evaluables": no_evaluables,
                "latencia_p50_ms": round(sorted(latencias)[len(latencias) // 2], 3),
                "latencia_max_ms": round(max(latencias, default=0.0), 3),
                "revision_modelo": self.revision,
            },
        }

    def _evaluar_con_timeout(self, ctx: dict[str, Any], restante_ms: float) -> dict[str, Any]:
        limite = min(float(self.timeout_ms_por_evidencia), max(0.0, restante_ms)) / 1000.0
        if limite <= 0:
            return self._no_evaluable("timeout", str(ctx.get("origen_dato", "real")), self._monotonic())
        executor = ThreadPoolExecutor(max_workers=1)
        future = executor.submit(
            self.evaluar, ctx.get("original", b""),
            origen_dato=str(ctx.get("origen_dato", "real")),
            evidencia_id=ctx.get("evidencia_id"),
            muestra_id=ctx.get("muestra_id"),
            contexto=str(ctx.get("contexto_transferencia", "corrida")),
        )
        try:
            return future.result(timeout=limite)
        except TimeoutError:
            future.cancel()
            return self._no_evaluable("timeout", str(ctx.get("origen_dato", "real")), self._monotonic())
        except Exception:  # noqa: BLE001
            return self._no_evaluable("error_interno", str(ctx.get("origen_dato", "real")), self._monotonic())
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

    __call__ = producir


def productor_ia_generada_desactivado(
    contextos: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Productor fail-closed cuando el perfil declara modo desactivado."""
    return {
        "mediciones_por_evidencia": {
            eid: [{
                "clave": SENAL_IA_GENERADA, "familia": "ia_generada", "estado": "omitida",
                "motivo_omision": "desactivada_por_configuracion", "valor": None,
                "valor_bool": None, "confianza": None, "modelo_clave": MODELO_IA_GENERADA,
                "explicacion": "productor IA desactivado por configuración",
                "detalle": {
                    "estado_detector": "desactivada",
                    "causa": "servicio_no_configurado", "modo": "desactivado",
                    "revision_modelo": REVISION_IA_GENERADA,
                    "productor_id": PRODUCTOR_IA_GENERADA, "pipeline": PIPELINE_IA_GENERADA,
                    "origen_dato": str(ctx.get("origen_dato", "real")),
                },
            }]
            for eid, ctx in contextos.items()
        },
        "embeddings": [], "artefactos": [],
        "metricas": {"estado_detector": "desactivada"},
    }


__all__ = [
    "CAUSAS_IA",
    "CLASIFICACIONES_IA",
    "ESQUEMA_SALIDA",
    "ESTADOS_IA",
    "HOSTS_APROBADOS_IA_GENERADA",
    "SERVICIO_SECUNDARIO_IA_GENERADA",
    "hosts_aprobados_ia_generada",
    "GobiernoIA",
    "IAGeneradaError",
    "IAGeneradaRemota",
    "MODELO_IA_GENERADA",
    "PIPELINE_IA_GENERADA",
    "PRODUCTOR_IA_GENERADA",
    "PROMPT_IA_GENERADA",
    "PROMPT_VERSION_IA_GENERADA",
    "REVISION_IA_GENERADA",
    "SENAL_IA_GENERADA",
    "SERVICIO_IA_GENERADA",
    "productor_ia_generada_desactivado",
    "revision_autorizada",
]
