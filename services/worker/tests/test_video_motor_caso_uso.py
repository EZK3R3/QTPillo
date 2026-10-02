"""T4 — caso de uso `analizar_clip_video`: tristate, preservación y fallos observables.

El VLM es el adaptador real con transporte doble; el repositorio de clip es un doble en memoria.
Nunca se llama al flujo normativo: una salida inválida o un fallo quedan en `no_completado` con
`codigo`/`etapa`, sin propuestas.
"""

from __future__ import annotations

import hashlib
import json

import httpx
import pytest

from qtpillo_worker.adaptadores.inferencia.neurocnt_vlm_video import (
    BACKEND_VIDEO_ESPERADO,
    NeuroCNTVLMVideoInntiDev,
)
from qtpillo_worker.config import ConfiguracionNeuroCNTVLM
from qtpillo_worker.video_motor.analizar_clip import analizar_clip_video

MODELO = "11111111-1111-4111-8111-111111111111"
DESTINO = "https://litellm.quipux.com/v1"
REPORTE = "55555555-5555-4555-8555-555555555555"
CLIP_ID = "33333333-3333-4333-8333-333333333333"
MP4 = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 120
SHA = hashlib.sha256(MP4).hexdigest()


class RepoFalso:
    def __init__(self, *, clip="auto", fotogramas=None, previo=None):
        self.llamadas_clip = 0
        self.auditorias: list[tuple[str, str, dict]] = []
        self.previo = previo
        self.fotogramas = fotogramas or []
        if clip == "auto":
            clip = {"contenido": MP4, "mime": "video/mp4", "duracion_ms": 5000, "sha256_servidor": SHA, "evidencia_id": CLIP_ID}
        self.clip = clip

    def cargar_clip(self, reporte_id):
        self.llamadas_clip += 1
        return self.clip

    def fotogramas(self, reporte_id):
        return self.fotogramas

    def analisis_previo(self, reporte_id):
        return self.previo

    def auditar(self, accion, reporte_id, detalle):
        self.auditorias.append((accion, reporte_id, dict(detalle)))


def _config(**cambios):
    valores = {"habilitado": True, "base_url": DESTINO, "modelo_id": MODELO, "api_key": "secreto", "timeout_s": 60, "max_intentos": 2}
    valores.update(cambios)
    return ConfiguracionNeuroCNTVLM(**valores)


def _salida(*, determinados: bool = True) -> dict:
    if not determinados:
        return {
            "schema_version": "neurocnt_hechos_video.v1",
            "duracion_clip_ms": 5000,
            "hechos": [],
            "hechos_temporales": [{
                "clave": "conductor.casco", "catalogo_version": 1, "valor": None, "indeterminado": True, "confianza": 1.0,
                "tiempo": {"instante_ms": 0}, "fotogramas": [{"evidencia_id": CLIP_ID, "t_ms": 0}],
                "descripcion": "no se observa conductor",
            }],
        }
    return {
        "schema_version": "neurocnt_hechos_video.v1",
        "duracion_clip_ms": 5000,
        "hechos": [{
            "clave": "vehiculo.tipo", "catalogo_version": 1, "valor": "automovil", "indeterminado": False, "confianza": 0.9,
            "soportes": [{"evidencia_id": CLIP_ID, "bbox": [0.1, 0.1, 0.2, 0.2], "descripcion": "vehiculo visible"}],
        }],
        "hechos_temporales": [{
            "clave": "vehiculo.tipo", "catalogo_version": 1, "valor": "automovil", "indeterminado": False, "confianza": 0.8,
            "tiempo": {"instante_ms": 1200}, "fotogramas": [{"evidencia_id": CLIP_ID, "t_ms": 1200}],
            "descripcion": "vehiculo en movimiento",
        }],
    }


def _respuesta(salida, *, model=BACKEND_VIDEO_ESPERADO, status=200):
    return httpx.Response(status, json={"model": model, "choices": [{"message": {"content": json.dumps(salida)}}]})


def _vlm(handler, *, observador=None):
    return NeuroCNTVLMVideoInntiDev(
        configuracion=_config(),
        resolver_clip=lambda _evidencia_id: (MP4, "video/mp4", 5000),
        transporte=httpx.MockTransport(handler),
        observador=observador,
    )


def test_completado_con_hechos_y_auditoria_sin_pii() -> None:
    repo = RepoFalso()
    eventos: list[dict] = []
    resultado = analizar_clip_video(
        REPORTE, repositorio_clip=repo, vlm_video=_vlm(lambda _r: _respuesta(_salida()), observador=eventos.append),
        observador=eventos.append,
    )
    assert resultado.estado == "completado_con_hechos"
    assert resultado.backend == BACKEND_VIDEO_ESPERADO
    assert len(resultado.hechos) == 1 and len(resultado.hechos_temporales) == 1
    assert repo.auditorias[-1][0] == "clip.analisis_ok"
    serializado = json.dumps(resultado.a_dict()) + json.dumps(eventos)
    assert "secreto" not in serializado and "base64" not in serializado and "http" not in serializado
    assert "propuestas" not in serializado and "candidatas" not in serializado


