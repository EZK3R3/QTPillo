"""Tests de los contratos Pydantic del dataset privado y del benchmark.

Cubren:
- Modelos: creación válida, campos extra rechazados, validadores (categoría,
  split, sha256, fecha/proposito saneados).
- Errores: jerarquía correcta (DatasetError → ErrorContractual).
- `sanear_reporte_benchmark`: redacta PII/rutas/secretos y elimina claves
  prohibidas.
"""

from __future__ import annotations

import unittest

from pydantic import ValidationError as PydanticValidationError

from qtpillo_pixelguard.contratos import ErrorContractual
from qtpillo_pixelguard.dataset import (
    AutorizacionProveedor,
    CATEGORIAS_MUESTRA,
    CorpusNoAccesible,
    DatasetError,
    DeclaracionMuestra,
    EstadoCorpus,
    MuestraInvalida,
    PARTICIONES_VALIDAS,
    ReporteBenchmark,
    RetiroIncompleto,
    RetiroRecord,
    ResultadoBenchmark,
    TransferenciaNoAutorizada,
    VersionIncompleta,
    sanear_reporte_benchmark,
)


SHA_VALIDO = "a" * 64
DECLARACION_BASE: dict = {
    "nombre_archivo": "EJ-001.jpg",
    "categoria": "autentica",
    "etiqueta_fraude": False,
    "etiqueta_plagio": False,
    "generador": None,
    "codigo_esperado": None,
    "literal_esperado": None,
    "placa_esperada": None,
    "licencia": "CC-BY-4.0",
    "fuente": "pilotointerno",
    "origen_captura": "live",
    "dataset_version": "ds-2026-09-v1",
    "split": "test",
    "sha256": SHA_VALIDO,
    "notas": "muestra de ejemplo sin abandonar la frontera del contrato",
}


class TestErroresJerarquia(unittest.TestCase):
    """Toda excepción del dataset debe estar bajo `ErrorContractual`."""

    def test_datasets_hijos_de_error_contractual(self) -> None:
        for cls in (DatasetError, VersionIncompleta, MuestraInvalida,
                    TransferenciaNoAutorizada, RetiroIncompleto, CorpusNoAccesible):
            self.assertTrue(issubclass(cls, ErrorContractual),
                            f"{cls.__name__} debe heredar de ErrorContractual")

    def test_datasets_no_heredan_de_value_error(self) -> None:
        # Importante: NO son ValueError para que el motor no las confunda con
        # errores estructurales. ErrorContractual es la raíz.
        for cls in (VersionIncompleta, MuestraInvalida,
                    TransferenciaNoAutorizada, RetiroIncompleto, CorpusNoAccesible):
            self.assertFalse(issubclass(cls, ValueError),
                             f"{cls.__name__} no debe heredar de ValueError")


class TestDeclaracionMuestra(unittest.TestCase):
    """`DeclaracionMuestra`: la línea del manifiesto, sin bytes ni rutas."""

    def test_creacion_valida(self) -> None:
        d = DeclaracionMuestra(**DECLARACION_BASE)
        self.assertEqual(d.categoria, "autentica")
        self.assertEqual(d.split, "test")
        self.assertEqual(d.sha256, SHA_VALIDO)
        self.assertTrue(d.etiqueta_fraude is False)

    def test_extra_forbid_rechaza_campos_extra(self) -> None:
        payload = dict(DECLARACION_BASE, evidencia_id="u-uuid-extra")
        with self.assertRaises(PydanticValidationError):
            DeclaracionMuestra(**payload)

    def test_categoria_invalida_rechazada(self) -> None:
        payload = dict(DECLARACION_BASE, categoria="inventada")
        with self.assertRaises(PydanticValidationError):
            DeclaracionMuestra(**payload)

    def test_split_invalido_rechazado(self) -> None:
        payload = dict(DECLARACION_BASE, split="produccion")
        with self.assertRaises(PydanticValidationError):
            DeclaracionMuestra(**payload)

    def test_sha256_invalido_rechazado(self) -> None:
        payload = dict(DECLARACION_BASE, sha256="corto")
        with self.assertRaises(PydanticValidationError):
            DeclaracionMuestra(**payload)

    def test_dataset_version_formato_invalido_rechazado(self) -> None:
        payload = dict(DECLARACION_BASE, dataset_version="ds_v1")
        with self.assertRaises(PydanticValidationError):
            DeclaracionMuestra(**payload)

    def test_notas_con_pii(self) -> None:
        # El contrato es un modelo pydantic; las notas NO pueden contener un
        # patrón sk-... o una ruta tipo /home/user/. Eso lo aplica sanear_texto.
        payload = dict(DECLARACION_BASE,
                       notas="sk-abc123 /home/user/secret.jpg")
        d = DeclaracionMuestra(**payload)
        self.assertNotIn("sk-abc123", d.notas or "")
        self.assertNotIn("/home/", d.notas or "")

    def test_categorias_y_particiones_cubren_las_6(self) -> None:
        self.assertEqual(len(CATEGORIAS_MUESTRA), 6)
        self.assertEqual(PARTICIONES_VALIDAS, ("train", "valid", "test"))


