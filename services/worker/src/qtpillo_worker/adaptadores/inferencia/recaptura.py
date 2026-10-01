"""Detector local y determinista de indicios de recaptura de pantalla.

El detector es deliberadamente un adaptador de Worker: Pillow y torch se
cargan de forma diferida, el original se procesa únicamente en memoria y la
salida contiene solo categorías generales y métricas escalares. No descarga
modelos ni conoce DB, Storage o red.
"""

from __future__ import annotations

import math
import time
from concurrent.futures import ThreadPoolExecutor, TimeoutError
from dataclasses import dataclass
from io import BytesIO
from typing import Any, Callable


MODELO_RECAPTURA = "recaptura-qtpillo-fft-v1"
REVISION_RECAPTURA = "recaptura_fft_cpu.v1"
PRODUCTOR_RECAPTURA = "recaptura_pantalla_shadow"
SENAL_RECAPTURA = "moire_fft"
CATEGORIAS_RECAPTURA = (
    "moire",
    "cuadricula_pixeles",
    "bandas_refresco",
    "reflejos",
)
CAUSAS_RECAPTURA = (
    "original_ausente",
    "original_ilegible",
    "formato_no_soportado",
    "resolucion_insuficiente",
    "contenido_sin_variacion",
    "licencia_no_aprobada",
    "revision_no_autorizada",
    "dependencia_ausente",
    "timeout",
    "salida_invalida",
    "error_interno",
)


class RecapturaError(RuntimeError):
    """Error seguro del detector, sin datos del original en el mensaje."""

    def __init__(self, causa: str, mensaje: str = "evaluación no disponible") -> None:
        super().__init__(mensaje)
        self.causa = causa if causa in CAUSAS_RECAPTURA else "error_interno"


class RecapturaDependenciaAusente(RecapturaError):
    """Pillow o torch no están disponibles en el entorno de ejecución."""

    def __init__(self) -> None:
        super().__init__("dependencia_ausente")


@dataclass(frozen=True)
class _Vista:
    tensor: Any
    canales: Any


def _round(value: float) -> float:
    return round(float(max(0.0, min(1.0, value))), 6)


