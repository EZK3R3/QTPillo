"""Pruebas del checkpoint durable y del orden CA5."""

import sys
import time
import uuid
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).parents[1] / "src"))

from qtpillo_pixelguard.embeddings import EmbeddingTimeout  # noqa: E402
from qtpillo_pixelguard.senales import evaluar_near_duplicates  # noqa: E402
from qtpillo_worker.orquestacion.analisis import (  # noqa: E402
    EmbeddingStageError,
    _preparar_embeddings_ca5,
    _registrar_fallo_embedding,
    decidir_tratamiento,
)


IDS = [
    "11111111-1111-4111-8111-111111111111",
    "33333333-3333-4333-8333-333333333333",
]
IDS3 = IDS + ["77777777-7777-4777-8777-777777777777"]
MODEL = "22222222-2222-4222-8222-222222222222"
REVISION = "f9e44c814b77203eaa57a6bdbbd535f21ede1415"


def _profile():
    declaration = SimpleNamespace(
        productor_id="dinov2_embeddings", modelo_id=MODEL,
        revision_modelo=REVISION,
    )
    return SimpleNamespace(
        productores_por_etapa={"embeddings": (declaration,)},
        embeddings={"generacion_timeout_ms": {"desarrollo": 1000, "produccion": 1000},
                    "busqueda_timeout_ms": {"desarrollo": 1000, "produccion": 1000}},
    )


def _vector():
    return [1.0] + [0.0] * 767


def _job(ids=IDS):
    return {"analisis_id": "44444444-4444-4444-8444-444444444444",
            "reporte_id": "55555555-5555-4555-8555-555555555555",
            "perfil_ejecucion_id": "66666666-6666-4666-8666-666666666666",
            "evidencia_ids": ids}


def test_checkpoint_se_fija_antes_de_la_primera_busqueda():
    orden = []

    def generar(contextos):
        orden.append("generar")
        return {"embeddings": [{"evidencia_id": eid, "modelo_id": MODEL,
                                 "revision_modelo": REVISION, "embedding": _vector()}
                                for eid in contextos]}

    def fijar(*args):
        orden.append(("fijar", args[0]))

    def buscar(*args):
        orden.append(("buscar", args[0]))
        return []

    completos, contextos = _preparar_embeddings_ca5(
        {"generar_embeddings_ca5": generar, "fijar_embedding_ca5": fijar,
         "buscar_near_duplicates_ca5": buscar,
         "configuracion_worker": SimpleNamespace(entorno="produccion")},
        _job(), _profile(), [b"one", b"two"], [{}, {}],
    )
    assert len(completos) == 2
    assert orden == ["generar", ("fijar", IDS[0]), ("fijar", IDS[1]),
                     ("buscar", IDS[0]), ("buscar", IDS[1])]
    assert all(value["estado"] == "ok" for value in contextos.values())


def test_reanudar_con_checkpoints_no_repite_inferencia():
    llamadas = []
    persisted = {eid: {"evidencia_id": eid, "modelo_id": MODEL,
                       "revision_modelo": REVISION, "embedding": _vector()}
                 for eid in IDS}
    _, _ = _preparar_embeddings_ca5(
        {"obtener_embedding_ca5": lambda *args: persisted[args[0]],
         "generar_embeddings_ca5": lambda *_: llamadas.append("generar"),
         "fijar_embedding_ca5": lambda *_: llamadas.append("fijar"),
         "buscar_near_duplicates_ca5": lambda *args: []},
        _job(), _profile(), [b"one", b"two"], [{}, {}],
    )
    assert llamadas == []


def test_candidatos_uuid_de_psycopg_se_normalizan_y_evaluan():
    """T3b: psycopg entrega `uuid.UUID`; el builder lo normaliza al contrato `str`.

    Sin la normalización, el evaluador rechaza el candidato (`candidato sin
    identificadores`) y la señal bloqueante termina en corrida incompleta.
    """
    persisted = {
        eid: {"evidencia_id": eid, "modelo_id": MODEL,
              "revision_modelo": REVISION, "embedding": _vector()}
        for eid in IDS
    }
    evidencia_similar = uuid.UUID("123e4567-e89b-12d3-a456-42661417abcd")
    reporte_similar = uuid.UUID("123e4567-e89b-12d3-a456-42661417abce")

    def buscar(eid, *_args):
        if eid != IDS[0]:
            return []
        return [{"evidencia_similar_id": evidencia_similar,
                 "reporte_similar_id": reporte_similar, "similitud": 0.87}]

    _, contextos = _preparar_embeddings_ca5(
        {"obtener_embedding_ca5": lambda eid, *_args: persisted[eid],
         "generar_embeddings_ca5": lambda *_: pytest.fail("no debe inferir"),
         "fijar_embedding_ca5": lambda *_: pytest.fail("no debe fijar"),
         "buscar_near_duplicates_ca5": buscar,
         "configuracion_worker": SimpleNamespace(entorno="produccion")},
        _job(), _profile(), [b"one", b"two"], [{}, {}],
    )

    candidato = contextos[IDS[0]]["candidatos"][0]
    assert candidato["evidencia_similar_id"] == str(evidencia_similar)
    assert candidato["reporte_similar_id"] == str(reporte_similar)

    medicion = evaluar_near_duplicates(
        {"near_duplicates": contextos[IDS[0]]}, None, IDS[0]
    )
    assert medicion["estado"] == "evaluada"
    assert medicion["valor"] == pytest.approx(0.87)