class TestEstadoCorpus(unittest.TestCase):
    """`EstadoCorpus`: el estado observable, alineado al SQL."""

    def test_esperando_corpus_tiene_las_6_categorias_incompletas(self) -> None:
        e = EstadoCorpus.esperando(45)
        self.assertEqual(e.estado, "esperando_corpus")
        self.assertEqual(e.cantidad_esperada, 45)
        self.assertEqual(e.cantidad_encontrada, 0)
        self.assertEqual(len(e.categorias_incompletas), 6)
        for cat in CATEGORIAS_MUESTRA:
            self.assertIn(cat, e.categorias_incompletas)

    def test_estado_invalido_rechazado(self) -> None:
        with self.assertRaises(PydanticValidationError):
            EstadoCorpus(estado="fantasma", cantidad_esperada=0,
                         cantidad_encontrada=0, cantidad_valida=0,
                         cantidad_excluida=0)


class TestReporteBenchmark(unittest.TestCase):
    """`ReporteBenchmark` y `ResultadoBenchmark` (alias)."""

    def _payload(self, **overrides: object) -> dict:
        base = {
            "version": 1,
            "dataset_version": "ds-2026-09-v1",
            "dataset_hash": SHA_VALIDO,
            "particion": "test",
            "semilla": 42,
            "fecha": "2026-09-14T00:00:00Z",
            "estado": "completo",
            "mvp": True,
            "candidatos": [
                {
                    "nombre": "claude-haiku-4-5",
                    "tipo": "local",
                    "por_categoria": [],
                    "muestras_procesadas": 45,
                    "muestras_excluidas": 0,
                    "muestras_sin_resultado": 0,
                    "aciertos": 30,
                    "falsos_positivos": 5,
                    "falsos_negativos": 10,
                    "precision": 0.86,
                    "recall": 0.75,
                    "f1": 0.80,
                    "fp_autenticas": 2,
                    "abstenciones": 0,
                    "errores": 0,
                    "cobertura_efectiva": 1.0,
                    "tiempos_p50_ms": 120.0,
                    "tiempos_p95_ms": 480.0,
                    "costo_usd": 0.0,
                }
            ],
        }
        base.update(overrides)
        return base

    def test_reporte_valido(self) -> None:
        r = ReporteBenchmark(**self._payload())
        self.assertEqual(r.estado, "completo")
        self.assertTrue(r.mvp)
        self.assertEqual(r.candidatos[0].nombre, "claude-haiku-4-5")

    def test_alias_resultado_benchmark_es_el_mismo_modelo(self) -> None:
        self.assertIs(ResultadoBenchmark, ReporteBenchmark)

    def test_dataset_hash_invalido_rechazado(self) -> None:
        with self.assertRaises(PydanticValidationError):
            ReporteBenchmark(**self._payload(dataset_hash="corto"))

    def test_metricas_fuera_de_rango_rechazadas(self) -> None:
        payload = self._payload()
        payload["candidatos"][0]["precision"] = 1.5  # > 1
        with self.assertRaises(PydanticValidationError):
            ReporteBenchmark(**payload)


