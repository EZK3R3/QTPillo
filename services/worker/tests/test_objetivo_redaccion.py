"""HF-placa-objetivo-tap: la bbox objetivo se resuelve también desde el tap.

Cubre la costura productiva del puerto `PostgresRepositorio.objetivo_redaccion`
sobre una conexión falsa, con el orden de precedencia del plan
(`hotfix/HF-placa-objetivo-tap/artifact/plan`):

1. fila objetivo de `vehiculos_reporte` (autoritativa);
2. `reportes.metadatos_captura -> objetivo -> bbox` sobre la evidencia principal;
3. `reportes.tap_x/tap_y` -> `caja_desde_punto` (misma caja 0.3 que el front).

Ante bbox/tap ausente o inválido no produce entrada para que el llamante quede
en fail-closed (todas las placas ocultas). Los valores de `tap_x`/`tap_y` se
modelan como `Decimal` porque en la base son `numeric(5,4)`.
"""

from __future__ import annotations

from decimal import Decimal

import pytest

from qtpillo_worker.adaptadores.persistencia.postgres import (
    PostgresRepositorio,
    caja_desde_punto,
)


class CursorFalso:
    def __init__(self, respuestas):
        self.respuestas = list(respuestas)
        self.sentencias: list[tuple[str, tuple]] = []
        self.cerrado = False

    def execute(self, sql, params):
        self.sentencias.append((sql, params))

    def fetchone(self):
        return self.respuestas.pop(0) if self.respuestas else None

    def close(self):
        self.cerrado = True


class ConexionFalsa:
    def __init__(self, cursor):
        self.cursor_falso = cursor
        self.commits = 0
        self.rollbacks = 0

    def cursor(self):
        return self.cursor_falso

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1

    def close(self):
        return None


def _repo(respuestas):
    cursor = CursorFalso(respuestas)
    conexion = ConexionFalsa(cursor)
    repo = PostgresRepositorio("postgres://test", connect=lambda _url: conexion)
    return repo, cursor, conexion


def _normalizado(sql: str) -> str:
    return " ".join(sql.lower().split())


def test_prefiere_la_fila_objetivo_de_vehiculos_reporte():
    repo, cursor, conexion = _repo([("ev-objetivo", [0.1, 0.2, 0.3, 0.4])])

    resultado = repo.objetivo_redaccion("rep-1", ["ev-1", "ev-2"])

    assert resultado == {"placa_objetivo_por_evidencia": {"ev-objetivo": [0.1, 0.2, 0.3, 0.4]}}
    # Una sola lectura: la fila objetivo corta antes de mirar los metadatos.
    assert len(cursor.sentencias) == 1
    sql, params = cursor.sentencias[0]
    assert "from public.vehiculos_reporte" in _normalizado(sql)
    assert "es_objetivo" in _normalizado(sql)
    assert params == ("rep-1",)
    assert conexion.commits == 1
    assert conexion.rollbacks == 0


def test_fallback_usa_metadatos_captura_sobre_la_evidencia_principal():
    repo, cursor, _ = _repo([None, ("ev-principal", [0.25, 0.25, 0.25, 0.2])])

    resultado = repo.objetivo_redaccion("rep-1", ["ev-sec", "ev-principal"])

    assert resultado == {
        "placa_objetivo_por_evidencia": {"ev-principal": [0.25, 0.25, 0.25, 0.2]}
    }
    assert len(cursor.sentencias) == 2
    sql, params = cursor.sentencias[1]
    normalizado = _normalizado(sql)
    assert "metadatos_captura -> 'objetivo' -> 'bbox'" in normalizado
    assert "order by e.es_principal desc, e.orden asc" in normalizado
    assert params == (["ev-sec", "ev-principal"], "rep-1")


def test_fallback_usa_el_tap_cuando_no_hay_fila_ni_metadatos():
    """(c) Sin fila objetivo ni metadatos, la caja 0.3 sale del tap."""
    repo, cursor, conexion = _repo([
        None,
        ("ev-principal", None),
        ("ev-principal", Decimal("0.5"), Decimal("0.5")),
    ])

    resultado = repo.objetivo_redaccion("rep-1", ["ev-principal"])

    bbox = resultado["placa_objetivo_por_evidencia"]["ev-principal"]
    assert bbox == pytest.approx([0.35, 0.35, 0.3, 0.3])
    # La caja tiene lado 0.3 y su centro cae en el tap.
    assert bbox[2] == pytest.approx(0.3)
    assert bbox[3] == pytest.approx(0.3)
    assert bbox[0] + bbox[2] / 2 == pytest.approx(0.5)
    assert bbox[1] + bbox[3] / 2 == pytest.approx(0.5)
    # (aceptación 2) la bbox cumple la validez que exige NeuralMask.
    from neuralmask.redaccion import _bbox_valida

    assert _bbox_valida(bbox)
    # Tres lecturas: fila, metadatos y tap.
    assert len(cursor.sentencias) == 3
    sql, params = cursor.sentencias[2]
    normalizado = _normalizado(sql)
    assert "r.tap_x" in normalizado and "r.tap_y" in normalizado
    assert "order by e.es_principal desc, e.orden asc" in normalizado
    assert params == (["ev-principal"], "rep-1")
    assert conexion.commits == 1


