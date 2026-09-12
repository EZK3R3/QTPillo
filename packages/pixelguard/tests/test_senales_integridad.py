"""Pruebas determinísticas del evaluador de integridad sin IO."""

import unittest

from qtpillo_pixelguard.contratos import HechosInspeccion, validar_contra_esquema
from qtpillo_pixelguard.pipeline import componer_corrida
from qtpillo_pixelguard.senales import (
    MAX_BYTES,
    MAX_DIMENSION,
    evaluar_integridad,
    mediciones_compatibles_con_perfil,
    origen_de_mediciones,
)


class TestSenalesIntegridad(unittest.TestCase):
    def test_limites_exactos_y_uno_mas(self):
        def medir(**cambios):
            base = dict(
                estado="valida", formato="png", tamano_bytes=MAX_BYTES,
                ancho_px=MAX_DIMENSION, alto_px=MAX_DIMENSION,
                legible=True, origen_dato="real",
            )
            base.update(cambios)
            return {m["clave"]: m for m in evaluar_integridad(HechosInspeccion(**base))}

        exactos = medir()
        self.assertTrue(exactos["tamano_valido"]["valor_bool"])
        self.assertTrue(exactos["dimensiones_validas"]["valor_bool"])
        mas = medir(tamano_bytes=MAX_BYTES + 1, ancho_px=MAX_DIMENSION + 1)
        self.assertFalse(mas["tamano_valido"]["valor_bool"])
        self.assertFalse(mas["dimensiones_validas"]["valor_bool"])
    def test_contrato_valido_y_repetible(self):
        hecho = HechosInspeccion(
            estado="valida", formato="png", mime="image/png", tamano_bytes=24,
            ancho_px=8, alto_px=6, legible=True, origen_dato="real",
            metadatos={"coherentes": True},
        )
        primera = evaluar_integridad(hecho)
        segunda = evaluar_integridad(hecho)
        self.assertEqual(primera, segunda)
        self.assertEqual(origen_de_mediciones(primera), "real")
        self.assertTrue(all(m["estado"] == "evaluada" for m in primera))

    def test_invalido_no_inventa_mediciones(self):
        hecho = HechosInspeccion(
            estado="ilegible", legible=False, origen_dato="simulado",
        )
        mediciones = evaluar_integridad(hecho)
        self.assertTrue(all(m["estado"] == "fallida" for m in mediciones))
        self.assertTrue(all(m["valor"] is None and m["valor_bool"] is None for m in mediciones))
        self.assertEqual(origen_de_mediciones(mediciones), "simulado")

    def test_detalle_solo_contiene_datos_seguros(self):
        hecho = HechosInspeccion(
            estado="valida", formato="png", mime="image/png", tamano_bytes=24,
            ancho_px=8, alto_px=6, legible=True, origen_dato="simulado",
        )
        for medicion in evaluar_integridad(hecho):
            self.assertNotIn("imagen_bytes", medicion["detalle"])
            self.assertNotIn("ruta", medicion["detalle"])
            self.assertEqual(medicion["detalle"]["origen_dato"], "simulado")

    def test_contrato_rechaza_coerciones_y_dimensiones_invalidas(self):
        with self.assertRaises(Exception):
            HechosInspeccion(
                estado="valida", formato="png", tamano_bytes="24", ancho_px=1,
                alto_px=1, legible=True, origen_dato="real",
            )

    def test_integracion_detalle_canonico_y_schema(self):
        # Reutiliza el perfil vigente y sus señales existentes: la inspección
        # no inventa pesos/umbrales ni conecta claves fuera del perfil.
        from test_frontera_contractual import (  # noqa: PLC0415
            EV1, mediciones_evidencia, perfil_valido,
        )
        from qtpillo_pixelguard.perfil import cargar_perfil  # noqa: PLC0415

        perfil = cargar_perfil(perfil_valido())
        inspeccionadas = mediciones_compatibles_con_perfil(
            evaluar_integridad(HechosInspeccion(
                estado="valida", formato="png", mime="image/png",
                tamano_bytes=128, ancho_px=8, alto_px=6, legible=True,
                origen_dato="real", metadatos={"coherentes": True},
            )),
            perfil,
        )
        mediciones = mediciones_evidencia()
        mediciones = [m for m in mediciones if m["clave"] != "exif_consistente"]
        mediciones.extend(inspeccionadas)
        resultado = componer_corrida(
            perfil, {EV1: mediciones},
            {etapa: (lambda: {}) for etapa in perfil.pipeline_etapas},
            origen_dato="real",
        )
        self.assertIsInstance(resultado, dict)
        validar_contra_esquema(resultado)
        detalles = [s["detalle"] for s in resultado["evidencias"][0]["senales"]]
        self.assertTrue(any(d.get("origen_dato") == "real" for d in detalles))
        with self.assertRaises(Exception):
            HechosInspeccion(
                estado="valida", formato="png", tamano_bytes=24, ancho_px=0,
                alto_px=1, legible=True, origen_dato="real",
            )


if __name__ == "__main__":
    unittest.main()
