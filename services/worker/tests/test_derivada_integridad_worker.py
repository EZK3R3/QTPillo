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
    # Aun sin marcador, el `id` interno no viaja en el resultado contractual.
    assert "id" not in salida["artefactos"][0]
    assert salida["artefactos"][0]["tipo"] == "redactada"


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


# --- HF-artefacto-id-resultado-invalido: el `id` de la fila no es contractual ---

_EVIDENCIA = "00000000-0000-4000-8000-0000000000aa"


def _fila_artefacto(tipo: str, fila_id: str) -> dict:
    """Simula `confirmar_registro`/`registrar_derivada`: DTO contractual + `id`."""
    return {
        "id": fila_id,
        "evidencia_id": _EVIDENCIA,
        "tipo": tipo,
        "ruta_storage": f"{_EVIDENCIA}/{_EVIDENCIA}/{_EVIDENCIA}_{tipo}.jpg",
        "sha256": "a" * 64,
        "mime": "image/jpeg",
        "tamano_bytes": 256,
        "ancho_px": 64,
        "alto_px": 48,
        "modelo_id": MODELO,
        "regiones_redactadas": None,
    }


def _salida_con_filas() -> dict:
    return {
        "redactada": b"DERIVADA",
        "miniatura": b"MINIATURA",
        "meta": {},
        "ref_ejecucion": "ref",
        "artefactos": [
            _fila_artefacto("redactada", "fila-redactada"),
            _fila_artefacto("miniatura", "fila-miniatura"),
        ],
    }


def _coordinar_con_filas(**kwargs) -> dict:
    with mock.patch(
        "qtpillo_worker.orquestacion.redaccion.procesar_imagen",
        return_value=_salida_con_filas(),
    ):
        return coordinar_redaccion(
            "evidencia-1", b"ORIGINAL", modelo_id=MODELO,
            consultar_derivada=lambda *_a, **_k: None,
            **kwargs,
        )


def test_coordinar_redaccion_retira_id_interno_de_los_artefactos():
    marcadas: list[str] = []
    salida = _coordinar_con_filas(marcar_derivada_verificada=marcadas.append)

    # El id se consume para marcar la redactada...
    assert marcadas == ["fila-redactada"]
    # ...y NO se propaga al resultado que valida/publica el contrato cerrado.
    assert all("id" not in arte for arte in salida["artefactos"])
    assert [arte["tipo"] for arte in salida["artefactos"]] == ["redactada", "miniatura"]
    assert salida["artefactos"][0]["ruta_storage"].endswith("_redactada.jpg")


def test_artefactos_retirados_validan_contra_resultado_antifraude():
    """Costura productiva: `artefactos.items` es `additionalProperties:false`."""
    import json
    import pathlib

    import jsonschema

    esquema = json.loads(
        (
            pathlib.Path(__file__).resolve().parents[3]
            / "packages" / "contracts" / "schemas" / "resultado_antifraude.v1.json"
        ).read_text(encoding="utf-8")
    )
    contenedor = {
        "type": "object",
        "required": ["artefactos"],
        "properties": {"artefactos": esquema["properties"]["artefactos"]},
        "$defs": esquema["$defs"],
    }

    # Reproduce la fuga reportada: el artefacto con `id` es rechazado.
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(
            {"artefactos": [_fila_artefacto("redactada", "fila-redactada")]},
            contenedor,
        )

    salida = _coordinar_con_filas()
    jsonschema.validate({"artefactos": salida["artefactos"]}, contenedor)


def test_artefacto_sin_id_no_falla_ni_marca():
    """Edge: DTO ya contractual (sin `id`) → intacto y sin invocar el marcador."""
    contractual = _fila_artefacto("redactada", "no-aplica")
    contractual.pop("id")
    salida_nm = _salida_con_filas()
    salida_nm["artefactos"] = [contractual]
    marcadas: list[str] = []

    with mock.patch(
        "qtpillo_worker.orquestacion.redaccion.procesar_imagen",
        return_value=salida_nm,
    ):
        salida = coordinar_redaccion(
            "evidencia-1", b"ORIGINAL", modelo_id=MODELO,
            consultar_derivada=lambda *_a, **_k: None,
            marcar_derivada_verificada=marcadas.append,
        )

    assert marcadas == []
    assert salida["artefactos"] == [contractual]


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