class TestAutorizacionProveedor(unittest.TestCase):
    """`AutorizacionProveedor`: autorización de proveedor remoto."""

    def test_autorizacion_valida(self) -> None:
        a = AutorizacionProveedor(
            version=1,
            nombre="claude-remote-prod",
            autorizado=True,
            proposito="Scoring remoto con un segundo modelo",
            datos_transferidos=["imagen_original"],
            condiciones_retencion="Borra la copia en menos de 60s",
            limite_costo_usd=10.0,
            limite_segundos=300,
            destino_base_url="https://api.proveedor.test",
            retencion_modo="api",
            retencion_dias=1,
            retencion_vigencia="2026-12-31",
        )
        self.assertTrue(a.autorizado)
        self.assertEqual(a.limite_segundos, 300)

    def test_imagen_original_sin_gobierno_rechazada(self) -> None:
        with self.assertRaises(PydanticValidationError):
            AutorizacionProveedor(
                version=1,
                nombre="claude-remote-prod",
                autorizado=True,
                proposito="Scoring remoto",
                datos_transferidos=["imagen_original"],
                limite_costo_usd=10.0,
                limite_segundos=300,
            )

    def test_autorizado_false_no_transfiere(self) -> None:
        a = AutorizacionProveedor(
            version=1,
            nombre="x",
            autorizado=False,
            proposito="Scoring",
            limite_costo_usd=10.0,
            limite_segundos=300,
        )
        self.assertFalse(a.autorizado)

    def test_limite_costo_negativo_rechazado(self) -> None:
        with self.assertRaises(PydanticValidationError):
            AutorizacionProveedor(
                version=1,
                nombre="bad",
                autorizado=True,
                proposito="p",
                limite_costo_usd=-1.0,
                limite_segundos=300,
            )

    def test_limite_segundos_cero_rechazado(self) -> None:
        with self.assertRaises(PydanticValidationError):
            AutorizacionProveedor(
                version=1,
                nombre="bad",
                autorizado=True,
                proposito="p",
                limite_costo_usd=10.0,
                limite_segundos=0,
            )

    def test_proposito_con_pii_redactado(self) -> None:
        a = AutorizacionProveedor(
            version=1,
            nombre="x",
            autorizado=True,
            proposito="scoring con sk-abc123 /home/u/file.bin",
            limite_costo_usd=10.0,
            limite_segundos=300,
        )
        self.assertNotIn("sk-abc123", a.proposito)
        self.assertNotIn("/home/", a.proposito)


class TestRetiroRecord(unittest.TestCase):
    """`RetiroRecord`: registro no reversible."""

    def test_retiro_completo(self) -> None:
        r = RetiroRecord(
            version_id="0" * 32 + "1111",
            muestra_id="0" * 32 + "2222",
            retirado_por="0" * 32 + "3333",
            retirado_en="2026-09-14T00:00:00Z",
            plazo_productivo_dias=0,
            derivados_eliminados=["original", "mapa_forense", "embedding"],
            eliminacion_verificada=True,
            constancia={"sha256": SHA_VALIDO, "fecha": "2026-09-14"},
        )
        self.assertTrue(r.eliminacion_verificada)
        self.assertIn("original", r.derivados_eliminados)

    def test_extra_forbid(self) -> None:
        with self.assertRaises(PydanticValidationError):
            RetiroRecord(
                version_id="0" * 32 + "1111",
                muestra_id="0" * 32 + "2222",
                retirado_por="0" * 32 + "3333",
                retirado_en="2026-09-14T00:00:00Z",
                plazo_productivo_dias=0,
                derivados_eliminados=[],
                eliminacion_verificada=False,
                constancia={},
                binario="ignorable",  # type: ignore[call-arg]
            )


class TestSanearReporte(unittest.TestCase):
    """`sanear_reporte_benchmark`: cierra la puerta a PII/rutas/binary."""

    def test_redacta_pii_en_notas(self) -> None:
        reporte = {"notas": "sk-abc123 /home/u/secret.jpg",
                   "categoria": "autentica"}
        out = sanear_reporte_benchmark(reporte)
        self.assertNotIn("sk-abc123", out["notas"])
        self.assertNotIn("/home/", out["notas"])

    def test_elimina_claves_prohibidas(self) -> None:
        reporte = {
            "version": 1,
            "dataset_version": "ds-2026-09-v1",
            "dataset_hash": SHA_VALIDO,
            "imagen_bytes": "b'\\xff\\xd8'",  # NO debe sobrevivir
            "ruta_storage": "u/ruta/privada.jpg",  # NO debe sobrevivir
            "placa": "ABC123",                      # NO debe sobrevivir
            "coordenadas": [4.5, -74.1],            # NO debe sobrevivir
            "metricas": {"fp_autenticas": 0, "evidencia_id": "no-debe-sobrevivir"},
        }
        out = sanear_reporte_benchmark(reporte)
        for clave in ("imagen_bytes", "ruta_storage", "placa", "coordenadas"):
            self.assertNotIn(clave, out)
        # Las claves dentro de dicts anidados también se eliminan.
        self.assertNotIn("evidencia_id", out["metricas"])

    def test_acepta_lista_no_dict(self) -> None:
        with self.assertRaises(DatasetError):
            sanear_reporte_benchmark([1, 2, 3])  # type: ignore[arg-type]

    def test_conserva_metricas_y_campos_agregados(self) -> None:
        reporte = {
            "version": 1,
            "dataset_version": "ds-2026-09-v1",
            "dataset_hash": SHA_VALIDO,
            "precision_global": 0.91,
            "recall_global": 0.84,
        }
        out = sanear_reporte_benchmark(reporte)
        self.assertEqual(out["version"], 1)
        self.assertEqual(out["precision_global"], 0.91)
        self.assertEqual(out["recall_global"], 0.84)