def test_sin_tap_no_produce_entrada():
    """(d) Sin fila, sin metadatos y sin tap: fail-closed (todas ocultas)."""
    repo, _, _ = _repo([None, ("ev-principal", None), ("ev-principal", None, None)])

    assert repo.objetivo_redaccion("rep-1", ["ev-principal"]) == {
        "placa_objetivo_por_evidencia": {}
    }


@pytest.mark.parametrize("tap_x,tap_y", [
    (1.5, 0.5),          # fuera de 0..1
    (0.5, -0.1),         # fuera de 0..1
    ("0.5", 0.5),        # texto
    (True, 0.5),         # booleano no es coordenada
    (0.5, None),         # tap incompleto
    (None, None),        # ausente
])
def test_tap_invalido_no_produce_entrada(tap_x, tap_y):
    """(e) Un tap malo jamás conserva placas ni hace lanzar al puerto."""
    repo, _, _ = _repo([None, ("ev-principal", None), ("ev-principal", tap_x, tap_y)])

    assert repo.objetivo_redaccion("rep-1", ["ev-principal"]) == {
        "placa_objetivo_por_evidencia": {}
    }


def test_tap_presente_no_pisa_una_fila_objetivo_valida():
    """La precedencia manda: la fila objetivo gana sobre el tap."""
    repo, cursor, _ = _repo([("ev-objetivo", [0.1, 0.2, 0.3, 0.4])])

    resultado = repo.objetivo_redaccion("rep-1", ["ev-1"])

    assert resultado == {"placa_objetivo_por_evidencia": {"ev-objetivo": [0.1, 0.2, 0.3, 0.4]}}
    assert len(cursor.sentencias) == 1


@pytest.mark.parametrize("x,y,esperado", [
    (0.95, 0.02, [0.7, 0.0, 0.3, 0.3]),   # fixture del front: recorte por esquina
    (0.0, 0.0, [0.0, 0.0, 0.3, 0.3]),     # esquina superior izquierda
    (1.0, 1.0, [0.7, 0.7, 0.3, 0.3]),     # esquina inferior derecha
    (0.5, 0.5, [0.35, 0.35, 0.3, 0.3]),   # centro
])
def test_caja_desde_punto_espeja_al_front(x, y, esperado):
    """(f) Mismos fixtures que `cajaDesdePunto` del front (`vehiculo.logica.ts`)."""
    assert caja_desde_punto(x, y) == pytest.approx(esperado)


@pytest.mark.parametrize("x,y", [
    (-0.1, 0.5), (0.5, 1.2), ("0.5", 0.5), (True, 0.5), (0.5, None),
])
def test_caja_desde_punto_devuelve_none_ante_punto_invalido(x, y):
    assert caja_desde_punto(x, y) is None


@pytest.mark.parametrize("lado", [0.0, -0.1, 1.5, "0.3", True, None])
def test_caja_desde_punto_rechaza_lado_invalido(lado):
    assert caja_desde_punto(0.5, 0.5, lado) is None


def test_caja_desde_punto_admite_decimal_de_la_base():
    """`tap_x`/`tap_y` son `numeric(5,4)`: llegan como `Decimal`."""
    assert caja_desde_punto(Decimal("0.3294"), Decimal("0.7374")) == pytest.approx(
        [0.1794, 0.5874, 0.3, 0.3]
    )


@pytest.mark.parametrize("bbox", [
    None,
    [],
    [0.0, 0.0, 0.0],                       # longitud distinta de cuatro
    [1.2, 0.0, 0.1, 0.1],                  # fuera de 0..1
    [0.0, 0.0, 0.0, 0.0],                  # degenerada (sin área)
    [0.0, 0.0, 0.5, 0.5, 0.5],             # longitud distinta de cuatro
    [True, 0.0, 0.5, 0.5],                 # booleano no es número válido
    ["0.1", 0.0, 0.5, 0.5],                # texto
    "0.1,0.2,0.3,0.4",                     # no es lista
])
def test_bbox_invalida_o_ausente_no_produce_entrada(bbox):
    repo, _, _ = _repo([("ev-objetivo", bbox)])

    assert repo.objetivo_redaccion("rep-1", ["ev-1"]) == {
        "placa_objetivo_por_evidencia": {}
    }