def test_timeout_de_generacion_descarta_resultado_y_no_busca():
    busquedas = []

    def generar(_):
        time.sleep(0.03)
        return {"embeddings": []}

    perfil = _profile()
    perfil.embeddings["generacion_timeout_ms"]["produccion"] = 1
    with pytest.raises(EmbeddingTimeout):
        _preparar_embeddings_ca5(
            {"generar_embeddings_ca5": generar,
             "fijar_embedding_ca5": lambda *_: None,
             "buscar_near_duplicates_ca5": lambda *args: busquedas.append(args)},
            _job(), perfil, [b"one", b"two"], [{}, {}],
        )
    assert busquedas == []


def test_fallo_de_una_persistencia_no_busca_y_reintenta_solo_faltante():
    generadas = []
    busquedas = []
    persisted = {
        eid: {"evidencia_id": eid, "modelo_id": MODEL,
              "revision_modelo": REVISION, "embedding": _vector()}
        for eid in IDS
    }

    def generar(contextos):
        generadas.extend(contextos)
        return {"embeddings": [
            {"evidencia_id": eid, "modelo_id": MODEL,
             "revision_modelo": REVISION, "embedding": _vector()}
            for eid in contextos
        ]}

    def obtener(eid, *_args):
        return persisted.get(eid)

    def fijar(eid, *_args):
        if eid == IDS3[-1]:
            raise RuntimeError("persistencia transitoria")

    with pytest.raises(RuntimeError, match="embedding_fijacion_fallida"):
        _preparar_embeddings_ca5(
            {"obtener_embedding_ca5": obtener, "generar_embeddings_ca5": generar,
             "fijar_embedding_ca5": fijar,
             "buscar_near_duplicates_ca5": lambda *args: busquedas.append(args)},
            _job(IDS3), _profile(), [b"one", b"two", b"three"], [{}, {}, {}],
        )
    assert generadas == [IDS3[-1]]
    assert busquedas == []


def test_fallo_de_busqueda_reutiliza_todos_los_checkpoints_y_no_infiere():
    llamadas = []
    persisted = {
        eid: {"evidencia_id": eid, "modelo_id": MODEL,
              "revision_modelo": REVISION, "embedding": _vector()}
        for eid in IDS
    }

    def buscar(*args):
        llamadas.append(args[0])
        raise TimeoutError("postgres statement timeout")

    with pytest.raises(EmbeddingStageError, match="embedding_busqueda_fallida") as error:
        _preparar_embeddings_ca5(
            {"obtener_embedding_ca5": lambda eid, *_args: persisted[eid],
             "generar_embeddings_ca5": lambda *_: pytest.fail("no debe inferir"),
             "fijar_embedding_ca5": lambda *_: pytest.fail("no debe fijar"),
             "buscar_near_duplicates_ca5": buscar},
            _job(), _profile(), [b"one", b"two"], [{}, {}],
        )
    assert error.value.codigo == "embedding_busqueda_fallida"
    assert error.value.fase == "busqueda"
    assert error.value.reintentable is True
    assert llamadas == [IDS[0]]


def test_conflicto_deterministico_no_consulta_ni_reintenta():
    busquedas = []

    def conflicto(*_args):
        error = RuntimeError("embedding_inmutable")
        error.codigo = "embedding_inmutable"
        raise error

    with pytest.raises(RuntimeError, match="embedding_inmutable"):
        _preparar_embeddings_ca5(
            {"generar_embeddings_ca5": lambda *_: {
                "embeddings": [{"evidencia_id": IDS[0], "modelo_id": MODEL,
                                 "revision_modelo": REVISION, "embedding": _vector()},
                                {"evidencia_id": IDS[1], "modelo_id": MODEL,
                                 "revision_modelo": REVISION, "embedding": _vector()}]},
             "fijar_embedding_ca5": conflicto,
             "buscar_near_duplicates_ca5": lambda *args: busquedas.append(args)},
            _job(), _profile(), [b"one", b"two"], [{}, {}],
        )
    assert busquedas == []


def test_clasificacion_y_log_conservan_fase_sin_datos_sensibles():
    error = EmbeddingStageError(
        "embedding_busqueda_fallida",
        "busqueda",
        reintentable=True,
        mensaje="timeout /Users/saez/private/12345678 vector=secret",
    )
    assert decidir_tratamiento(error) == "reintentar_analisis"
    registros = []
    _registrar_fallo_embedding(
        {"registrar_fallo": lambda *args, **kwargs: registros.append((args, kwargs))},
        _job(),
        error,
        "reintentar_analisis",
    )
    assert registros[0][1]["etapa"] == "busqueda"
    assert registros[0][1]["accion"] == "reintentar_analisis"
    assert "/Users/saez" not in registros[0][1]["etapa"]
    assert "12345678" not in registros[0][0][4]
    assert decidir_tratamiento(
        EmbeddingStageError("embedding_inmutable", "persistencia", reintentable=False)
    ) == "marcar_analisis_incompleto"


def test_salida_de_busqueda_no_lista_es_deterministica_y_tipada():
    persisted = {
        eid: {"evidencia_id": eid, "modelo_id": MODEL,
              "revision_modelo": REVISION, "embedding": _vector()}
        for eid in IDS
    }
    with pytest.raises(EmbeddingStageError) as error:
        _preparar_embeddings_ca5(
            {"obtener_embedding_ca5": lambda eid, *_args: persisted[eid],
             "buscar_near_duplicates_ca5": lambda *_args: {"not": "a-list"}},
            _job(), _profile(), [b"one", b"two"], [{}, {}],
        )
    assert error.value.codigo == "embedding_busqueda_salida_invalida"
    assert error.value.fase == "busqueda"
    assert error.value.reintentable is False
    assert decidir_tratamiento(error.value) == "marcar_analisis_incompleto"


def test_codigo_deterministico_precede_metadata_transitoria():
    error = RuntimeError("embedding_inmutable")
    error.codigo = "embedding_inmutable"
    error.reintentable = True
    assert decidir_tratamiento(error) == "marcar_analisis_incompleto"
