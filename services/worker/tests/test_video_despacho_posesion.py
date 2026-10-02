"""Despacho automático de clips: lease perdido y apagado (sin ffmpeg ni base).

El módulo de la costura productiva se salta sin ffmpeg; estas guardas del despacho no lo
necesitan y corren siempre.
"""

from __future__ import annotations

import pytest


def test_lease_perdido_corta_las_escrituras_del_clip_y_no_cierra(monkeypatch):
    import threading

    from qtpillo_worker.video_clip import despacho

    escrituras: list[str] = []
    cierres: list[str] = []

    class Repo:
        def reclamar(self, reporte_id):
            return {"reporte_id": reporte_id, "intento_n": 1}

        def renovar(self, _reporte_id):
            return False  # otro worker tomó el clip

        def insertar_fotograma(self, fila):
            escrituras.append("fotograma")
            return fila, True

        def cerrar(self, reporte_id, *_a, **_k):
            cierres.append(reporte_id)

    def procesar(reporte_id, *, repositorio, storage, detector):
        # Espera a que el latido marque la pérdida del lease y luego intenta escribir.
        for _ in range(500):
            if repositorio._perdida.is_set():
                break
            threading.Event().wait(0.01)
        with pytest.raises(despacho.PosesionClipPerdida):
            repositorio.insertar_fotograma({"reporte_id": reporte_id})
        return type("R", (), {"estado": "fallido", "etapa": "persistencia", "codigo": "x",
                              "reintentable": True})()

    monkeypatch.setattr(despacho, "ejecutar_procesamiento_clip", procesar)
    deps = despacho.DependenciasDespacho(repositorio=Repo(), storage=None, worker_id="w",
                                         heartbeat_interval_s=0.01)
    info = despacho.reclamar_y_procesar("00000000-0000-4000-8000-000000000001", deps)
    assert info["estado"] == "posesion_perdida"
    assert escrituras == [] and cierres == []


def test_al_apagar_el_despacho_no_reclama_otro_clip():
    from qtpillo_worker.video_clip import despacho

    reclamados: list[str] = []

    class Repo:
        def recuperar_colgados(self):
            return 0

        def listar_reclamables(self, _limite):
            return ["a", "b"]

        def reclamar(self, reporte_id):
            reclamados.append(reporte_id)
            return None

    deps = despacho.DependenciasDespacho(repositorio=Repo(), storage=None, worker_id="w")
    despacho.ciclo_despacho_clips(deps, continuar=lambda: False)
    assert reclamados == []


# --- Puerta de envío del clip original al VLM de video ---------------------------------

class _ConfigVLM:
    habilitado = True


class _RepoMotor:
    def __init__(self) -> None:
        self.cargas: list[str] = []

    def cargar_clip(self, reporte_id):
        self.cargas.append(reporte_id)
        return {"contenido": b"\x00\x00\x00\x18ftypisom", "mime": "video/mp4", "duracion_ms": 5000}


def _motor(autorizado: bool):
    from qtpillo_worker.__main__ import construir_motor_video

    clientes: list[dict] = []
    analisis: list[object] = []
    repo = _RepoMotor()

    def cliente(**kwargs):
        clientes.append(kwargs)
        return object()

    def analizar(reporte_id, *, repositorio_clip, vlm_video):
        analisis.append(vlm_video)
        return {"reporte_id": reporte_id}

    motor = construir_motor_video(_ConfigVLM(), repo, autorizado=autorizado,
                                  cliente=cliente, analizar=analizar)
    return motor, clientes, analisis, repo


def test_sin_autorizacion_no_se_descarga_ni_se_envia_el_clip_original():
    motor, clientes, analisis, repo = _motor(autorizado=False)
    resultado = motor("00000000-0000-4000-8000-000000000001")
    assert clientes == [] and analisis == [] and repo.cargas == []
    assert resultado.estado == "no_completado" and resultado.codigo == "video_vlm_no_autorizado"
    assert resultado.reintentable is False


def test_con_autorizacion_se_construye_el_cliente_de_video():
    motor, clientes, analisis, repo = _motor(autorizado=True)
    motor("00000000-0000-4000-8000-000000000001")
    assert len(clientes) == 1 and len(analisis) == 1 and analisis[0] is not None


@pytest.mark.parametrize("valor,esperado", [("1", True), ("0", False), ("true", False), ("", False)])
def test_solo_1_autoriza_el_envio_del_original(valor, esperado):
    from qtpillo_worker.config import video_original_autorizado

    assert video_original_autorizado({"NEUROCNT_VIDEO_ORIGINAL_AUTORIZADO": valor}) is esperado
    assert video_original_autorizado({}) is False