def test_fallback_con_bbox_invalida_no_produce_entrada():
    repo, _, _ = _repo([None, ("ev-principal", [0.0, 0.0, 0.0, 0.0])])

    assert repo.objetivo_redaccion("rep-1", ["ev-principal"]) == {
        "placa_objetivo_por_evidencia": {}
    }


def test_metadatos_sin_objetivo_no_produce_entrada():
    repo, _, _ = _repo([None, ("ev-principal", None)])

    assert repo.objetivo_redaccion("rep-1", ["ev-principal"]) == {
        "placa_objetivo_por_evidencia": {}
    }


def test_sin_reporte_no_consulta_la_base():
    repo, cursor, conexion = _repo([])

    assert repo.objetivo_redaccion(None, ["ev-1"]) == {
        "placa_objetivo_por_evidencia": {}
    }
    assert cursor.sentencias == []
    assert conexion.commits == 0


def test_bbox_resuelta_conserva_la_placa_del_objetivo_y_oculta_el_resto():
    """Costura productiva: la bbox resuelta llega a `decidir_regiones`."""
    from neuralmask.redaccion import decidir_regiones

    repo, _, _ = _repo([("ev-principal", [0.2, 0.2, 0.4, 0.4])])
    resultado = repo.objetivo_redaccion("rep-1", ["ev-principal"])
    bbox_objetivo = resultado["placa_objetivo_por_evidencia"]["ev-principal"]

    detecciones = [
        {"clase": "placa", "bbox": [0.3, 0.3, 0.1, 0.05], "confianza": 0.9},  # centro dentro
        {"clase": "placa", "bbox": [0.7, 0.7, 0.1, 0.05], "confianza": 0.9},  # centro fuera
    ]
    ocultas = [region["bbox"] for region in decidir_regiones(detecciones, None, bbox_objetivo)]

    assert [0.3, 0.3, 0.1, 0.05] not in ocultas      # la placa del objetivo se conserva
    assert [0.7, 0.7, 0.1, 0.05] in ocultas          # el resto se difumina


def test_caja_del_tap_conserva_la_placa_del_objetivo_y_oculta_el_resto():
    """Aceptación 4: la caja del tap no protege todo el frame."""
    from neuralmask.redaccion import decidir_regiones

    repo, _, _ = _repo([
        None,
        ("ev-principal", None),
        ("ev-principal", Decimal("0.5"), Decimal("0.5")),
    ])
    resultado = repo.objetivo_redaccion("rep-1", ["ev-principal"])
    bbox_objetivo = resultado["placa_objetivo_por_evidencia"]["ev-principal"]

    detecciones = [
        {"clase": "placa", "bbox": [0.48, 0.48, 0.04, 0.04], "confianza": 0.9},  # centro (0.5, 0.5): dentro
        {"clase": "placa", "bbox": [0.8, 0.8, 0.1, 0.05], "confianza": 0.9},    # centro (0.85, 0.825): fuera
    ]
    ocultas = [region["bbox"] for region in decidir_regiones(detecciones, None, bbox_objetivo)]

    assert [0.48, 0.48, 0.04, 0.04] not in ocultas   # la placa del objetivo se conserva
    assert [0.8, 0.8, 0.1, 0.05] in ocultas           # la vecina se difumina


def test_bbox_invalida_deja_todas_las_placas_ocultas():
    """Sin bbox utilizable no hay clave y la política es fail-closed."""
    from neuralmask.redaccion import decidir_regiones

    repo, _, _ = _repo([("ev-principal", [1.5, 0.0, 0.1, 0.1])])
    resultado = repo.objetivo_redaccion("rep-1", ["ev-principal"])
    assert resultado == {"placa_objetivo_por_evidencia": {}}
    bbox_objetivo = resultado["placa_objetivo_por_evidencia"].get("ev-principal")

    regiones = decidir_regiones(
        [{"clase": "placa", "bbox": [0.3, 0.3, 0.1, 0.05], "confianza": 0.9}],
        None, bbox_objetivo,
    )
    assert regiones == [{"tipo": "placa", "bbox": [0.3, 0.3, 0.1, 0.05]}]


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
