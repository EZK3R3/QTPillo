"""Tests del productor CAT-Net (CA9, Task 3): frontera y productor shadow.

Sin torch, sin pesos reales y sin red: el runner del child, el reloj, Storage y
el registro se inyectan. Solo se valida el contrato cerrado y la neutralidad.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import stat
from pathlib import Path

import pytest

from qtpillo_pixelguard.contratos import ESTADOS_SENAL, MOTIVOS_OMISION
from qtpillo_pixelguard.score import calcular_evidencia

from qtpillo_worker.adaptadores.inferencia.catnet import (
    CAMPOS_EXITO,
    CATNetError,
    CATNetProductor,
    ConfiguracionCATNet,
    FronteraCATNet,
    REVISION_CODIGO,
    productor_catnet_desactivado,
)

EV1 = "22222222-2222-4222-8222-222222222222"
EV2 = "33333333-3333-4333-8333-333333333333"
EV3 = "44444444-4444-4444-8444-444444444444"
MODELO = "11111111-1111-4111-8111-111111111111"

PNG = b"\x89PNG\r\n\x1a\n" + b"payload"
JPEG = b"\xff\xd8\xff\xe0" + b"jpeg-bytes"


def _config(tmp_path: Path) -> ConfiguracionCATNet:
    runtime = tmp_path / "runtime"
    runtime.mkdir()
    (runtime / "infer.py").write_text("# child\n", encoding="utf-8")
    shim = runtime / "catnet_shim.py"
    shim.write_text('CONTRATO = "catnet_shim.v1"\n', encoding="utf-8")
    python_bin = runtime / "python"
    python_bin.write_text("#!/bin/sh\n", encoding="utf-8")
    python_bin.chmod(python_bin.stat().st_mode | stat.S_IEXEC)
    pesos = tmp_path / "CAT_full_v2.pth.tar"
    pesos.write_bytes(b"pesos")
    sha = hashlib.sha256(b"pesos").hexdigest()
    shim_sha = hashlib.sha256(shim.read_bytes()).hexdigest()
    manifiesto = tmp_path / "CATNET_MANIFIESTO.local.json"
    manifiesto.write_text(json.dumps({
        "revision_codigo": REVISION_CODIGO,
        "pesos_sha256": sha,
        "pesos_tamano_bytes": len(b"pesos"),
        "shim_sha256": shim_sha,
        "licencia_codigo": "Apache-2.0",
        "licencia_pesos": "CC-BY-4.0",
        "evidencia_licencia": "https://example.invalid/licencia",
        "aprobador": "responsable",
        "aprobado_en": "2026-09-19",
        "runtime_freeze": {
            "python": "3.6.15", "torch": "1.1.0",
            "torchvision": "0.3.0", "cuda": False,
        },
    }), encoding="utf-8")
    return ConfiguracionCATNet(
        runtime_dir=str(runtime), runtime_python=str(python_bin),
        source_dir=str(tmp_path / "source"), pesos=str(pesos),
        manifiesto=str(manifiesto),
    )


def _respuesta(**overrides):
    base = {
        "ok": True,
        "revision_codigo": REVISION_CODIGO,
        "revision_pesos_sha256": hashlib.sha256(b"pesos").hexdigest(),
        "indicador": 0.77,
        "area_sospechosa_pct": 12.5,
        "mapa_png_b64": base64.b64encode(PNG).decode("ascii"),
        "ancho_px": 512,
        "alto_px": 512,
        "duracion_ms": 1.0,
    }
    base.update(overrides)
    return base


class TestFrontera:
    def test_salida_valida_cierra_contrato(self, tmp_path):
        frontera = FronteraCATNet(
            configuracion=_config(tmp_path),
            runner=lambda _pedido, _timeout: _respuesta(),
        )
        salida = frontera.inferir(JPEG, mime="image/jpeg")
        assert salida["indicador"] == 0.77
        assert salida["mapa_png"] == PNG
        assert salida["revision_pesos_sha256"] == hashlib.sha256(b"pesos").hexdigest()

    def test_mime_no_jpeg_es_no_evaluable(self, tmp_path):
        frontera = FronteraCATNet(configuracion=_config(tmp_path), runner=lambda *_: _respuesta())
        with pytest.raises(CATNetError) as exc:
            frontera.inferir(b"png", mime="image/png")
        assert exc.value.codigo == "formato_no_soportado_catnet"
        assert exc.value.estado == "no_evaluable"

    def test_campo_extra_es_salida_invalida(self, tmp_path):
        frontera = FronteraCATNet(
            configuracion=_config(tmp_path),
            runner=lambda *_: {**_respuesta(), "extra": 1},
        )
        with pytest.raises(CATNetError) as exc:
            frontera.inferir(JPEG, mime="image/jpeg")
        assert exc.value.codigo == "salida_invalida"

    def test_nan_es_salida_invalida(self, tmp_path):
        frontera = FronteraCATNet(
            configuracion=_config(tmp_path),
            runner=lambda *_: _respuesta(indicador=float("nan")),
        )
        with pytest.raises(CATNetError):
            frontera.inferir(JPEG, mime="image/jpeg")

    def test_manifiesto_no_apto_desactiva(self, tmp_path):
        cfg = _config(tmp_path)
        Path(cfg.manifiesto).write_text(json.dumps({
            "estado": "NO_APTO",
            "revision_codigo": "NO_APTO",
            "pesos_sha256": "NO_APTO",
            "pesos_tamano_bytes": 0,
        }), encoding="utf-8")
        frontera = FronteraCATNet(configuracion=cfg, runner=lambda *_: _respuesta())
        with pytest.raises(CATNetError) as exc:
            frontera.inferir(JPEG, mime="image/jpeg")
        assert exc.value.codigo == "revision_no_autorizada"

    def test_shim_alterado_o_ausente_desactiva(self, tmp_path):
        cfg = _config(tmp_path)
        shim = Path(cfg.runtime_dir) / "catnet_shim.py"
        shim.write_text("CONTRATO = 'catnet_shim.v0'\n", encoding="utf-8")
        frontera = FronteraCATNet(configuracion=cfg, runner=lambda *_: _respuesta())
        with pytest.raises(CATNetError) as exc:
            frontera.inferir(JPEG, mime="image/jpeg")
        assert exc.value.codigo == "revision_no_autorizada"
        shim.unlink()
        with pytest.raises(CATNetError) as exc:
            frontera.inferir(JPEG, mime="image/jpeg")
        assert exc.value.codigo == "revision_no_autorizada"

    def _sin_runtime_freeze(self, tmp_path):
        cfg = _config(tmp_path)
        datos = json.loads(Path(cfg.manifiesto).read_text(encoding="utf-8"))
        datos.pop("runtime_freeze", None)
        Path(cfg.manifiesto).write_text(json.dumps(datos), encoding="utf-8")
        return cfg

    def test_runtime_freeze_ausente_desactiva(self, tmp_path):
        frontera = FronteraCATNet(
            configuracion=self._sin_runtime_freeze(tmp_path),
            runner=lambda *_: _respuesta(),
        )
        with pytest.raises(CATNetError) as exc:
            frontera.inferir(JPEG, mime="image/jpeg")
        assert exc.value.codigo == "runtime_no_verificado"
        assert exc.value.estado == "desactivada"

    def test_runtime_freeze_discordante_desactiva(self, tmp_path):
        cfg = _config(tmp_path)
        datos = json.loads(Path(cfg.manifiesto).read_text(encoding="utf-8"))
        datos["runtime_freeze"] = {
            "python": "3.11.9", "torch": "2.8.0",
            "torchvision": "0.23.0", "cuda": False,
        }
        Path(cfg.manifiesto).write_text(json.dumps(datos), encoding="utf-8")
        frontera = FronteraCATNet(configuracion=cfg, runner=lambda *_: _respuesta())
        with pytest.raises(CATNetError) as exc:
            frontera.inferir(JPEG, mime="image/jpeg")
        assert exc.value.codigo == "dependencia_incompatible"

    def test_presupuesto_incompatible_desactiva_ruta_productiva(self, tmp_path):
        """La construcción productiva (no el helper) desactiva CAT fail-closed."""
        from qtpillo_worker.adaptadores.inferencia.catnet import configuracion_validada

        cfg = _config(tmp_path)
        llamado = {"n": 0}

        def runner(_pedido, _timeout):
            llamado["n"] += 1
            return _respuesta()

        # WORKER_MAX_RUN_SECONDS=30 deja 30000 - 90000 < 1000 ms: incompatible.
        validada = configuracion_validada(
            runtime_dir=cfg.runtime_dir, runtime_python=cfg.runtime_python,
            source_dir=cfg.source_dir, pesos=cfg.pesos, manifiesto=cfg.manifiesto,
            timeout_ms=cfg.timeout_ms, num_threads=cfg.num_threads,
            max_run_seconds=30,
        )
        assert validada.activa is False
        assert validada.motivo_presupuesto == "presupuesto_incompatible"
        frontera = FronteraCATNet(configuracion=validada, runner=runner)
        with pytest.raises(CATNetError) as exc:
            frontera.inferir(JPEG, mime="image/jpeg")
        assert exc.value.codigo == "presupuesto_incompatible"
        assert exc.value.estado == "desactivada"
        assert llamado["n"] == 0


class _StorageFake:
    def __init__(self, fallar_registro=False):
        self.subidos: dict[str, bytes] = {}
        self.borrados: list[str] = []
        self.fallar_registro = fallar_registro

    def escribir(self, evidencia_id, tipo, contenido, *, ancho_px, alto_px,
                 modelo_id, mime, sufijo):
        ruta = f"{evidencia_id}/{evidencia_id}/{evidencia_id}_{tipo}.{sufijo}"
        self.subidos[ruta] = contenido
        return {
            "evidencia_id": evidencia_id, "tipo": tipo, "ruta_storage": ruta,
            "sha256": hashlib.sha256(contenido).hexdigest(), "mime": mime,
            "tamano_bytes": len(contenido), "ancho_px": ancho_px,
            "alto_px": alto_px, "modelo_id": modelo_id, "regiones_redactadas": None,
        }

    def confirmar(self, artefacto):
        if self.fallar_registro:
            raise RuntimeError("registro fallido")
        return {**artefacto, "id": f"aaaaaaaa-aaaa-4aaa-8aaa-{artefacto['evidencia_id'][-12:]}"}

    def borrar(self, ruta):
        self.borrados.append(ruta)


def _productor(tmp_path, storage, respuestas, consultar_mapa=None):
    respuestas = list(respuestas)

    def runner(_pedido, _timeout):
        return respuestas.pop(0)

    frontera = FronteraCATNet(configuracion=_config(tmp_path), runner=runner)
    return CATNetProductor(
        frontera=frontera, modelo_id=MODELO,
        escribir_derivada=storage.escribir,
        confirmar_registro=storage.confirmar,
        borrar_derivada=storage.borrar,
        consultar_mapa=consultar_mapa,
    )


def _ctx(mime="image/jpeg"):
    return {"original": JPEG, "metadatos": {"mime": mime}, "origen_dato": "real"}


class TestProductor:
    def test_tres_jpeg_mapas_confirmados(self, tmp_path):
        storage = _StorageFake()
        productor = _productor(tmp_path, storage, [_respuesta() for _ in range(3)])
        salida = productor({EV1: _ctx(), EV2: _ctx(), EV3: _ctx()})
        assert len(salida["artefactos"]) == 3
        ids = set()
        for eid in (EV1, EV2, EV3):
            medicion = salida["mediciones_por_evidencia"][eid][0]
            assert medicion["estado"] == "shadow"
            assert medicion["valor"] is not None
            assert medicion["detalle"]["mapa_evidencia_id"]
            assert medicion["evidencia_salida_id"]
            ids.add(medicion["detalle"]["mapa_evidencia_id"])
        assert len(ids) == 3

    def test_fallo_registro_compensa_y_falla(self, tmp_path):
        storage = _StorageFake(fallar_registro=True)
        productor = _productor(tmp_path, storage, [_respuesta()])
        salida = productor({EV1: _ctx()})
        medicion = salida["mediciones_por_evidencia"][EV1][0]
        assert medicion["estado"] == "fallida"
        assert medicion["valor"] is None
        assert storage.borrados, "debe compensar el objeto subido"

    def test_no_jpeg_no_invoca_child(self, tmp_path):
        llamado = {"n": 0}

        def runner(_pedido, _timeout):
            llamado["n"] += 1
            return _respuesta()

        frontera = FronteraCATNet(configuracion=_config(tmp_path), runner=runner)
        productor = CATNetProductor(frontera=frontera, modelo_id=MODELO)
        png = {"original": PNG, "origen_dato": "real"}
        salida = productor({EV1: png})
        medicion = salida["mediciones_por_evidencia"][EV1][0]
        assert medicion["estado"] == "omitida"
        assert medicion["motivo_omision"] == "dato_ausente"
        assert medicion["detalle"]["estado_detector"] == "no_evaluable"
        assert medicion["detalle"]["causa"] == "formato_no_soportado_catnet"
        assert llamado["n"] == 0

    def test_jpeg_por_magic_bytes_sin_metadatos(self, tmp_path):
        # El perfil solo autoriza el insumo `original`: sin `metadatos.mime` un JPEG
        # real se reconoce por sus magic bytes y CAT-Net lo mide.
        storage = _StorageFake()
        productor = _productor(tmp_path, storage, [_respuesta()])
        salida = productor({EV1: {"original": JPEG, "origen_dato": "real"}})
        assert salida["mediciones_por_evidencia"][EV1][0]["estado"] == "shadow"

    def test_mime_declarado_no_decide_el_formato(self, tmp_path):
        storage = _StorageFake()
        productor = _productor(tmp_path, storage, [_respuesta()])
        salida = productor({EV1: _ctx(mime="image/png")})
        assert salida["mediciones_por_evidencia"][EV1][0]["estado"] == "shadow"

    def test_reintento_reutiliza_el_mapa_registrado(self, tmp_path):
        # Un intento anterior ya subió y registró el mapa de esta evidencia con este
        # modelo; la inferencia repetida produce los mismos bytes: se enlaza el mismo
        # mapa sin volver a subirlo ni registrarlo.
        storage = _StorageFake()
        existente = {"id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                     "sha256": hashlib.sha256(PNG).hexdigest()}
        consultas = []
        productor = _productor(
            tmp_path, storage, [_respuesta()],
            consultar_mapa=lambda ev, modelo: consultas.append((ev, modelo)) or existente,
        )
        salida = productor({EV1: _ctx()})
        medicion = salida["mediciones_por_evidencia"][EV1][0]
        assert medicion["estado"] == "shadow"
        assert medicion["valor"] == 0.77
        assert medicion["evidencia_salida_id"] == existente["id"]
        assert medicion["detalle"]["mapa_evidencia_id"] == existente["id"]
        assert storage.subidos == {}
        assert salida["artefactos"] == []
        assert consultas == [(EV1, MODELO)]

    def test_reintento_con_mapa_distinto_falla_cerrado(self, tmp_path):
        # Los bytes nuevos no son los registrados: no se sobrescribe el mapa que ya
        # referencia la cadena ni se enlaza uno que no corresponde a esta medición.
        storage = _StorageFake()
        existente = {"id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "sha256": "0" * 64}
        productor = _productor(tmp_path, storage, [_respuesta()],
                               consultar_mapa=lambda *_: existente)
        salida = productor({EV1: _ctx()})
        medicion = salida["mediciones_por_evidencia"][EV1][0]
        assert medicion["estado"] == "fallida"
        assert medicion["valor"] is None
        assert medicion["detalle"]["causa"] == "mapa_registrado_distinto"
        assert storage.subidos == {}
        assert salida["artefactos"] == []

    def test_sin_mapa_registrado_publica_uno_nuevo(self, tmp_path):
        storage = _StorageFake()
        productor = _productor(tmp_path, storage, [_respuesta()],
                               consultar_mapa=lambda *_: None)
        salida = productor({EV1: _ctx()})
        assert salida["mediciones_por_evidencia"][EV1][0]["estado"] == "shadow"
        assert len(storage.subidos) == 1
        assert len(salida["artefactos"]) == 1

    def test_consulta_del_mapa_fallida_falla_cerrado(self, tmp_path):
        storage = _StorageFake()

        def consultar(*_):
            raise RuntimeError("postgres no disponible")

        productor = _productor(tmp_path, storage, [_respuesta()], consultar_mapa=consultar)
        medicion = productor({EV1: _ctx()})["mediciones_por_evidencia"][EV1][0]
        assert medicion["estado"] == "fallida"
        assert medicion["detalle"]["causa"] == "fallo_productor"
        assert storage.subidos == {}

    def test_desactivado_nunca_fabrica_cero(self):
        salida = productor_catnet_desactivado({EV1: _ctx()})
        medicion = salida["mediciones_por_evidencia"][EV1][0]
        assert medicion["estado"] == "omitida"
        assert medicion["motivo_omision"] == "desactivada_por_configuracion"
        assert medicion["detalle"]["estado_detector"] == "desactivada"
        assert medicion["valor"] is None
        assert medicion["detalle"]["causa"] == "desactivada_por_configuracion"

    def test_contenedor_no_disponible_no_fabrica_valor(self, tmp_path):
        """Docker o imagen ausentes: causa estable y motivo recurso_no_accesible."""
        storage = _StorageFake()

        def runner(_pedido, _timeout):
            raise CATNetError("contenedor_no_disponible")

        frontera = FronteraCATNet(configuracion=_config(tmp_path), runner=runner)
        productor = CATNetProductor(
            frontera=frontera, modelo_id=MODELO,
            escribir_derivada=storage.escribir, confirmar_registro=storage.confirmar,
        )
        salida = productor({EV1: _ctx()})
        medicion = salida["mediciones_por_evidencia"][EV1][0]
        assert medicion["estado"] == "fallida"
        assert medicion["valor"] is None
        assert medicion["detalle"]["causa"] == "contenedor_no_disponible"
        assert medicion["motivo_omision"] == "recurso_no_accesible"
        assert salida["artefactos"] == []

    def test_timeout_reporta_causa_segura(self, tmp_path):
        storage = _StorageFake()

        def runner(_pedido, _timeout):
            raise CATNetError("timeout")

        frontera = FronteraCATNet(configuracion=_config(tmp_path), runner=runner)
        productor = CATNetProductor(
            frontera=frontera, modelo_id=MODELO,
            escribir_derivada=storage.escribir, confirmar_registro=storage.confirmar,
        )
        salida = productor({EV1: _ctx()})
        medicion = salida["mediciones_por_evidencia"][EV1][0]
        assert medicion["estado"] == "fallida"
        assert medicion["detalle"]["causa"] == "timeout"
        assert medicion["valor"] is None

    def test_presupuesto_de_corrida_agotado_marca_timeout(self, tmp_path):
        storage = _StorageFake()
        pasos = iter([0.0, 0.1, 0.1, 0.2, 500.0])
        frontera = FronteraCATNet(
            configuracion=_config(tmp_path), runner=lambda *_: _respuesta(),
            reloj=lambda: next(pasos),
        )
        productor = CATNetProductor(
            frontera=frontera, modelo_id=MODELO,
            escribir_derivada=storage.escribir, confirmar_registro=storage.confirmar,
        )
        salida = productor({EV1: _ctx(), EV2: _ctx()})
        assert salida["mediciones_por_evidencia"][EV1][0]["estado"] == "shadow"
        segunda = salida["mediciones_por_evidencia"][EV2][0]
        assert segunda["estado"] == "fallida"
        assert segunda["detalle"]["causa"] == "timeout"
        assert segunda["valor"] is None
        assert salida["metricas"]["fallidas"] == 1


class _PerfilContrato:
    """Perfil mínimo (duck-typed) para la costura con `calcular_evidencia`."""

    umbrales = {
        "exif_consistente": {
            "familia": "metadatos", "politica": "informativa",
            "normalizacion": "escalon",
            "params": {"p_verdadero": 100, "p_falso": 20, "p_nulo": 70},
            "umbral": None, "veto": None,
        },
        "splicing_prob": {
            "familia": "splicing", "politica": "degradante",
            "normalizacion": "rampa",
            "params": {"v_bueno": 0.0, "v_malo": 1.0},
            "umbral": 0.5, "veto": None,
        },
    }
    minimo_senales = 1
    familias_obligatorias = ("metadatos",)
    confianza_minima_veto = 0.80
    umbral_bajo = 40.0
    umbral_alto = 70.0

    def peso_nominal(self, clave: str, familia: str) -> float:
        return {"exif_consistente": 1.0, "splicing_prob": 0.5}[clave]


def _medicion_control() -> dict:
    """Señal evaluada que satisface el piso del perfil en la costura."""
    return {
        "clave": "exif_consistente", "familia": "metadatos",
        "estado": "evaluada", "valor": None, "valor_bool": True,
        "confianza": 0.9, "modelo_id": None, "explicacion": "exif",
        "detalle": {},
    }


class TestCosturaContrato:
    """Repro del fallo live: la medición fail-closed del productor cumple el
    contrato que `calcular_evidencia` valida (estado ∈ ESTADOS_SENAL y motivo ∈
    MOTIVOS_OMISION), sin `ResultadoInvalido`."""

    def test_no_evaluable_cumple_contrato_de_score(self, tmp_path):
        productor = CATNetProductor(
            frontera=FronteraCATNet(
                configuracion=_config(tmp_path), runner=lambda *_: _respuesta(),
            ),
            modelo_id=MODELO,
        )
        # Camino `no_evaluable` (formato no JPEG por magic bytes) y stub desactivado.
        no_evaluable = productor({EV1: {"original": PNG, "origen_dato": "real"}})
        no_evaluable = no_evaluable["mediciones_por_evidencia"][EV1][0]
        desactivada = productor_catnet_desactivado({EV1: _ctx()})
        desactivada = desactivada["mediciones_por_evidencia"][EV1][0]

        for med in (no_evaluable, desactivada):
            assert med["estado"] in ESTADOS_SENAL
            assert med["motivo_omision"] in MOTIVOS_OMISION

        resultado = calcular_evidencia(
            EV1, [_medicion_control(), no_evaluable], _PerfilContrato(),
        )
        splicing = next(
            s for s in resultado["senales"] if s["clave"] == "splicing_prob"
        )
        assert splicing["estado_evaluacion"] == "omitida"
        assert splicing["motivo_omision"] == "dato_ausente"
        assert splicing["contribucion"] == 0.0

    def test_fallida_conserva_estado_y_motivo(self, tmp_path):
        def runner(_pedido, _timeout):
            raise CATNetError("timeout")

        storage = _StorageFake()
        productor = CATNetProductor(
            frontera=FronteraCATNet(configuracion=_config(tmp_path), runner=runner),
            modelo_id=MODELO,
            escribir_derivada=storage.escribir, confirmar_registro=storage.confirmar,
        )
        medicion = productor({EV1: _ctx()})["mediciones_por_evidencia"][EV1][0]
        assert medicion["estado"] == "fallida"
        assert medicion["estado"] in ESTADOS_SENAL
        assert medicion["motivo_omision"] in MOTIVOS_OMISION
        assert medicion["detalle"]["estado_detector"] == "fallida"

        resultado = calcular_evidencia(
            EV1, [_medicion_control(), medicion], _PerfilContrato(),
        )
        splicing = next(
            s for s in resultado["senales"] if s["clave"] == "splicing_prob"
        )
        assert splicing["estado_evaluacion"] == "fallida"


class _PerfilFake:
    """Perfil mínimo con etapa splicing para la fábrica de productores."""

    def __init__(self, modelos, splicing=None):
        self.productores_por_etapa = modelos
        self.splicing = splicing or {"modo": "shadow"}
        self.recaptura = None
        self.ia_generada = None


class TestWiring:
    def test_sin_callbacks_catnet_queda_desactivado(self):
        from qtpillo_pixelguard.contratos import ProductorDeclaracion
        from qtpillo_worker.adaptadores.inferencia.productores import (
            construir_productores_por_etapa,
        )

        perfil = _PerfilFake({"splicing": [
            ProductorDeclaracion(
                productor_id="catnet_splicing_shadow", modelo_id=MODELO,
                modelo_clave="splicing-catnet", senales_esperadas=("splicing_prob",),
            ),
            ProductorDeclaracion(
                productor_id="splicing_trufor_shadow", modelo_id=MODELO,
                modelo_clave="splicing-trufor", senales_esperadas=("trufor_prob",),
            ),
        ]})
        fabricados = construir_productores_por_etapa(perfil, {})
        salida = fabricados["splicing"][0].callable({EV1: _ctx()})
        medicion = salida["mediciones_por_evidencia"][EV1][0]
        assert medicion["clave"] == "splicing_prob"
        assert medicion["estado"] == "omitida"
        assert medicion["detalle"]["estado_detector"] == "desactivada"
        # TruFor se mantiene visible pero inactivo por licencia.
        trufor = fabricados["splicing"][1].callable({EV1: _ctx()})
        assert trufor["mediciones_por_evidencia"][EV1][0]["clave"] == "trufor_prob"
        assert trufor["mediciones_por_evidencia"][EV1][0]["detalle"]["causa"] == "licencia_no_aprobada"

    def test_con_callbacks_se_construye_productor_catnet(self, tmp_path):
        from qtpillo_pixelguard.contratos import ProductorDeclaracion
        from qtpillo_worker.adaptadores.inferencia.productores import (
            construir_productores_por_etapa,
        )

        storage = _StorageFake()
        frontera = FronteraCATNet(
            configuracion=_config(tmp_path), runner=lambda *_: _respuesta()
        )
        perfil = _PerfilFake({"splicing": [
            ProductorDeclaracion(
                productor_id="catnet_splicing_shadow", modelo_id=MODELO,
                modelo_clave="splicing-catnet", senales_esperadas=("splicing_prob",),
            ),
        ]})
        fabricados = construir_productores_por_etapa(
            perfil, {}, catnet=frontera,
            catnet_callbacks={
                "escribir_derivada": storage.escribir,
                "confirmar_registro": storage.confirmar,
                "borrar_derivada": storage.borrar,
            },
        )
        salida = fabricados["splicing"][0].callable({EV1: _ctx()})
        assert salida["mediciones_por_evidencia"][EV1][0]["estado"] == "shadow"

    def test_el_wiring_entrega_la_consulta_del_mapa(self, tmp_path):
        from qtpillo_pixelguard.contratos import ProductorDeclaracion
        from qtpillo_worker.adaptadores.inferencia.productores import (
            construir_productores_por_etapa,
        )

        storage = _StorageFake()
        frontera = FronteraCATNet(
            configuracion=_config(tmp_path), runner=lambda *_: _respuesta()
        )
        perfil = _PerfilFake({"splicing": [
            ProductorDeclaracion(
                productor_id="catnet_splicing_shadow", modelo_id=MODELO,
                modelo_clave="splicing-catnet", senales_esperadas=("splicing_prob",),
            ),
        ]})
        existente = {"id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                     "sha256": hashlib.sha256(PNG).hexdigest()}
        fabricados = construir_productores_por_etapa(
            perfil, {}, catnet=frontera,
            catnet_callbacks={
                "escribir_derivada": storage.escribir,
                "confirmar_registro": storage.confirmar,
                "borrar_derivada": storage.borrar,
                "consultar_mapa": lambda *_: existente,
            },
        )
        salida = fabricados["splicing"][0].callable({EV1: _ctx()})
        assert salida["mediciones_por_evidencia"][EV1][0]["evidencia_salida_id"] == existente["id"]
        assert storage.subidos == {}
