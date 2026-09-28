"""Tests de la ejecución productiva y el CLI ``run`` del benchmark de splicing (CA9).

Sin red ni DB: la frontera CAT-Net, el repositorio y el cargador de binarios se
inyectan como dobles. El payload resultante se valida contra
``evaluacion_corrida.v1``.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import unittest
from pathlib import Path
from types import SimpleNamespace

from jsonschema import Draft202012Validator
from PIL import Image

from qtpillo_worker.adaptadores.inferencia.catnet import CATNetError, CODS
from qtpillo_worker.benchmark_splicing_cli import construir_parser, main
from qtpillo_worker.benchmark_splicing_ejecucion import (
    bbox_desde_mapa,
    construir_universo,
    dimensiones_de_binario,
    evaluar_universo,
    memoria_disponible_ejecutor,
    mime_de_binario,
    reporte_a_evaluacion_corrida,
)

ROOT = Path(__file__).resolve().parents[3]
SHA = "a" * 64
JPEG = b"\xff\xd8\xff\xe0" + b"fake-jpeg"
PNG = b"\x89PNG\r\n\x1a\n" + b"fake-png"


def _jpeg_real(ancho: int = 40, alto: int = 30) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (ancho, alto)).save(buffer, format="JPEG")
    return buffer.getvalue()


def _mapa_png(ancho: int = 10, alto: int = 10, caja=(2, 2, 6, 6)) -> bytes:
    imagen = Image.new("L", (ancho, alto), 0)
    for x in range(caja[0], caja[2]):
        for y in range(caja[1], caja[3]):
            imagen.putpixel((x, y), 255)
    buffer = io.BytesIO()
    imagen.save(buffer, format="PNG")
    return buffer.getvalue()


def _fila(categoria: str, *, etiquetas=None, ruta: str = "r/x", indice: int = 1):
    return {
        "dataset_version": "ds-2026-09-v1", "particion": "test",
        "muestra_id": f"00000000-0000-4000-8000-00000000000{indice}",
        "categoria": categoria, "sha256": f"{indice}" * 64, "ruta_storage": ruta,
        "etiquetas_splicing": etiquetas, "dataset_hash": SHA,
        "dataset_estado": "listo", "dataset_activo": True, "semilla": 0,
    }


def _etiqueta_splicing(*, tipo: str = "splicing", variante: str | None = None) -> dict:
    etiqueta = {
        "tipo": tipo, "metodo": "splicing-controlado.v1", "semilla": 0,
        "zona": {"x": 0.2, "y": 0.2, "ancho": 0.4, "alto": 0.4},
        "origen_dato": "real",
    }
    if variante is not None:
        etiqueta["variante"] = variante
    return etiqueta


def _etiqueta_edicion_sitio() -> dict:
    return {
        "tipo": "edicion_sitio", "metodo": "edicion-sitio-manual.v1", "semilla": 0,
        "zona": {"x": 0.2, "y": 0.2, "ancho": 0.4, "alto": 0.4},
        "variante": "sin_variante", "origen_dato": "real",
    }


def _json_de(salida: str) -> dict:
    """Última línea de stdout: el CLI imprime avisos humanos antes del JSON."""
    return json.loads(salida.strip().splitlines()[-1])


class _FronteraFalsa:
    def __init__(self, *, indicador: float = 0.9, mapa: bytes | None = None,
                 fallar_verificar: bool = False) -> None:
        self.indicador = indicador
        self.mapa = mapa if mapa is not None else _mapa_png()
        self.fallar_verificar = fallar_verificar

    def verificar(self):
        if self.fallar_verificar:
            raise CATNetError(CODS["desactivada"], estado="desactivada")
        return SimpleNamespace(pesos_sha256=SHA)

    def inferir(self, imagen_bytes, *, mime, timeout_ms=None):
        if mime != "image/jpeg":
            raise CATNetError(CODS["formato_no_soportado"], estado="no_evaluable")
        return {"indicador": self.indicador, "mapa_png": self.mapa, "duracion_ms": 12.0}


class _RepositorioFalso:
    def __init__(self, filas, *, abiertas: bool = False) -> None:
        self.filas = filas
        self.abiertas = abiertas
        self.payloads: list[dict] = []

    def preparar_benchmark_splicing(self, version, particion="test"):
        return self.filas

    def transferencias_splicing_abiertas(self, version):
        return self.abiertas

    def registrar_evaluacion_corrida(self, payload):
        self.payloads.append(payload)
        return "eval-1"


class TestMimeYUniverso(unittest.TestCase):
    def test_mime_por_firma(self):
        self.assertEqual(mime_de_binario(JPEG), "image/jpeg")
        self.assertEqual(mime_de_binario(PNG), "image/png")
        self.assertEqual(mime_de_binario(b"gif89a"), "")

    def test_universo_incluye_autentica_y_editada_anotada(self):
        filas = [
            _fila("autentica", indice=1),
            _fila("editada", etiquetas=_etiqueta_splicing(tipo="copy_move"), indice=2),
            _fila("editada", etiquetas=None, indice=3),
            _fila("ia_generada", indice=4),
        ]
        universo, pendientes = construir_universo(filas)
        self.assertEqual(pendientes, 1)
        self.assertEqual([m["categoria"] for m in universo], ["autentica", "copy_move"])
        self.assertEqual(universo[1]["variante"], "sin_variante")

    def test_universo_ignora_etiqueta_incompleta(self):
        filas = [_fila("editada", etiquetas={"tipo": "splicing"})]
        universo, pendientes = construir_universo(filas)
        self.assertEqual(universo, [])
        self.assertEqual(pendientes, 1)

    def test_universo_incluye_edicion_sitio(self):
        filas = [_fila("editada", etiquetas=_etiqueta_edicion_sitio(), indice=1)]
        universo, pendientes = construir_universo(filas)
        self.assertEqual(pendientes, 0)
        self.assertEqual([m["categoria"] for m in universo], ["edicion_sitio"])
        self.assertIsNotNone(universo[0]["zona"])

    def test_universo_edicion_sitio_sin_zona_pendiente(self):
        filas = [_fila("editada", etiquetas={
            "tipo": "edicion_sitio", "metodo": "edicion-sitio-manual.v1",
        })]
        universo, pendientes = construir_universo(filas)
        self.assertEqual(universo, [])
        self.assertEqual(pendientes, 1)


class TestBbox(unittest.TestCase):
    def test_bbox_normalizado(self):
        caja = bbox_desde_mapa(_mapa_png(10, 10, (2, 2, 6, 6)))
        self.assertEqual(caja, {"x": 0.2, "y": 0.2, "ancho": 0.4, "alto": 0.4})

    def test_mapa_sin_pixeles_devuelve_none(self):
        self.assertIsNone(bbox_desde_mapa(_mapa_png(10, 10, (0, 0, 0, 0))))

    def test_mapa_ilegible_devuelve_none(self):
        self.assertIsNone(bbox_desde_mapa(b"no-es-png"))


class TestEvaluarUniverso(unittest.TestCase):
    def _universo(self):
        return construir_universo([
            _fila("autentica", indice=1),
            _fila("editada", etiquetas=_etiqueta_splicing(), indice=2),
        ])[0]

    def test_happy_calcula_iou_y_causas(self):
        resultados, causas, revision, detalles = evaluar_universo(
            self._universo(), frontera=_FronteraFalsa(),
            cargador_binarios=lambda _m: JPEG,
        )
        self.assertEqual(revision, SHA)
        self.assertEqual(causas, {})
        self.assertEqual(detalles, [])
        self.assertEqual([r.estado for r in resultados], ["evaluada", "evaluada"])
        self.assertEqual(resultados[1].iou, 1.0)
        self.assertTrue(resultados[1].tiene_mapa)

    def test_png_no_medible_no_bloquea(self):
        resultados, causas, _, detalles = evaluar_universo(
            self._universo(), frontera=_FronteraFalsa(),
            cargador_binarios=lambda _m: PNG,
        )
        self.assertTrue(all(r.estado == "no_evaluable" for r in resultados))
        self.assertEqual(causas, {"formato_no_soportado_catnet": 2})
        self.assertEqual([d["causa"] for d in detalles], ["formato_no_soportado_catnet"] * 2)
        self.assertEqual([d["ancho_px"] for d in detalles], [None, None])

    def test_verificar_falla_no_infiere(self):
        resultados, causas, revision, detalles = evaluar_universo(
            self._universo(), frontera=_FronteraFalsa(fallar_verificar=True),
            cargador_binarios=lambda _m: JPEG,
        )
        self.assertEqual(revision, "0" * 64)
        self.assertTrue(all(r.estado == "no_evaluable" for r in resultados))
        self.assertEqual(causas, {"desactivada_por_configuracion": 2})
        self.assertEqual(len(detalles), 2)
        self.assertTrue(all(d["causa"] == "desactivada_por_configuracion" for d in detalles))
        self.assertTrue(all(d["ancho_px"] is None for d in detalles))

    def test_descarga_fallida_es_causa_estable(self):
        def cargador(_m):
            raise RuntimeError("sin objeto")

        resultados, causas, _, detalles = evaluar_universo(
            self._universo(), frontera=_FronteraFalsa(), cargador_binarios=cargador,
        )
        self.assertTrue(all(r.estado == "no_evaluable" for r in resultados))
        self.assertEqual(causas, {"original_ausente": 2})
        self.assertEqual([d["causa"] for d in detalles], ["original_ausente"] * 2)
        self.assertEqual([d["ancho_px"] for d in detalles], [None, None])

    def test_detalle_no_medible_por_timeout(self):
        universo = construir_universo([_fila("autentica", indice=1)])[0]

        class _FronteraTimeout(_FronteraFalsa):
            def inferir(self, imagen_bytes, *, mime, timeout_ms=None):
                raise CATNetError("timeout")

        resultados, causas, _, detalles = evaluar_universo(
            universo, frontera=_FronteraTimeout(),
            cargador_binarios=lambda _m: _jpeg_real(40, 30),
        )
        self.assertEqual(resultados[0].estado, "fallo")
        self.assertEqual(causas, {"timeout": 1})
        self.assertEqual(detalles, [{
            "causa": "timeout", "ancho_px": 40, "alto_px": 30,
            "memoria_disponible": "8g",
        }])

    def test_detalle_respeta_memoria_por_entorno(self):
        universo = construir_universo([_fila("autentica", indice=1)])[0]

        class _FronteraTimeout(_FronteraFalsa):
            def inferir(self, imagen_bytes, *, mime, timeout_ms=None):
                raise CATNetError("timeout")

        anterior = os.environ.get("CATNET_DOCKER_MEMORY")
        os.environ["CATNET_DOCKER_MEMORY"] = "4g"
        try:
            _, _, _, detalles = evaluar_universo(
                universo, frontera=_FronteraTimeout(),
                cargador_binarios=lambda _m: _jpeg_real(),
            )
        finally:
            if anterior is None:
                os.environ.pop("CATNET_DOCKER_MEMORY", None)
            else:
                os.environ["CATNET_DOCKER_MEMORY"] = anterior
        self.assertEqual(detalles[0]["memoria_disponible"], "4g")

    def test_dimensiones_de_binario_ilegible(self):
        self.assertEqual(dimensiones_de_binario(b"no-es-imagen"), (None, None))
        self.assertEqual(dimensiones_de_binario(_jpeg_real(40, 30)), (40, 30))

    def test_memoria_disponible_ejecutor_default(self):
        self.assertEqual(memoria_disponible_ejecutor({}), "8g")
        self.assertEqual(memoria_disponible_ejecutor({"CATNET_DOCKER_MEMORY": "  "}), "8g")
        self.assertEqual(memoria_disponible_ejecutor({"CATNET_DOCKER_MEMORY": "6g"}), "6g")


class TestPayloadContrato(unittest.TestCase):
    def test_payload_valida_contra_evaluacion_corrida_v1(self):
        reporte = {
            "servicio": "splicing-catnet",
            "revision": "331b8059c3f55efec1d9075de79dd153413f2061",
            "revision_pesos_sha256": SHA, "modo": "shadow", "origen_dato": "real",
            "corte_evaluacion": 0.5,
            "resultados": [{
                "candidato": "splicing-catnet", "tipo": "local", "corte_evaluacion": 0.5,
                "tp": 1, "tn": 1, "fp": 0, "fn": 0,
                "abstenciones": 0, "no_evaluables": 0, "fallos": 0,
                "cobertura": 1.0,
                "latencias_ms": {"p50": 1.0, "p95": 2.0, "max": 2.0},
                "costo_usd": 0.0, "volumen_bytes": 0,
                "por_categoria": [], "por_variante": [],
                "localizacion": {"muestras_con_mapa": 1, "muestras_con_zona": 1,
                                 "cobertura_mapa": 1.0, "iou_media": 1.0, "iou_p50": 1.0},
            }],
            "variantes": [], "localizacion": {"muestras_con_mapa": 1, "muestras_con_zona": 1,
                                              "cobertura_mapa": 1.0, "iou_media": 1.0, "iou_p50": 1.0},
            "oficialidad": "oficial", "causas_no_oficialidad": [],
            "candidatos_excluidos": [],
        }
        payload = reporte_a_evaluacion_corrida(
            reporte, version="ds-2026-09-v1", dataset_hash=SHA, particion="test",
            perfil_ejecucion_id="33333333-3333-4333-8333-333333333333",
        )
        esquema = json.loads(
            (ROOT / "packages/contracts/schemas/evaluacion_corrida.v1.json").read_text(
                encoding="utf-8"
            )
        )
        Draft202012Validator(esquema).validate(payload)
        self.assertEqual(payload["estado"], "completo")
        self.assertEqual(payload["herramienta"]["nombre"], "pixelguard-benchmark")


class TestCliRun(unittest.TestCase):
    def _correr(self, filas, *, abiertas=False, frontera=None, cargador=lambda _m: JPEG):
        repositorio = _RepositorioFalso(filas, abiertas=abiertas)
        salida = io.StringIO()
        with contextlib.redirect_stdout(salida):
            rc = main(
                ["run", "--version", "ds-2026-09-v1", "--particion", "test",
                 "--perfil-ejecucion-id", "33333333-3333-4333-8333-333333333333"],
                deps={
                    "repositorio": repositorio,
                    "frontera": frontera or _FronteraFalsa(),
                    "cargador_binarios": cargador,
                },
            )
        return rc, repositorio, salida.getvalue()

    def test_run_happy_oficial_persiste_una_vez(self):
        filas = [
            _fila("autentica", indice=1),
            _fila("editada", etiquetas=_etiqueta_splicing(), indice=2),
        ]
        rc, repositorio, salida = self._correr(filas)
        self.assertEqual(rc, 0)
        self.assertEqual(len(repositorio.payloads), 1)
        datos = _json_de(salida)
        self.assertEqual(datos["oficialidad"], "oficial")
        self.assertEqual(datos["anotacion_pendiente"], 0)
        self.assertEqual(datos["causas_por_muestra"], {})
        bloque = repositorio.payloads[0]["resultados"]["splicing_shadow"]
        self.assertEqual(bloque["oficialidad"], "oficial")
        self.assertEqual(repositorio.payloads[0]["estado"], "completo")

    def test_run_png_no_bloquea_la_oficialidad(self):
        filas = [
            _fila("autentica", indice=1),
            _fila("editada", etiquetas=_etiqueta_splicing(), indice=2),
        ]

        def cargador(muestra):
            # La auténtica es JPEG medible; la editada es PNG (CAT-Net es JPEG-only).
            return PNG if muestra["categoria"] in ("splicing", "copy_move") else JPEG

        rc, repositorio, salida = self._correr(filas, cargador=cargador)
        self.assertEqual(rc, 0)
        datos = _json_de(salida)
        self.assertEqual(datos["oficialidad"], "oficial")
        self.assertEqual(datos["no_evaluables"], 1)
        self.assertEqual(datos["causas_por_muestra"], {"formato_no_soportado_catnet": 1})

    def test_cli_run_timeout_no_bloquea_oficialidad_y_reporta_detalle(self):
        filas = [
            _fila("autentica", indice=1),
            _fila("editada", etiquetas=_etiqueta_splicing(), indice=2),
        ]

        class _FronteraMixta(_FronteraFalsa):
            def __init__(self):
                super().__init__()
                self.llamadas = 0

            def inferir(self, imagen_bytes, *, mime, timeout_ms=None):
                self.llamadas += 1
                if self.llamadas == 1:
                    return {"indicador": 0.9, "mapa_png": self.mapa, "duracion_ms": 12.0}
                raise CATNetError("timeout")

        rc, repositorio, salida = self._correr(
            filas, frontera=_FronteraMixta(), cargador=lambda _m: _jpeg_real(40, 30))
        self.assertEqual(rc, 0)
        datos = _json_de(salida)
        self.assertEqual(datos["oficialidad"], "oficial")
        self.assertEqual(datos["causas_por_muestra"], {"timeout": 1})
        self.assertEqual(datos["detalles_no_medibles"], [{
            "causa": "timeout", "ancho_px": 40, "alto_px": 30,
            "memoria_disponible": "8g",
        }])
        bloque = repositorio.payloads[0]["resultados"]["splicing_shadow"]
        self.assertEqual(bloque["oficialidad"], "oficial")
        self.assertEqual(repositorio.payloads[0]["estado"], "completo")

    def test_run_sin_muestras_autorizadas_exit_2(self):
        rc, repositorio, _ = self._correr([])
        self.assertEqual(rc, 2)
        self.assertEqual(repositorio.payloads, [])

    def test_run_edicion_sitio_medida_y_categorias_no_medidas(self):
        filas = [
            _fila("autentica", indice=1),
            _fila("editada", etiquetas=_etiqueta_edicion_sitio(), indice=2),
        ]
        rc, repositorio, salida = self._correr(
            filas, cargador=lambda _m: _jpeg_real(40, 30))
        self.assertEqual(rc, 0)
        datos = _json_de(salida)
        self.assertEqual(datos["oficialidad"], "oficial")
        self.assertEqual(datos["categorias_no_medidas"], ["splicing", "copy_move"])
        self.assertIn("caso no medido: copy_move (sin material autorizado)", salida)
        bloque = repositorio.payloads[0]["resultados"]["splicing_shadow"]
        por_categoria = {
            c["categoria"]: c for c in bloque["resultados"][0]["por_categoria"]
        }
        self.assertEqual(por_categoria["edicion_sitio"]["muestras"], 1)
        self.assertEqual(por_categoria["edicion_sitio"]["evaluadas"], 1)
        self.assertEqual(len(bloque["resultados"][0]["por_categoria"]), 4)

    def test_run_universo_vacio_exit_2_sin_persistir(self):
        rc, repositorio, _ = self._correr([_fila("editada", etiquetas=None)])
        self.assertEqual(rc, 2)
        self.assertEqual(repositorio.payloads, [])

    def test_run_sin_origen_ni_remoto_autorizado(self):
        parser = construir_parser()
        run = next(
            accion for accion in parser._actions
            if isinstance(accion, __import__("argparse")._SubParsersAction)
        ).choices["run"]
        opciones = {opcion for accion in run._actions for opcion in accion.option_strings}
        self.assertNotIn("--origen", opciones)
        self.assertNotIn("--remoto-autorizado", opciones)
        self.assertIn("--perfil-ejecucion-id", opciones)


if __name__ == "__main__":
    unittest.main()
