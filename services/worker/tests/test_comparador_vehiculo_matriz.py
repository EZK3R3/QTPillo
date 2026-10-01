"""CA-runt-comparador-alerta · T5: matriz del comparador determinístico.

Cubre la matriz completa: iguales normalizados + confiables → `coincide`;
distintos + confiables → `discrepa`; falta/baja confianza → `indeterminado`;
ficha sin clase → clase `indeterminado`; alias cerrados; umbral 0.5; y que un
input raro NUNCA lanza (queda `indeterminado`).
"""

from __future__ import annotations

import pytest

from qtpillo_worker.orquestacion.comparador_vehiculo import (
    atributos_discrepantes,
    comparar_atributos,
    normalizar_valor,
)


def _obs(color, marca, clase, *, cc=0.9, mc=0.9, kc=0.9):
    return {
        "color": color, "marca": marca, "clase": clase,
        "color_conf": cc, "marca_conf": mc, "clase_conf": kc,
    }


def _ficha(color, marca, clase):
    return {"color": color, "marca": marca, "clase": clase}


class TestMatriz:
    def test_iguales_confiables_coincide(self):
        salida = comparar_atributos(
            _obs("rojo", "toyota", "automovil"),
            _ficha("ROJO", "TOYOTA", "AUTOMOVIL"),
        )
        assert salida["color"]["resultado"] == "coincide"
        assert salida["marca"]["resultado"] == "coincide"
        assert salida["clase"]["resultado"] == "coincide"
        assert salida["fuente_ficha"] == "mock"

    def test_distintos_confiables_discrepa(self):
        salida = comparar_atributos(
            _obs("rojo", "mazda", "camion"),
            _ficha("AZUL", "TOYOTA", "CAMION"),
        )
        assert salida["color"]["resultado"] == "discrepa"
        assert salida["marca"]["resultado"] == "discrepa"
        assert salida["clase"]["resultado"] == "coincide"

    def test_confianza_baja_indeterminado(self):
        salida = comparar_atributos(
            _obs("rojo", "mazda", "camion", cc=0.2),
            _ficha("AZUL", "TOYOTA", "CAMION"),
        )
        assert salida["color"]["resultado"] == "indeterminado"
        assert salida["marca"]["resultado"] == "discrepa"

    def test_valor_observado_ausente_indeterminado(self):
        salida = comparar_atributos(
            _obs(None, "toyota", "automovil"),
            _ficha("ROJO", "TOYOTA", "AUTOMOVIL"),
        )
        assert salida["color"]["resultado"] == "indeterminado"
        assert salida["marca"]["resultado"] == "coincide"

    def test_ficha_sin_clase_indeterminado(self):
        salida = comparar_atributos(
            _obs("rojo", "toyota", "automovil"),
            _ficha("ROJO", "TOYOTA", None),
        )
        assert salida["clase"]["resultado"] == "indeterminado"

    def test_sin_observacion_todo_indeterminado(self):
        salida = comparar_atributos(None, _ficha("ROJO", "TOYOTA", "AUTOMOVIL"))
        assert [salida[a]["resultado"] for a in ("color", "marca", "clase")] == [
            "indeterminado", "indeterminado", "indeterminado",
        ]

    def test_umbral_frontera(self):
        assert comparar_atributos(
            _obs("rojo", "toyota", "automovil", cc=0.5),
            _ficha("ROJO", "TOYOTA", "AUTOMOVIL"),
        )["color"]["resultado"] == "coincide"
        assert comparar_atributos(
            _obs("rojo", "toyota", "automovil", cc=0.4999),
            _ficha("ROJO", "TOYOTA", "AUTOMOVIL"),
        )["color"]["resultado"] == "indeterminado"


class TestAlias:
    def test_alias_color_gris_plata(self):
        assert normalizar_valor("PLATA", "color") == normalizar_valor("gris", "color")

    def test_alias_marca_chevrolet_chevy(self):
        assert normalizar_valor("Chevy", "marca") == normalizar_valor("chevrolet", "marca")

    def test_alias_clase_carro_automovil(self):
        assert normalizar_valor("CARRO", "clase") == normalizar_valor("automóvil", "clase")

    def test_alias_compara_equivalente(self):
        salida = comparar_atributos(
            _obs("plateado", "chevy", "carro"),
            _ficha("GRIS", "CHEVROLET", "AUTOMOVIL"),
        )
        assert salida["color"]["resultado"] == "coincide"
        assert salida["marca"]["resultado"] == "coincide"
        assert salida["clase"]["resultado"] == "coincide"


class TestRobustez:
    @pytest.mark.parametrize("observado,ficha", [
        (None, None), ("no-dict", 5), ({}, {}), ({"color_conf": True}, {"color": 1}),
    ])
    def test_input_raro_no_lanza(self, observado, ficha):
        salida = comparar_atributos(observado, ficha)
        assert salida["fuente_ficha"] == "mock"
        assert all(salida[a]["resultado"] == "indeterminado" for a in ("color", "marca", "clase"))

    def test_conf_booleana_no_confiable(self):
        salida = comparar_atributos(
            {"color": "rojo", "color_conf": True},
            _ficha("ROJO", None, None),
        )
        assert salida["color"]["resultado"] == "indeterminado"


class TestDiscrepantes:
    def test_lista_en_orden_fijo(self):
        salida = comparar_atributos(
            _obs("rojo", "mazda", "camion"),
            _ficha("AZUL", "TOYOTA", "CAMION"),
        )
        assert atributos_discrepantes(salida) == ["color", "marca"]

    def test_sin_comparacion_vacia(self):
        assert atributos_discrepantes(None) == []


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