class RecapturaDetectorCPU:
    """Implementación FFT CPU fija para observación shadow.

    ``torch_module`` y ``image_module`` son puntos de inyección exclusivos de
    tests. En producción permanecen en ``None`` y las dependencias se cargan
    al evaluar, no al importar este módulo.
    """

    def __init__(
        self,
        *,
        revision: str = REVISION_RECAPTURA,
        licencia_aprobada: bool = True,
        monotonic: Callable[[], float] = time.monotonic,
        torch_module: Any = None,
        image_module: Any = None,
        max_lado: int = 1024,
        ventana_lado: int = 512,
        timeout_ms_por_evidencia: int = 500,
        timeout_ms_corrida: int = 1500,
    ) -> None:
        self.revision = revision
        self.licencia_aprobada = bool(licencia_aprobada)
        self._monotonic = monotonic
        self._torch = torch_module
        self._image = image_module
        self.max_lado = max_lado
        self.ventana_lado = ventana_lado
        if timeout_ms_por_evidencia <= 0 or timeout_ms_corrida <= 0:
            raise ValueError("timeout_recaptura_invalido")
        self.timeout_ms_por_evidencia = timeout_ms_por_evidencia
        self.timeout_ms_corrida = timeout_ms_corrida

    def _base(self, origen_dato: str) -> dict[str, Any]:
        return {
            "revision_modelo": self.revision,
            "productor_id": PRODUCTOR_RECAPTURA,
            "origen_dato": origen_dato,
            "pipeline": "v7",
            "modo": "shadow",
        }

    def _dependencias(self) -> tuple[Any, Any]:
        if self._torch is None:
            try:
                import torch  # type: ignore[import-not-found]
            except Exception as exc:  # noqa: BLE001
                raise RecapturaDependenciaAusente() from exc
            self._torch = torch
        if self._image is None:
            try:
                from PIL import Image, ImageOps  # type: ignore[import-not-found]
            except Exception as exc:  # noqa: BLE001
                raise RecapturaDependenciaAusente() from exc
            self._image = (Image, ImageOps)
        return self._torch, self._image

    def _abrir(self, original: bytes) -> Any:
        if not original:
            raise RecapturaError("original_ausente")
        _torch, image_modules = self._dependencias()
        image_cls, image_ops = image_modules
        try:
            if getattr(image_cls, "__name__", "") == "PIL.Image":
                # Pillow real: solo JPEG/PNG/WebP dentro del techo de píxeles.
                from neuralmask.imagen_segura import abrir_imagen

                image = abrir_imagen(original)
            else:
                image = image_cls.open(BytesIO(original))
            image = image_ops.exif_transpose(image).convert("RGB")
        except Exception as exc:  # noqa: BLE001
            raise RecapturaError("original_ilegible") from exc
        if min(image.size) < 64:
            raise RecapturaError("resolucion_insuficiente")
        if max(image.size) > self.max_lado:
            escala = self.max_lado / max(image.size)
            image = image.resize(
                (max(1, round(image.width * escala)), max(1, round(image.height * escala))),
                image_cls.Resampling.LANCZOS,
            )
        return image

    def _vistas(self, image: Any, torch: Any) -> list[_Vista]:
        width, height = image.size
        side = min(self.ventana_lado, width, height)
        positions = [
            ((width - side) // 2, (height - side) // 2),
            (0, 0),
            (max(0, width - side), 0),
            (0, max(0, height - side)),
            (max(0, width - side), max(0, height - side)),
        ]
        vistas: list[_Vista] = []
        seen: set[tuple[int, int, int, int]] = set()
        for left, top in positions:
            box = (left, top, left + side, top + side)
            if box in seen:
                continue
            seen.add(box)
            crop = image.crop(box)
            # ``tobytes`` entrega los bytes crudos RGB a nivel C; el tensor
            # comparte memoria con el ``bytearray`` escribible y las
            # conversiones siguientes (float64/int64) copian.  Elimina el
            # bucle Python por píxel sin cambiar la fórmula ni el redondeo.
            raw = torch.frombuffer(
                bytearray(crop.tobytes()), dtype=torch.uint8
            ).reshape(side, side, 3)
            lum = raw.to(torch.float64)
            tensor = 0.299 * lum[..., 0] + 0.587 * lum[..., 1] + 0.114 * lum[..., 2]
            canales = raw.reshape(-1, 3).to(torch.int64)
            vistas.append(_Vista(tensor=tensor, canales=canales))
        return vistas

    @staticmethod
    def _componentes(vista: _Vista, torch: Any) -> tuple[float, float, float, float, float]:
        tensor = vista.tensor
        desviacion = float(torch.std(tensor))
        if desviacion < 0.01:
            return 0.0, 0.0, 0.0, 0.0, desviacion

        centrada = tensor - torch.mean(tensor)
        lado = int(tensor.shape[0])
        hann_1d = torch.hann_window(lado, periodic=False, dtype=torch.float64)
        espectro = torch.abs(torch.fft.fftshift(torch.fft.fft2(centrada * hann_1d[:, None] * hann_1d[None, :])))
        centro = lado // 2
        radio = max(2, lado // 32)
        yy, xx = torch.meshgrid(
            torch.arange(lado), torch.arange(lado), indexing="ij"
        )
        distancia = torch.sqrt((yy - centro) ** 2 + (xx - centro) ** 2)
        mascara = distancia > radio
        energia = espectro[mascara]
        if energia.numel() == 0:
            return 0.0, 0.0, 0.0, 0.0, desviacion
        mediana = float(torch.median(energia)) + 1e-9
        pico = float(torch.quantile(energia, 0.995))
        moire = _round((pico / mediana - 3.0) / 30.0)

        eje_x = espectro[centro, :]
        eje_y = espectro[:, centro]
        ortogonal = (float(torch.max(eje_x[mascara[centro, :]])) + float(torch.max(eje_y[mascara[:, centro]]))) / (2.0 * mediana)
        cuadricula = _round((ortogonal - 2.0) / 20.0)

        por_fila = torch.mean(torch.abs(centrada), dim=1)
        por_columna = torch.mean(torch.abs(centrada), dim=0)
        bandas = _round((float(torch.std(por_fila)) + float(torch.std(por_columna))) / (2.0 * desviacion + 1e-9))

        canales = vista.canales
        max_c = torch.max(canales, dim=1).values
        min_c = torch.min(canales, dim=1).values
        reflejos = int(((max_c >= 245) & ((max_c - min_c) <= 12)).sum())
        reflejos_score = _round(reflejos / max(1, canales.shape[0]) * 12.0)
        indicador = _round(0.45 * moire + 0.30 * cuadricula + 0.20 * bandas + 0.05 * reflejos_score)
        return moire, cuadricula, bandas, reflejos_score, desviacion

    def evaluar(self, original: bytes, *, origen_dato: str = "real") -> dict[str, Any]:
        """Evalúa un original y devuelve un detalle cerrado y serializable."""
        inicio = self._monotonic()
        if origen_dato not in ("real", "simulado"):
            origen_dato = "simulado"
        base = self._base(origen_dato)
        if not self.licencia_aprobada:
            return self._no_evaluable(base, "licencia_no_aprobada", inicio)
        if self.revision != REVISION_RECAPTURA:
            return self._no_evaluable(base, "revision_no_autorizada", inicio)
        try:
            torch, _image = self._dependencias()
            image = self._abrir(original)
            vistas = self._vistas(image, torch)
            componentes = [self._componentes(vista, torch) for vista in vistas]
        except RecapturaError as exc:
            return self._no_evaluable(base, exc.causa, inicio)
        except Exception as exc:  # noqa: BLE001
            return self._no_evaluable(base, "error_interno", inicio)

        if not componentes or all(item[4] < 0.01 for item in componentes):
            return self._no_evaluable(base, "contenido_sin_variacion", inicio)
        moire = max(item[0] for item in componentes)
        cuadricula = max(item[1] for item in componentes)
        bandas = max(item[2] for item in componentes)
        reflejos = max(item[3] for item in componentes)
        indicador = _round(0.45 * moire + 0.30 * cuadricula + 0.20 * bandas + 0.05 * reflejos)
        vistas_validas = sum(item[4] >= 0.01 for item in componentes)
        contraste = _round(sum(min(1.0, item[4] / 64.0) for item in componentes) / len(componentes))
        confianza = _round((vistas_validas / max(1, len(componentes))) * contraste)
        categorias = [
            nombre for nombre, valor in zip(
                CATEGORIAS_RECAPTURA, (moire, cuadricula, bandas, reflejos)
            ) if valor >= 0.60
        ]
        duracion = round(max(0.0, (self._monotonic() - inicio) * 1000.0), 3)
        detalle = {
            **base,
            "estado_detector": "evaluada",
            "causa": None,
            "categorias": categorias,
            "duracion_ms": duracion,
            "vistas_validas": vistas_validas,
        }
        medicion = {
            "clave": SENAL_RECAPTURA,
            "familia": "recaptura",
            "estado": "shadow",
            "motivo_omision": None,
            "valor": indicador,
            "valor_bool": None,
            "confianza": confianza,
            "modelo_clave": MODELO_RECAPTURA,
            "revision_modelo": self.revision,
            "origen_dato": origen_dato,
            "explicacion": "indicios compatibles con fotografía de pantalla",
            "detalle": detalle,
        }
        return {
            **detalle,
            "modelo_clave": MODELO_RECAPTURA,
            "indicador": indicador,
            "confianza": confianza,
            "medicion": medicion,
        }

    def _no_evaluable(self, base: dict[str, Any], causa: str, inicio: float) -> dict[str, Any]:
        duracion = round(max(0.0, (self._monotonic() - inicio) * 1000.0), 3)
        detalle = {
            **base,
            "estado_detector": "no_evaluable",
            "causa": causa,
            "categorias": [],
            "duracion_ms": duracion,
            "vistas_validas": 0,
        }
        return {
            **detalle,
            "modelo_clave": MODELO_RECAPTURA,
            "indicador": None,
            "confianza": None,
            "medicion": {
                "clave": SENAL_RECAPTURA,
                "familia": "recaptura",
                "estado": "shadow",
                # Shadow keeps the cause in the closed detail.  It is not an
                # omission and must therefore remain compatible with score.py.
                "motivo_omision": None,
                "valor": None,
                "valor_bool": None,
                "confianza": None,
                "modelo_clave": MODELO_RECAPTURA,
                "revision_modelo": self.revision,
                "origen_dato": base["origen_dato"],
                "explicacion": "recaptura no evaluable",
                "detalle": detalle,
            },
        }

    def _evaluar_con_timeout(
        self, original: bytes, *, origen_dato: str, restante_ms: float
    ) -> dict[str, Any]:
        """Run one evidence with a bounded wait and discard tardy output."""
        limite_ms = min(float(self.timeout_ms_por_evidencia), max(0.0, restante_ms))
        # ``inicio`` marks the real start of the bounded tramo so a timeout
        # closure reports the elapsed duration instead of a fabricated ~0 ms.
        inicio = self._monotonic()
        if limite_ms <= 0:
            return self._no_evaluable(self._base(origen_dato), "timeout", inicio)
        executor = ThreadPoolExecutor(max_workers=1)
        future = executor.submit(self.evaluar, original, origen_dato=origen_dato)
        try:
            return future.result(timeout=limite_ms / 1000.0)
        except TimeoutError:
            future.cancel()
            return self._no_evaluable(self._base(origen_dato), "timeout", inicio)
        finally:
            # A tardy detector cannot publish or persist data.  In particular,
            # do not use the context-manager shutdown, which waits forever.
            executor.shutdown(wait=False, cancel_futures=True)

    def producir(self, contextos: dict[str, dict[str, Any]]) -> dict[str, Any]:
        """Procesa 1..3 contextos en orden de inserción estable."""
        if not isinstance(contextos, dict) or not 1 <= len(contextos) <= 3:
            raise RecapturaError("salida_invalida", "se esperan 1..3 evidencias")
        # Las dependencias pesadas (torch/Pillow) se resuelven UNA vez ANTES
        # del tramo cronometrado: el primer import de torch puede exceder el
        # presupuesto por evidencia y reportarse como timeout espurio.
        try:
            self._dependencias()
            dependencias_ok = True
        except RecapturaDependenciaAusente:
            dependencias_ok = False
        mediciones: dict[str, list[dict[str, Any]]] = {}
        estados: dict[str, int] = {}
        latencias: list[float] = []
        inicio_corrida = self._monotonic()
        for evidencia_id, contexto in contextos.items():
            if dependencias_ok:
                restante_ms = self.timeout_ms_corrida - (
                    self._monotonic() - inicio_corrida
                ) * 1000.0
                resultado = self._evaluar_con_timeout(
                    contexto.get("original", b""),
                    origen_dato=str(contexto.get("origen_dato", "real")),
                    restante_ms=restante_ms,
                )
            else:
                origen_dato = str(contexto.get("origen_dato", "real"))
                if origen_dato not in ("real", "simulado"):
                    origen_dato = "simulado"
                resultado = self._no_evaluable(
                    self._base(origen_dato), "dependencia_ausente", self._monotonic()
                )
            mediciones[evidencia_id] = [resultado["medicion"]]
            estados[resultado["estado_detector"]] = estados.get(resultado["estado_detector"], 0) + 1
            latencias.append(float(resultado["duracion_ms"]))
        return {
            "mediciones_por_evidencia": mediciones,
            "embeddings": [],
            "artefactos": [],
            "metricas": {
                "evidencias_evaluadas": estados.get("evaluada", 0),
                "evidencias_no_evaluables": estados.get("no_evaluable", 0),
                "latencia_p50_ms": round(sorted(latencias)[len(latencias) // 2], 3),
                "latencia_max_ms": round(max(latencias, default=0.0), 3),
                "revision_modelo": self.revision,
                "origen_dato": "real" if all(
                    contexto.get("origen_dato", "real") == "real" for contexto in contextos.values()
                ) else "simulado",
            },
        }

    __call__ = producir


__all__ = [
    "CAUSAS_RECAPTURA",
    "CATEGORIAS_RECAPTURA",
    "MODELO_RECAPTURA",
    "PRODUCTOR_RECAPTURA",
    "REVISION_RECAPTURA",
    "SENAL_RECAPTURA",
    "RecapturaDependenciaAusente",
    "RecapturaDetectorCPU",
    "RecapturaError",
]
