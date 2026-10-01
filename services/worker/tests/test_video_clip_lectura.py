"""Tests de la lectura vinculada del resultado de clip (T5) con repositorio doble.

Cubre: `procesado` devuelve los fotogramas ordenados por (tipo, indice) y sin
mezcla entre reportes; `fallido` expone etapa/codigo sin PII; `recibido` no
presenta derivadas como completas; reporte inexistente -> `no_encontrado`; la
respuesta nunca incluye bytes ni URL del original.
"""

from __future__ import annotations

from qtpillo_worker.video_clip.lectura import ESTADO_NO_ENCONTRADO, obtener_resultado_clip

REP1 = "d1d1d1d1-0001-4000-8000-000000000001"
REP2 = "d1d1d1d1-0002-4000-8000-000000000002"


class RepoLecturaFalso:
    def __init__(self, clips, fotogramas=(), fallos=None):
        self.clips = clips
        self.fotogramas = list(fotogramas)
        self.fallos = dict(fallos or {})

    def leer_clip(self, reporte_id):
        return self.clips.get(reporte_id)

    def listar_fotogramas(self, reporte_id):
        return [f for f in self.fotogramas if f["reporte_id"] == reporte_id]

    def ultimo_fallo(self, reporte_id):
        return self.fallos.get(reporte_id)


def _fila(reporte_id, tipo, indice):
    return {
        "reporte_id": reporte_id, "tipo": tipo, "indice": indice,
        "ruta_storage": f"u/{reporte_id}/x_{tipo}_{indice}.jpg",
        "sha256": "a" * 64, "ancho_px": 64, "alto_px": 48,
    }


def test_procesado_devuelve_fotogramas_ordenados_sin_mezcla():
    fotos = []
    for i in range(5):
        fotos.append(_fila(REP1, "clave", i))
    fotos.append(_fila(REP1, "recibida", 0))
    for i in range(5):
        fotos.append(_fila(REP2, "clave", i))
    for i in range(3):
        fotos.append(_fila(REP2, "recibida", i))
    # Desorden intencional para probar el ORODEN (tipo, indice).
    fotos.reverse()
    repo = RepoLecturaFalso({REP1: {"estado": "procesado"}, REP2: {"estado": "procesado"}}, fotos)

    r1 = obtener_resultado_clip(REP1, repositorio=repo)
    r2 = obtener_resultado_clip(REP2, repositorio=repo)

    assert r1["estado"] == "procesado"
    assert [(f["tipo"], f["indice"]) for f in r1["fotogramas"]] == [
        ("clave", 0), ("clave", 1), ("clave", 2), ("clave", 3), ("clave", 4), ("recibida", 0)
    ]
    assert len(r2["fotogramas"]) == 8
    assert [(f["tipo"], f["indice"]) for f in r2["fotogramas"]] == [
        ("clave", 0), ("clave", 1), ("clave", 2), ("clave", 3), ("clave", 4),
        ("recibida", 0), ("recibida", 1), ("recibida", 2),
    ]
    assert all(f["tipo"] in ("clave", "recibida") for f in r1["fotogramas"])
    # Sin mezcla: ninguna ruta de rep1 aparece en rep2.
    rutas1 = {f["ruta_storage"] for f in r1["fotogramas"]}
    rutas2 = {f["ruta_storage"] for f in r2["fotogramas"]}
    assert rutas1.isdisjoint(rutas2)


def test_fallido_expone_etapa_y_codigo_sin_pii():
    repo = RepoLecturaFalso(
        {REP1: {"estado": "fallido"}},
        fallos={REP1: {"etapa": "anonimizacion", "codigo": "egoblur_fallo"}},
    )
    salida = obtener_resultado_clip(REP1, repositorio=repo)
    assert salida["estado"] == "fallido"
    assert salida["etapa"] == "anonimizacion"
    assert salida["codigo"] == "egoblur_fallo"
    assert salida["fotogramas"] == []
    texto = str(salida).lower()
    for prohibido in ("placa", "bbox", "http", "ruta_storage"):
        assert prohibido not in texto


def test_recibido_no_presenta_derivadas_completas():
    repo = RepoLecturaFalso({REP1: {"estado": "recibido"}}, [_fila(REP1, "clave", 0)])
    salida = obtener_resultado_clip(REP1, repositorio=repo)
    assert salida["estado"] == "recibido"
    assert salida["fotogramas"] == []


def test_reporte_inexistente_es_no_encontrado_sin_detalle():
    repo = RepoLecturaFalso({})
    salida = obtener_resultado_clip(REP1, repositorio=repo)
    assert salida == {"reporte_id": REP1, "estado": ESTADO_NO_ENCONTRADO, "fotogramas": []}


def test_lectura_no_expone_bytes_ni_url_del_original():
    repo = RepoLecturaFalso({REP1: {"estado": "procesado", "ruta_storage": "u/rep/x.mp4"}}, [_fila(REP1, "clave", 0)])
    salida = obtener_resultado_clip(REP1, repositorio=repo)
    texto = str(salida)
    for prohibido in ("http://", "https://", "sign", "token", "bytes"):
        assert prohibido not in texto
    assert "ruta_storage" not in salida  # el original no viaja en la respuesta
