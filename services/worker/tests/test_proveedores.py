"""Tests de la autorización, registro y verificación de proveedores remotos."""

from __future__ import annotations

import unittest

from qtpillo_pixelguard.dataset import (
    AutorizacionProveedor,
    TransferenciaNoAutorizada,
)
from qtpillo_worker.proveedores import (
    DATOS_TRANSFERIBLES,
    autorizar_proveedor,
    excluir_proveedor_no_autorizado,
    registrar_transferencia,
    revocar_proveedor,
    verificar_autorizacion,
    verificar_eliminacion_transferencia,
)


class TestAutorizarProveedor(unittest.TestCase):
    def setUp(self) -> None:
        self.base = dict(
            nombre="claude-remoto",
            proposito="Scoring remoto con claude-haiku-4-5",
            datos_transferidos=["imagen_miniatura", "metadatos_saneados"],
            condiciones_retencion="Borra la copia en menos de 60s",
            limite_costo_usd=10.0,
            limite_segundos=300,
            autorizado_por="0" * 32 + "abcd",
        )

    def test_autorizacion_valida(self) -> None:
        a = autorizar_proveedor(**self.base)
        self.assertTrue(a.autorizado)
        self.assertEqual(a.nombre, "claude-remoto")

    def test_persistir_callback_recibe_dict(self) -> None:
        recibidas: list[dict] = []
        def persistir(payload: dict) -> str:
            recibidas.append(payload)
            return "uuid-100"
        a = autorizar_proveedor(persistir=persistir, **self.base)
        self.assertEqual(len(recibidas), 1)
        self.assertEqual(recibidas[0]["id"], "uuid-100")

    def test_datos_no_transferibles_rechaza(self) -> None:
        base = dict(self.base, datos_transferidos=["original_pesado"])
        with self.assertRaises(TransferenciaNoAutorizada):
            autorizar_proveedor(**base)

    def test_costo_negativo_rechaza(self) -> None:
        base = dict(self.base, limite_costo_usd=-1.0)
        with self.assertRaises(TransferenciaNoAutorizada):
            autorizar_proveedor(**base)

    def test_costo_excesivo_rechaza(self) -> None:
        base = dict(self.base, limite_costo_usd=10_000.0)
        with self.assertRaises(TransferenciaNoAutorizada):
            autorizar_proveedor(**base)

    def test_segundos_cero_rechaza(self) -> None:
        base = dict(self.base, limite_segundos=0)
        with self.assertRaises(TransferenciaNoAutorizada):
            autorizar_proveedor(**base)

    def test_datos_vacios_permitidos(self) -> None:
        # Lista vacía es OK: el proveedor técnicamente no recibe nada
        # sensible; puede ser solo metadatos de calibración.
        base = dict(self.base, datos_transferidos=[])
        a = autorizar_proveedor(**base)
        self.assertEqual(a.datos_transferidos, [])


class TestRevocarYVerificar(unittest.TestCase):
    def test_revocar_marca_sin_eliminar(self) -> None:
        revocaciones: dict[str, bool] = {}
        self.assertTrue(revocar_proveedor("prov-1", revocaciones))
        self.assertIn("prov-1", revocaciones)
        self.assertFalse(revocaciones["prov-1"])

    def test_verificar_autorizacion_inexistente_none(self) -> None:
        self.assertIsNone(verificar_autorizacion("p", proveedores={}))

    def test_verificar_autorizacion_revocada_none(self) -> None:
        proveedores = {"p": {"nombre": "p", "autorizado": False,
                              "proposito": "x", "datos_transferidos": [],
                              "limite_costo_usd": 1.0, "limite_segundos": 60}}
        self.assertIsNone(verificar_autorizacion("p", proveedores=proveedores))

    def test_verificar_autorizacion_vigente(self) -> None:
        proveedores = {"p": {"nombre": "p", "autorizado": True,
                              "proposito": "x", "datos_transferidos": [],
                              "limite_costo_usd": 1.0, "limite_segundos": 60}}
        a = verificar_autorizacion("p", proveedores=proveedores)
        self.assertIsNotNone(a)
        self.assertTrue(a.autorizado)


