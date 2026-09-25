"""Tests del CLI de verificación barata (T3, CA-robustez-bucle-live)."""

from __future__ import annotations

import json

from qtpillo_worker import contratos_cli


def test_snapshot_invalido_sale_2(capsys):
    codigo = contratos_cli.main(["--snapshot", "/ruta/que/no/existe.json"])
    salida = json.loads(capsys.readouterr().out)
    assert codigo == 2
    assert salida["ok"] is False
    assert salida["codigo"] == "contratos_configuracion_invalida"


def test_snapshot_real_lista_hallazgos(capsys):
    codigo = contratos_cli.main([])
    salida = json.loads(capsys.readouterr().out)
    # Con el perfil v10 vigente hay productores declarados sin implementación.
    assert codigo == 2
    assert salida["ok"] is False
    productores = {h["productor_id"] for h in salida["capacidad"]["sin_capacidad"]}
    assert "deteccion-objetos" in productores
    # gps_en_ciudad / exif_gps_desvio tienen evaluador determinista registrado.
    assert "motor-reglas-pico-placa" not in productores
    assert salida["formato"]["ok"] is True
