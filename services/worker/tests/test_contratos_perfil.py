"""Tests de la verificación barata del perfil (T3, CA-robustez-bucle-live)."""

from __future__ import annotations

from types import SimpleNamespace

from qtpillo_worker.contratos_perfil import (
    SnapshotInvalido,
    cargar_snapshot_perfil,
    perfil_desde_snapshot,
    verificar_capacidad,
    verificar_coherencia,
    verificar_formato_identificadores,
)


def _declaracion(productor_id, senales=(), modelo_clave=None):
    return SimpleNamespace(
        productor_id=productor_id, modelo_clave=modelo_clave,
        modelo_id="00000000-0000-4000-8000-00000000000a",
        senales_esperadas=tuple(senales), timeout_ms=None, insumos=(),
    )


def _perfil(umbrales=None, pesos_intra=None, productores=None):
    return SimpleNamespace(
        umbrales=umbrales or {},
        pesos_intra=pesos_intra or {},
        productores_por_etapa=productores or {},
    )


def test_snapshot_carga_sin_red():
    snapshot = cargar_snapshot_perfil()
    assert snapshot["_meta"]["clave"] == "perfil-2026-09-v10"
    assert snapshot["_meta"]["origen"] in {"remoto", "local"}
    assert len(snapshot["catalogo"]) >= 18
    perfil = perfil_desde_snapshot(snapshot)
    assert perfil.productores_por_etapa


def test_snapshot_invalido():
    import json
    import tempfile
    from pathlib import Path

    with tempfile.TemporaryDirectory() as tmp:
        ruta = Path(tmp) / "malo.json"
        ruta.write_text(json.dumps({"_meta": {"clave": "otro"}}), encoding="utf-8")
        try:
            cargar_snapshot_perfil(ruta)
            assert False, "debía rechazar el snapshot"
        except SnapshotInvalido:
            pass


def test_capacidad_del_perfil_vigente_nombra_productores_sin_implementacion():
    perfil = perfil_desde_snapshot(cargar_snapshot_perfil())
    resultado = verificar_capacidad(perfil)
    ids = {item["productor_id"] for item in resultado["sin_capacidad"]}
    assert "motor-reglas-pico-placa" in ids
    assert "deteccion-objetos" in ids
    assert resultado["total_declarados"] >= 1


def test_capacidad_negativa_productor_sin_implementacion():
    perfil = SimpleNamespace(
        recaptura=None, ia_generada=None, splicing=None,
        productores_por_etapa={"motor_reglas": (_declaracion(
            "motor-reglas-pico-placa", ["gps_en_ciudad"],
        ),)},
    )
    resultado = verificar_capacidad(perfil)
    assert any(
        item["productor_id"] == "motor-reglas-pico-placa"
        for item in resultado["sin_capacidad"]
    )


def test_coherencia_familia_divergente():
    perfil = _perfil(
        umbrales={"hora_vs_sol": {"familia": "contexto", "politica": "degradante"}},
        pesos_intra={"contexto": {"hora_vs_sol": 0.5}},
    )
    catalogo = [{"clave": "hora_vs_sol", "familia": "gps_hora", "politica": "degradante"}]
    resultado = verificar_coherencia(perfil, catalogo)
    hallazgos = {h["tipo"]: h for h in resultado["hallazgos"]}
    assert "familia_divergente" in hallazgos
    assert hallazgos["familia_divergente"]["familia_esperada"] == "gps_hora"
    assert hallazgos["familia_divergente"]["familia_declarada"] == "contexto"


def test_coherencia_peso_sin_umbral_y_dueno_duplicado():
    perfil = _perfil(
        umbrales={"hora_vs_sol": {"familia": "gps_hora", "politica": "degradante"}},
        pesos_intra={"gps_hora": {"hora_vs_sol": 0.5, "senal_huerfana": 0.5}},
        productores={
            "contexto": (_declaracion("p1", ["hora_vs_sol"]),),
            "motor_reglas": (_declaracion("p2", ["hora_vs_sol"]),),
        },
    )
    catalogo = [{"clave": "hora_vs_sol", "familia": "gps_hora", "politica": "degradante"}]
    tipos = {h["tipo"] for h in verificar_coherencia(perfil, catalogo)["hallazgos"]}
    assert "peso_sin_umbral" in tipos
    assert "dueno_duplicado" in tipos


def test_formato_identificadores_uuid_a_str():
    resultado = verificar_formato_identificadores()
    assert resultado["ok"] is True
    assert resultado["estado_medicion"] == "evaluada"


def test_formato_falla_si_se_quita_id_como_str(monkeypatch):
    from qtpillo_worker.orquestacion import analisis

    monkeypatch.setattr(analisis, "_id_como_str", lambda valor: valor)
    resultado = verificar_formato_identificadores()
    assert resultado["ok"] is False
    assert resultado["ids_no_str"] >= 1