if __name__ == "__main__":
    unittest.main()


class TestContratosIAGenerada(unittest.TestCase):
    """DTOs del productor remoto de IA generada en shadow (CA8)."""

    def test_declaracion_admite_variantes_cerradas(self) -> None:
        from qtpillo_pixelguard.dataset import VARIANTES_IA

        declaracion = DeclaracionMuestra(
            **{**DECLARACION_BASE, "categoria": "ia_generada",
               "variantes": ["recompresion", "recaptura"]}
        )
        self.assertEqual(declaracion.variantes, ["recompresion", "recaptura"])
        self.assertEqual(VARIANTES_IA[0], "recompresion")

    def test_declaracion_rechaza_variante_desconocida(self) -> None:
        with self.assertRaises(PydanticValidationError):
            DeclaracionMuestra(
                **{**DECLARACION_BASE, "variantes": ["inventada"]}
            )

    def test_reporte_ia_shadow_valido(self) -> None:
        from qtpillo_pixelguard.dataset import (
            CategoriaIAGenerada,
            ReporteIAGeneradaShadow,
            ResultadoCandidatoIAGenerada,
        )

        candidato = ResultadoCandidatoIAGenerada(
            candidato="innti-dev", tipo="remoto", tp=1, tn=1, fp=0, fn=0,
            abstenciones=0, no_evaluables=0, fallos=0, cobertura=1.0,
            latencias_ms={"p50": 10.0, "p95": 20.0}, costo_usd=0.0,
            volumen_bytes=10,
            por_categoria=[CategoriaIAGenerada(
                categoria="ia_generada", muestras=2, evaluadas=2, tp=1, tn=1,
                fp=0, fn=0, abstenciones=0, no_evaluables=0, fallos=0,
            )],
        )
        bloque = ReporteIAGeneradaShadow(
            servicio="innti-dev", revision="innti-dev+prompt:ia-generada.v1",
            origen_dato="real", resultados=[candidato], variantes=[],
            oficialidad="no_oficial", causas_no_oficialidad=["smoke_ausente"],
        )
        self.assertEqual(bloque.modo, "shadow")

    def test_reporte_ia_shadow_rechaza_extra(self) -> None:
        from qtpillo_pixelguard.dataset import ReporteIAGeneradaShadow

        with self.assertRaises(PydanticValidationError):
            ReporteIAGeneradaShadow(
                servicio="innti-dev", revision="innti-dev+prompt:ia-generada.v1",
                origen_dato="real", resultados=[], variantes=[],
                oficialidad="no_oficial", causas_no_oficialidad=[],
                ganador="innti-dev",
            )

    def test_reporte_benchmark_admite_bloque_ia(self) -> None:
        from qtpillo_pixelguard.dataset import ReporteIAGeneradaShadow

        reporte = ReporteBenchmark(
            dataset_version="ds-2026-09-v1", dataset_hash=SHA_VALIDO,
            particion="test", semilla=None, fecha="2026-09-19T00:00:00Z",
            estado="incompleto", mvp=False, candidatos=[],
            ia_generada_shadow=ReporteIAGeneradaShadow(
                servicio="innti-dev", revision="innti-dev+prompt:ia-generada.v1",
                origen_dato="simulado",
                resultados=[{
                    "candidato": "innti-dev", "tipo": "remoto", "tp": 0, "tn": 1,
                    "fp": 0, "fn": 0, "abstenciones": 0, "no_evaluables": 0,
                    "fallos": 0, "cobertura": 1.0, "latencias_ms": {"p50": 1.0, "p95": 1.0},
                    "costo_usd": 0.0, "volumen_bytes": 0, "por_categoria": [],
                }],
                variantes=[], oficialidad="no_oficial",
                causas_no_oficialidad=["origen_no_real"],
            ),
        )
        self.assertIsNotNone(reporte.ia_generada_shadow)