def test_completado_sin_hechos_es_distinto_de_fallo() -> None:
    repo = RepoFalso()
    resultado = analizar_clip_video(REPORTE, repositorio_clip=repo, vlm_video=_vlm(lambda _r: _respuesta(_salida(determinados=False))))
    assert resultado.estado == "completado_sin_hechos"
    assert resultado.codigo is None and resultado.hechos_temporales[0]["indeterminado"] is True


def test_gateway_rechaza_sin_publicar_propuestas() -> None:
    repo = RepoFalso()
    resultado = analizar_clip_video(REPORTE, repositorio_clip=repo, vlm_video=_vlm(lambda _r: httpx.Response(500)))
    assert resultado.estado == "no_completado"
    assert resultado.codigo == "video_no_disponible" and resultado.etapa == "transporte"
    assert repo.auditorias[-1][0] == "clip.analisis_fallo"
    assert resultado.hechos == () and resultado.hechos_temporales == ()


def test_salida_invalida_no_se_presenta_como_vacio() -> None:
    repo = RepoFalso()
    salida = _salida()
    salida["hechos_temporales"][0]["tiempo"] = {"instante_ms": 9000}
    resultado = analizar_clip_video(REPORTE, repositorio_clip=repo, vlm_video=_vlm(lambda _r: _respuesta(salida)))
    assert resultado.estado == "no_completado"
    assert resultado.codigo == "video_salida_invalida" and resultado.etapa == "validacion"
    assert resultado.reintentable is False


def test_backend_inesperado_es_fallo_visible() -> None:
    repo = RepoFalso()
    resultado = analizar_clip_video(REPORTE, repositorio_clip=repo, vlm_video=_vlm(lambda _r: _respuesta(_salida(), model="innti-dev")))
    assert resultado.estado == "no_completado"
    assert resultado.codigo == "video_backend_inesperado"
    assert resultado.backend is None


def test_sha_de_servidor_discrepante_no_declara_exito() -> None:
    repo = RepoFalso(clip={"contenido": MP4, "mime": "video/mp4", "duracion_ms": 5000, "sha256_servidor": "a" * 64, "evidencia_id": CLIP_ID})
    resultado = analizar_clip_video(REPORTE, repositorio_clip=repo, vlm_video=_vlm(lambda _r: _respuesta(_salida())))
    assert resultado.estado == "no_completado" and resultado.codigo == "video_clip_invalido" and resultado.etapa == "hash"


def test_clip_ausente_es_no_disponible() -> None:
    repo = RepoFalso(clip=None)
    resultado = analizar_clip_video(REPORTE, repositorio_clip=repo, vlm_video=_vlm(lambda _r: _respuesta(_salida())))
    assert resultado.estado == "no_completado" and resultado.codigo == "video_clip_no_disponible"


def test_duracion_fuera_de_rango_es_clip_invalido() -> None:
    repo = RepoFalso(clip={"contenido": MP4, "mime": "video/mp4", "duracion_ms": 30000, "sha256_servidor": SHA, "evidencia_id": CLIP_ID})
    resultado = analizar_clip_video(REPORTE, repositorio_clip=repo, vlm_video=_vlm(lambda _r: _respuesta(_salida())))
    assert resultado.estado == "no_completado" and resultado.codigo == "video_clip_invalido"


def test_reintento_reutiliza_extraccion_valida_sin_llamar_al_vlm() -> None:
    repo = RepoFalso(previo={"sha256_clip": SHA, "estado": "completado_con_hechos", "backend": BACKEND_VIDEO_ESPERADO, "hechos": [{"clave": "vehiculo.tipo"}], "hechos_temporales": []})

    def _no_llamar(_request):
        raise AssertionError("el VLM no debe invocarse al reutilizar")

    resultado = analizar_clip_video(REPORTE, repositorio_clip=repo, vlm_video=_vlm(_no_llamar))
    assert resultado.reutilizada is True and resultado.estado == "completado_con_hechos"
    assert repo.auditorias[-1][0] == "clip.analisis_ok"


def test_reintento_reutiliza_con_detalle_de_conteo() -> None:
    # La auditoría vigente guarda conteos, no las listas de hechos.
    repo = RepoFalso(previo={"estado": "completado_sin_hechos", "backend": BACKEND_VIDEO_ESPERADO, "hechos": 3, "hechos_temporales": 1})

    def _no_llamar(_request):
        raise AssertionError("el VLM no debe invocarse")

    resultado = analizar_clip_video(REPORTE, repositorio_clip=repo, vlm_video=_vlm(_no_llamar))
    assert resultado.reutilizada is True and resultado.estado == "completado_sin_hechos"
    assert resultado.hechos == () and resultado.hechos_temporales == ()


def test_reporte_id_invalido_falla_rapido() -> None:
    with pytest.raises(ValueError):
        analizar_clip_video("", repositorio_clip=RepoFalso(), vlm_video=_vlm(lambda _r: _respuesta(_salida())))
