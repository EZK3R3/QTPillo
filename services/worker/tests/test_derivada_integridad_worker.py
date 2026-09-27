"""HF-neurocnt-derivada-integridad: la derivada `redactada` queda verificada.

Cubre la costura productiva del hotfix: `coordinar_redaccion` marca la derivada
redactada **después** de reconciliar (no en el INSERT), y el adaptador Postgres
fija `integridad_verificada_en` con el predicado real de la base y una sola
transacción por fase, igual que producción.
"""

from __future__ import annotations

from unittest import mock

import pytest

from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio
from qtpillo_worker.orquestacion.redaccion import coordinar_redaccion

MODELO = "11111111-1111-4111-8111-111111111111"


def _salida_reconciliada() -> dict:
    return {
        "redactada": b"DERIVADA",
        "miniatura": b"MINIATURA",
        "meta": {},
        "ref_ejecucion": "ref",
        "artefactos": [
            {"id": "derivada-redactada", "tipo": "redactada"},
            {"id": "derivada-miniatura", "tipo": "miniatura"},
        ],
    }


def _coordinar(**kwargs) -> dict:
    with mock.patch(
        "qtpillo_worker.orquestacion.redaccion.procesar_imagen",
        return_value=_salida_reconciliada(),
    ):
        return coordinar_redaccion(
            "evidencia-1", b"ORIGINAL", modelo_id=MODELO,
            consultar_derivada=lambda *_a, **_k: None,
            **kwargs,
        )


def test_coordinar_redaccion_marca_solo_la_redactada():
    marcadas: list[str] = []
    _coordinar(marcar_derivada_verificada=marcadas.append)
    assert marcadas == ["derivada-redactada"]


def test_coordinar_redaccion_sin_marcador_es_compatible():
    # Sin callable el puerto es no-op: los arneses legados siguen funcionando.
    salida = _coordinar()
    assert salida["evidencia_id"] == "evidencia-1"
    assert salida["artefactos"][0]["id"] == "derivada-redactada"


def test_coordinar_redaccion_propaga_fallo_de_marca():
    def falla(_evidencia_id):
        raise RuntimeError("integridad no fijada")

    with pytest.raises(RuntimeError, match="integridad no fijada"):
        _coordinar(marcar_derivada_verificada=falla)


def _coordinar_reuso(existente: str, **kwargs) -> dict:
    """Rama de reuso: `consultar_derivada` responde una derivada ya valida."""
    with mock.patch(
        "qtpillo_worker.orquestacion.redaccion.procesar_imagen",
    ) as procesar:
        salida = coordinar_redaccion(
            "evidencia-1", b"ORIGINAL", modelo_id=MODELO,
            consultar_derivada=lambda *_a, **_k: existente,
            **kwargs,
        )
    # El reuso corta antes de NeuralMask: no se reprocesa la imagen.
    assert not procesar.called
    return salida


def test_coordinar_redaccion_marca_en_reuso():
    # `neuralmask_derivada_valida()` no exige `integridad_verificada_en`, asi que
    # las redactadas historicas se reutilizarian sin marcar. La marca en reuso es
    # lo que hace que `evidencias_procesables()` deje de devolver 0.
    marcadas: list[str] = []
    salida = _coordinar_reuso(
        "derivada-historica", marcar_derivada_verificada=marcadas.append,
    )
    assert salida["reutilizada"] is True
    assert salida["derivada_id"] == "derivada-historica"
    assert marcadas == ["derivada-historica"]


def test_coordinar_redaccion_reuso_sin_marcador_es_compatible():
    # Sin callable el puerto es no-op: los arneses legados siguen reutilizando.
    salida = _coordinar_reuso("derivada-historica")
    assert salida["reutilizada"] is True
    assert salida["derivada_id"] == "derivada-historica"


def test_coordinar_redaccion_reuso_propaga_fallo_de_marca():
    def falla(_evidencia_id):
        raise RuntimeError("integridad no fijada en reuso")

    with pytest.raises(RuntimeError, match="integridad no fijada en reuso"):
        _coordinar_reuso("derivada-historica", marcar_derivada_verificada=falla)


class _CursorEscritura:
    def __init__(self):
        self.sentencias = []

    def execute(self, sql, params):
        self.sentencias.append((sql, params))

    def close(self):
        return None


class _ConexionEscritura:
    def __init__(self):
        self.cursor_obj = _CursorEscritura()
        self.commits = 0
        self.rollbacks = 0

    def cursor(self):
        return self.cursor_obj

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1

    def close(self):
        return None


def test_marcar_derivada_verificada_fija_solo_redactadas_vivas():
    conexiones = []

    def connect(_url):
        conexion = _ConexionEscritura()
        conexiones.append(conexion)
        return conexion

    repo = PostgresRepositorio("postgres://test", connect=connect)
    fase = repo.marcar_derivada_verificada("evidencia-1")

    assert fase == "evidencias_derivada_verificada"
    assert [c.commits for c in conexiones] == [1]
    assert [c.rollbacks for c in conexiones] == [0]
    sql, params = conexiones[0].cursor_obj.sentencias[0]
    normalizado = " ".join(sql.lower().split())
    assert "update public.evidencias" in normalizado
    assert "integridad_verificada_en = coalesce(integridad_verificada_en, now())" in normalizado
    assert "tipo = 'redactada'" in normalizado
    assert "purgado_en is null" in normalizado
    # El UPDATE es acotado: no reintroduce bytes, ruta ni hashes.
    assert "sha256_servidor" not in normalizado
    assert "ruta_storage" not in normalizado
    assert params == ("evidencia-1",)