class TestRegistrarTransferencia(unittest.TestCase):
    def setUp(self) -> None:
        self.autorizacion = AutorizacionProveedor(
            version=1, nombre="p", autorizado=True,
            proposito="x", datos_transferidos=[],
            condiciones_retencion="c",
            limite_costo_usd=10.0, limite_segundos=300,
        )

    def test_registro_exitoso_sin_exceder(self) -> None:
        r = registrar_transferencia(
            "v", "p", "m", 1024, 2.5, "exito",
            autorizacion=self.autorizacion,
            costo_acumulado=0.0, tiempo_segundos=10.0,
        )
        self.assertEqual(r.resultado, "exito")
        self.assertEqual(r.costo_usd, 2.5)

    def test_registro_con_proveedor_no_autorizado_rechaza(self) -> None:
        zap_no_auth = AutorizacionProveedor(
            version=1, nombre="p", autorizado=False,
            proposito="x", datos_transferidos=[],
            condiciones_retencion="c",
            limite_costo_usd=10.0, limite_segundos=300,
        )
        with self.assertRaises(TransferenciaNoAutorizada):
            registrar_transferencia(
                "v", "p", "m", 1024, 2.5, "exito",
                autorizacion=zap_no_auth,
            )

    def test_registro_con_sin_autorizacion_rechaza(self) -> None:
        with self.assertRaises(TransferenciaNoAutorizada):
            registrar_transferencia(
                "v", "p", "m", 1024, 2.5, "exito",
                autorizacion=None,
            )

    def test_limite_costo_excedido(self) -> None:
        with self.assertRaises(TransferenciaNoAutorizada):
            registrar_transferencia(
                "v", "p", "m", 1024, 11.0, "exito",
                autorizacion=self.autorizacion,
                costo_acumulado=0.0, tiempo_segundos=10.0,
            )

    def test_limite_tiempo_excedido(self) -> None:
        with self.assertRaises(TransferenciaNoAutorizada):
            registrar_transferencia(
                "v", "p", "m", 1024, 1.0, "exito",
                autorizacion=self.autorizacion,
                costo_acumulado=0.0, tiempo_segundos=400.0,
            )

    def test_resultado_invalido(self) -> None:
        with self.assertRaises(TransferenciaNoAutorizada):
            registrar_transferencia(
                "v", "p", "m", 1024, 1.0, "estado_desconocido",
                autorizacion=self.autorizacion,
            )

    def test_volumen_negativo(self) -> None:
        with self.assertRaises(TransferenciaNoAutorizada):
            registrar_transferencia(
                "v", "p", "m", -1, 1.0, "exito",
                autorizacion=self.autorizacion,
            )

    def test_costo_negativo(self) -> None:
        with self.assertRaises(TransferenciaNoAutorizada):
            registrar_transferencia(
                "v", "p", "m", 1024, -0.01, "exito",
                autorizacion=self.autorizacion,
            )

    def test_acumulado_cerca_del_limite_puede_pasar(self) -> None:
        # costo_acumulado=9.5 + nuevo=0.4 = 9.9 ≤ 10.0 OK
        r = registrar_transferencia(
            "v", "p", "m", 1024, 0.4, "exito",
            autorizacion=self.autorizacion,
            costo_acumulado=9.5, tiempo_segundos=10.0,
        )
        self.assertEqual(r.costo_usd, 0.4)

    def test_acumulado_sobre_limite_rechaza(self) -> None:
        # costo_acumulado=10.0 + nuevo=0.4 = 10.4 > 10.0
        with self.assertRaises(TransferenciaNoAutorizada):
            registrar_transferencia(
                "v", "p", "m", 1024, 0.4, "exito",
                autorizacion=self.autorizacion,
                costo_acumulado=10.0, tiempo_segundos=10.0,
            )


class TestVerificarEliminacion(unittest.TestCase):
    def test_side_channel(self) -> None:
        verif = {"t1": True, "t2": False}
        self.assertTrue(verificar_eliminacion_transferencia("t1", verificaciones=verif))
        self.assertFalse(verificar_eliminacion_transferencia("t2", verificaciones=verif))

    def test_storage_con_callable(self) -> None:
        class _S:
            def verificar_eliminacion_remota(self, _id: str) -> bool:
                return _id == "t-buena"
        self.assertTrue(verificar_eliminacion_transferencia("t-buena", storage=_S()))
        self.assertFalse(verificar_eliminacion_transferencia("t-mala", storage=_S()))

    def test_id_vacio(self) -> None:
        self.assertFalse(verificar_eliminacion_transferencia(""))


class TestExcluirProveedor(unittest.TestCase):
    def test_causa_unica_y_segura(self) -> None:
        causa = excluir_proveedor_no_autorizado("prov-x")
        self.assertEqual(causa, "proveedor_no_autorizado")

    def test_id_vacio_rechaza(self) -> None:
        with self.assertRaises(TransferenciaNoAutorizada):
            excluir_proveedor_no_autorizado("")


class TestDatosTransferibles(unittest.TestCase):
    def test_datos_canonicos_incluyen_miniatura(self) -> None:
        # Las imágenes originales NO están en la lista: la frontera solo
        # permite derivados seguros. Si alguien intenta añadir "original"
        # se rompe el contrato de privacidad.
        self.assertNotIn("original", DATOS_TRANSFERIBLES)
        self.assertIn("imagen_miniatura", DATOS_TRANSFERIBLES)
        self.assertIn("metadatos_saneados", DATOS_TRANSFERIBLES)


if __name__ == "__main__":
    unittest.main()


class TestAutorizacionIAOriginal(unittest.TestCase):
    """CA8: imagen_original exige destino HTTPS y retención verificable."""

    def _base(self) -> dict:
        return dict(
            nombre="innti-dev",
            proposito="Indicios de imagen generada por IA",
            datos_transferidos=["imagen_original", "metadatos_saneados"],
            condiciones_retencion="Retención cero bajo contrato",
            limite_costo_usd=0.0,
            limite_segundos=30,
            autorizado_por="0" * 32 + "abcd",
        )

    def test_imagen_original_sin_destino_rechaza(self) -> None:
        with self.assertRaises(TransferenciaNoAutorizada):
            autorizar_proveedor(**self._base())

    def test_imagen_original_con_destino_y_retencion(self) -> None:
        autorizacion = autorizar_proveedor(
            **self._base(),
            destino_base_url="https://api.innti.dev",
            retencion_modo="zdr_contrato",
            retencion_dias=0,
            retencion_vigencia="2026-12-31",
        )
        self.assertEqual(autorizacion.destino_base_url, "https://api.innti.dev")
        self.assertEqual(autorizacion.retencion_dias, 0)

    def test_zdr_con_retencion_no_cero_rechaza(self) -> None:
        with self.assertRaises(TransferenciaNoAutorizada):
            autorizar_proveedor(
                **self._base(),
                destino_base_url="https://api.innti.dev",
                retencion_modo="zdr_contrato",
                retencion_dias=30,
                retencion_vigencia="2026-12-31",
            )

    def test_imagen_original_es_transferible(self) -> None:
        self.assertIn("imagen_original", DATOS_TRANSFERIBLES)
