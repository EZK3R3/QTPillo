"""Tests de frontera/runtime aislado CAT-Net v2 (CA9, artefacto #12).

Cubren, sin torch 1.1, sin pesos reales y sin red:

- el contrato explícito del shim versionado ``catnet_shim.v1`` y su núcleo puro
  ``softmax(dim=0)[1]`` contra fixtures deterministas;
- el fail-closed del shim cuando falta upstream/pesos/source;
- los helpers puros del child ``infer.py`` (PNG lossless, límites, red);
- la resolución de configuración y la desactivación de la frontera sin runtime;
- el provisionador ``provisionar_catnet.py``: ``--check-only``, atestación del
  shim, verificación de hashes, publicación atómica e idempotencia.

La suite normal no requiere CAT-Net real, pesos, Docker ni red.
"""

from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import io
import json
import os
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import types
from pathlib import Path

import pytest

RUNTIME_DIR = Path(__file__).resolve().parents[1] / "runtime-catnet"
SHIM_PATH = RUNTIME_DIR / "catnet_shim.py"
INFER_PATH = RUNTIME_DIR / "infer.py"
PROVISION_PATH = Path(__file__).resolve().parents[1] / "scripts" / "provisionar_catnet.py"
ROOT = Path(__file__).resolve().parents[3]

REVISION = "331b8059c3f55efec1d9075de79dd153413f2061"


def _cargar_modulo(nombre: str, ruta: Path):
    espec = importlib.util.spec_from_file_location(nombre, ruta)
    modulo = importlib.util.module_from_spec(espec)
    espec.loader.exec_module(modulo)
    return modulo


shim = _cargar_modulo("catnet_shim_bajo_test", SHIM_PATH)


# ---------------------------------------------------------------------------
# Shim versionado: contrato, núcleo puro y fail-closed
# ---------------------------------------------------------------------------


class TestShimContrato:
    def test_identidad_y_contrato_explicitos(self):
        assert shim.CONTRATO == "catnet_shim.v1"
        assert shim.REVISION_UPSTREAM == REVISION
        assert shim.CONFIGURACION == "CAT_full_v2"
        assert shim.RUTA_CONFIG_UPSTREAM == "experiments/CAT_full.yaml"
        assert shim.BLOQUES_ENTRADA == ("RGB", "DCTvol", "qtable")
        assert callable(shim.cargar_modelo) and callable(shim.mapa_manipulacion)
        assert callable(shim.postprocesar_logits)

    def test_postprocesar_logits_es_softmax_canal_1(self):
        import numpy as np

        # (2, 1, 2): canal 0 = [0, 0]; canal 1 = [8, 8] => canal 1 domina.
        logits = np.array([[[0.0, 0.0]], [[8.0, 8.0]]], dtype=np.float64)
        mapa = shim.postprocesar_logits(logits)
        assert mapa.shape == (1, 2)
        esperado = 1.0 / (1.0 + np.exp(-8.0))
        assert np.allclose(mapa, esperado, atol=1e-12)

        # Fixture asimétrico: softmax queda idéntica a la referencia manual.
        logits = np.array([[[1.0, 2.0], [3.0, 4.0]],
                           [[0.5, -1.0], [2.0, 0.0]]], dtype=np.float64)
        exponenciales = np.exp(logits - logits.max(axis=0, keepdims=True))
        referencia = exponenciales / exponenciales.sum(axis=0, keepdims=True)
        assert np.allclose(shim.postprocesar_logits(logits), referencia[1])

    def test_postprocesar_logits_acepta_batch_unitario(self):
        import numpy as np

        logits = np.array([[[[0.0]], [[5.0]]]], dtype=np.float64)  # (1,2,1,1)
        assert shim.postprocesar_logits(logits).shape == (1, 1)

    @pytest.mark.parametrize("malos", [
        [[0.1, 0.2], [0.3, 0.4]],                      # ndim 2
        [[[0.0]], [[1.0]], [[2.0]]],                   # 3 canales
    ])
    def test_forma_invalida_fail_closed(self, malos):
        import numpy as np

        with pytest.raises(shim.ShimIncompatible) as exc:
            shim.postprocesar_logits(np.array(malos, dtype=np.float64))
        assert exc.value.codigo == "dependencia_incompatible"

    def test_mapa_no_finito_fail_closed(self):
        import numpy as np

        logits = np.array([[[np.inf]], [[0.0]]], dtype=np.float64)
        with pytest.raises(shim.ShimIncompatible):
            shim.postprocesar_logits(logits)

    def test_cargar_modelo_sin_upstream_fail_closed(self, tmp_path):
        # No usar mock.patch.dict(sys.modules): al restaurar el snapshot
        # descartaría un torch recién importado y su reimportación falla.
        pesos = tmp_path / "CAT_full_v2.pth.tar"
        pesos.write_bytes(b"pesos")
        source = tmp_path / "source"
        source.mkdir()
        sys.modules["lib"] = None
        try:
            with pytest.raises(shim.ShimIncompatible) as exc:
                shim.cargar_modelo(str(pesos), "cpu", str(source))
        finally:
            sys.modules.pop("lib", None)
        assert exc.value.codigo == "dependencia_incompatible"

    def test_cargar_modelo_pesos_o_source_ausente_fail_closed(self, tmp_path):
        source = tmp_path / "source"
        source.mkdir()
        with pytest.raises(shim.ShimIncompatible):
            shim.cargar_modelo(str(tmp_path / "no.pth.tar"), "cpu", str(source))
        pesos = tmp_path / "CAT_full_v2.pth.tar"
        pesos.write_bytes(b"pesos")
        with pytest.raises(shim.ShimIncompatible):
            shim.cargar_modelo(str(pesos), "cpu", str(tmp_path / "no-source"))

    def test_mapa_manipulacion_con_fixture_inferir(self, tmp_path):
        import numpy as np

        jpeg = tmp_path / "evidencia.jpg"
        jpeg.write_bytes(b"\xff\xd8\xff\xe0jpeg")
        handle = {"modelo": object(), "device": "cpu"}
        logits = np.array([[[0.0]], [[6.0]]], dtype=np.float64)
        mapa = shim.mapa_manipulacion(
            handle, str(jpeg), "cpu", _inferir=lambda *_a: logits,
        )
        assert np.allclose(mapa, 1.0 / (1.0 + np.exp(-6.0)))

    def test_mapa_manipulacion_handle_y_origen_invalidos(self, tmp_path):
        with pytest.raises(shim.ShimIncompatible):
            shim.mapa_manipulacion("no-dict", "/tmp/x.jpg", "cpu")
        with pytest.raises(shim.ShimIncompatible):
            shim.mapa_manipulacion({"modelo": object()}, str(tmp_path / "no.jpg"), "cpu")


_AUSENTE = object()


@contextlib.contextmanager
def _modulos_falsos(mapa: dict):
    """Instala fakes en ``sys.modules`` y restaura el estado previo siempre."""
    previos = {clave: sys.modules.get(clave, _AUSENTE) for clave in mapa}
    sys.modules.update(mapa)
    try:
        yield
    finally:
        for clave, valor in previos.items():
            if valor is _AUSENTE:
                sys.modules.pop(clave, None)
            else:
                sys.modules[clave] = valor


class TestShimCargaDirecta:
    """Pins B3: ``cargar_modelo`` usa la red directa (sin ``FullModel``)."""

    def test_cargar_modelo_usa_la_red_directa_sin_fullmodel(self, tmp_path):
        pesos = tmp_path / "CAT_full_v2.pth.tar"
        pesos.write_bytes(b"pesos")
        source = tmp_path / "source"
        source.mkdir()
        checkpoint = {"state_dict": {"conv1.weight": 1}}
        registros: dict = {}

        class _Red:
            def __init__(self):
                self.state_dict_cargado = None
                self.eval_llamado = False
                self.device = None

            def load_state_dict(self, estado):
                self.state_dict_cargado = estado

            def eval(self):
                self.eval_llamado = True
                return self

            def to(self, device):
                self.device = device
                return self

        red = _Red()

        torch_falso = types.ModuleType("torch")
        torch_falso.load = lambda ruta, map_location=None: checkpoint

        class _Config:
            class MODEL:
                NAME = "HRNet"

        config_falso = types.ModuleType("lib.config")
        config_falso.config = _Config

        def update_config(cfg, opciones):
            registros["config"] = cfg
            registros["opts"] = list(opciones.opts)

        config_falso.update_config = update_config

        class _HRNet:
            @staticmethod
            def get_seg_model(config):
                registros["get_seg_model"] = config
                return red

        models_falso = types.ModuleType("lib.models")
        models_falso.HRNet = _HRNet

        lib_falso = types.ModuleType("lib")
        lib_falso.models = models_falso

        with _modulos_falsos({
            "torch": torch_falso,
            "lib": lib_falso,
            "lib.models": models_falso,
            "lib.config": config_falso,
            # Pineo: el shim ya no debe importar ``lib.utils.utils`` (FullModel).
            "lib.utils": None,
            "lib.utils.utils": None,
        }):
            handle = shim.cargar_modelo(str(pesos), "cpu", str(source))

        assert handle["modelo"] is red
        assert red.state_dict_cargado == {"conv1.weight": 1}
        assert red.eval_llamado is True
        assert red.device == "cpu"
        assert handle["device"] == "cpu"
        assert handle["contrato"] == "catnet_shim.v1"

    def test_inferir_upstream_llama_red_con_dos_argumentos(self, tmp_path):
        import numpy as np

        jpeg = tmp_path / "evidencia.jpg"
        jpeg.write_bytes(b"\xff\xd8\xff\xe0jpeg")

        class _TensorFalso:
            def __init__(self, nombre):
                self.nombre = nombre

            def unsqueeze(self, dim):
                return self

            def to(self, device):
                return self

        imagen = _TensorFalso("inputs")
        etiqueta = _TensorFalso("label")
        qtable = _TensorFalso("qtable")

        esperado = np.array([[0.1, 0.9]], dtype=np.float64)

        class _PredFalso:
            def cpu(self):
                return self

            def numpy(self):
                return esperado

        pred = _PredFalso()

        class _Red:
            def __init__(self):
                self.llamadas = []

            def eval(self):
                return self

            def __call__(self, *args):
                self.llamadas.append(args)
                return pred

        red = _Red()

        class _DatasetFalso:
            def __init__(self, **kwargs):
                self.kwargs = kwargs
                self.tamp_list = ["evidencia.jpg"]

            def get_tamp(self, index):
                return (imagen, etiqueta, qtable)

        datos_falso = types.ModuleType("Splicing.data.dataset_arbitrary")
        datos_falso.arbitrary = _DatasetFalso

        splitting_falso = types.ModuleType("Splicing")
        splitting_falso.data = types.ModuleType("Splicing.data")
        splitting_falso.data.dataset_arbitrary = datos_falso

        torch_falso = types.ModuleType("torch")
        torch_falso.no_grad = lambda: contextlib.nullcontext()
        torch_falso.squeeze = lambda x, dim: x

        handle = {"modelo": red, "device": "cpu"}
        with _modulos_falsos({
            "torch": torch_falso,
            "Splicing": splitting_falso,
            "Splicing.data": splitting_falso.data,
            "Splicing.data.dataset_arbitrary": datos_falso,
        }):
            resultado = shim._inferir_upstream(handle, str(jpeg), "cpu")

        assert np.array_equal(resultado, esperado)
        assert len(red.llamadas) == 1
        nombres = tuple(getattr(arg, "nombre", None) for arg in red.llamadas[0])
        assert nombres == ("inputs", "qtable")  # exactamente 2 args, sin label


class _TensorPedazoFalso:
    """Tensor falso de pedazo: envuelve un ndarray, con rebanadas y `.shape`."""

    def __init__(self, arreglo):
        self.arreglo = arreglo

    @property
    def shape(self):
        return self.arreglo.shape

    def __getitem__(self, clave):
        return _TensorPedazoFalso(self.arreglo[clave])

    def unsqueeze(self, dim):
        return self

    def to(self, device):
        return self


class _PredPedazoFalso:
    def __init__(self, arreglo):
        self.arreglo = arreglo

    def cpu(self):
        return self

    def numpy(self):
        return self.arreglo


def _modulos_falsos_pedazos(tensor, qtable):
    """Fakes de torch/Splicing para `_mapa_por_pedazos` (patrón A3)."""

    class _DatasetFalso:
        def __init__(self, **kwargs):
            self.kwargs = kwargs
            self.tamp_list = ["evidencia.jpg"]

        def get_tamp(self, index):
            return (tensor, None, qtable)

    datos_falso = types.ModuleType("Splicing.data.dataset_arbitrary")
    datos_falso.arbitrary = _DatasetFalso

    splitting_falso = types.ModuleType("Splicing")
    splitting_falso.data = types.ModuleType("Splicing.data")
    splitting_falso.data.dataset_arbitrary = datos_falso

    torch_falso = types.ModuleType("torch")
    torch_falso.no_grad = lambda: contextlib.nullcontext()
    torch_falso.squeeze = lambda x, dim: x

    return {
        "torch": torch_falso,
        "Splicing": splitting_falso,
        "Splicing.data": splitting_falso.data,
        "Splicing.data.dataset_arbitrary": datos_falso,
    }


class TestShimPedazos:
    """División determinista por pedazos de 1024 (CA-pixelguard-catnet-tiling)."""

    def test_constantes_fijas_de_pedazo(self):
        assert shim.LADO_PEDAZO_PX == 1024
        assert shim.UMBRAL_DIVISION_PX == 1024
        assert shim.ESCALA_MAPA == 4

    def test_grilla_pedazos_sin_solape_y_orden_fijo(self):
        assert shim._grilla_pedazos(2048, 2048) == [
            (0, 1024, 0, 1024), (0, 1024, 1024, 2048),
            (1024, 2048, 0, 1024), (1024, 2048, 1024, 2048),
        ]
        assert shim._grilla_pedazos(1032, 100) == [
            (0, 1024, 0, 100), (1024, 1032, 0, 100),
        ]
        assert shim._grilla_pedazos(100, 100) == [(0, 100, 0, 100)]
        for alto, ancho in ((2048, 2048), (1032, 100), (100, 100), (1032, 2080)):
            pedazos = shim._grilla_pedazos(alto, ancho)
            area = sum((y1 - y0) * (x1 - x0) for y0, y1, x0, x1 in pedazos)
            assert area == alto * ancho  # cobertura exacta
            for indice, (ay0, ay1, ax0, ax1) in enumerate(pedazos):
                for by0, by1, bx0, bx1 in pedazos[indice + 1:]:
                    solapa = min(ay1, by1) > max(ay0, by0) and min(ax1, bx1) > max(ax0, bx0)
                    assert not solapa

    def test_mapa_por_pedazos_pega_en_orden_con_logits_a_un_cuarto(self, tmp_path):
        import numpy as np

        jpeg = tmp_path / "evidencia.jpg"
        jpeg.write_bytes(b"\xff\xd8\xff\xe0jpeg")
        alto_pad, ancho_pad = 1032, 2080
        grilla = shim._grilla_pedazos(alto_pad, ancho_pad)
        arreglo = np.zeros((24, alto_pad, ancho_pad), dtype=np.float64)
        # Cada región con un relleno constante distinto: el fake lo resume por
        # pedazo y el mapa debe reproducir cada región en su lugar exacto.
        for indice, (y0, y1, x0, x1) in enumerate(grilla, start=1):
            arreglo[:, y0:y1, x0:x1] = float(indice)
        tensor = _TensorPedazoFalso(arreglo)
        qtable = _TensorPedazoFalso(np.zeros((1, 8, 8), dtype=np.float64))
        llamadas: list[tuple] = []

        class _Red:
            def eval(self):
                return self

            def __call__(self, x, tabla):
                alto, ancho = int(x.shape[1]), int(x.shape[2])
                valor = float(np.asarray(x.arreglo).mean())
                llamadas.append((alto, ancho, tabla))
                logits = np.zeros((2, alto // 4, ancho // 4), dtype=np.float64)
                logits[1] = valor
                return _PredPedazoFalso(logits)

        handle = {"modelo": _Red(), "device": "cpu"}
        with _modulos_falsos(_modulos_falsos_pedazos(tensor, qtable)):
            mapa = shim._mapa_por_pedazos(handle, str(jpeg), "cpu")

        assert mapa.shape == (258, 520)
        assert len(llamadas) == len(grilla) == 6
        assert [(alto, ancho) for alto, ancho, _ in llamadas] == [
            (y1 - y0, x1 - x0) for y0, y1, x0, x1 in grilla
        ]
        for indice, (y0, y1, x0, x1) in enumerate(grilla, start=1):
            esperado = 1.0 / (1.0 + np.exp(-float(indice)))
            region = mapa[y0 // 4:y1 // 4, x0 // 4:x1 // 4]
            assert region.shape == ((y1 - y0) // 4, (x1 - x0) // 4)
            assert np.allclose(region, esperado, atol=1e-12)
        assert all(tabla is qtable for _, _, tabla in llamadas)  # siempre (x, qtable)

    def test_mapa_por_pedazos_forma_invalida_fail_closed(self, tmp_path):
        import numpy as np

        jpeg = tmp_path / "evidencia.jpg"
        jpeg.write_bytes(b"\xff\xd8\xff\xe0jpeg")
        tensor = _TensorPedazoFalso(np.zeros((24, 1032, 64), dtype=np.float64))
        qtable = _TensorPedazoFalso(np.zeros((1, 8, 8), dtype=np.float64))

        class _Red:
            def eval(self):
                return self

            def __call__(self, x, tabla):
                # Forma inesperada: resolución completa en vez de 1/4.
                return _PredPedazoFalso(np.zeros((2, int(x.shape[1]), int(x.shape[2]))))

        handle = {"modelo": _Red(), "device": "cpu"}
        with _modulos_falsos(_modulos_falsos_pedazos(tensor, qtable)):
            with pytest.raises(shim.ShimIncompatible) as exc:
                shim._mapa_por_pedazos(handle, str(jpeg), "cpu")
        assert exc.value.codigo == "dependencia_incompatible"  # sin mapa fabricado

    def test_mapa_manipulacion_despacha_por_lado_mayor(self, tmp_path, monkeypatch):
        import numpy as np
        from PIL import Image

        def _jpeg(ancho, alto):
            buffer = io.BytesIO()
            Image.new("RGB", (ancho, alto)).save(buffer, format="JPEG")
            return buffer.getvalue()

        chico = tmp_path / "chico.jpg"
        chico.write_bytes(_jpeg(64, 64))
        grande = tmp_path / "grande.jpg"
        grande.write_bytes(_jpeg(1088, 64))

        logits = np.array([[[0.0]], [[6.0]]], dtype=np.float64)
        marcador = np.full((3, 3), 0.25, dtype=np.float64)
        llamados: list[str] = []

        def _sin_division(handle, ruta, device):
            llamados.append("sin_division")
            return logits

        def _por_pedazos(handle, ruta, device):
            llamados.append("por_pedazos")
            return marcador

        monkeypatch.setattr(shim, "_inferir_upstream", _sin_division)
        monkeypatch.setattr(shim, "_mapa_por_pedazos", _por_pedazos)
        handle = {"modelo": object(), "device": "cpu"}

        pequeno = shim.mapa_manipulacion(handle, str(chico), "cpu")
        grande_resultado = shim.mapa_manipulacion(handle, str(grande), "cpu")

        assert llamados == ["sin_division", "por_pedazos"]
        assert np.allclose(pequeno, 1.0 / (1.0 + np.exp(-6.0)))
        assert grande_resultado is marcador

    def test_lado_mayor_ilegible_es_cero(self, tmp_path):
        basura = tmp_path / "basura.jpg"
        basura.write_bytes(b"no-es-jpeg")
        assert shim._lado_mayor(str(basura)) == 0


# ---------------------------------------------------------------------------
# Child aislado: helpers puros de infer.py
# ---------------------------------------------------------------------------


class TestChildRuntime:
    def test_contrato_shim_declarado_y_carga(self):
        infer = _cargar_modulo("catnet_infer_bajo_test", INFER_PATH)
        assert infer.CONTRATO_SHIM == "catnet_shim.v1"
        sys.path.insert(0, str(RUNTIME_DIR))
        try:
            modulo = infer._cargar_modulo()
        finally:
            sys.path.remove(str(RUNTIME_DIR))
            sys.modules.pop("catnet_shim", None)
        assert modulo is not None and getattr(modulo, "CONTRATO", None) == "catnet_shim.v1"

    def test_codificar_png_lossless_y_determinista(self):
        np = pytest.importorskip("numpy")
        infer = _cargar_modulo("catnet_infer_png", INFER_PATH)
        mapa = np.linspace(0.0, 1.0, 16, dtype=np.float64).reshape(4, 4)
        primero, ancho, alto = infer._codificar_png(mapa, 1024)
        segundo, _, _ = infer._codificar_png(mapa, 1024)
        assert primero == segundo
        assert primero.startswith(b"\x89PNG\r\n\x1a\n")
        assert (ancho, alto) == (4, 4)

    def test_codificar_png_reduce_lado_maximo(self):
        np = pytest.importorskip("numpy")
        from PIL import Image

        infer = _cargar_modulo("catnet_infer_png_max", INFER_PATH)
        mapa = np.zeros((100, 2048), dtype=np.float64)
        png, ancho, alto = infer._codificar_png(mapa, 1024)
        with Image.open(io.BytesIO(png)) as imagen:
            assert max(imagen.size) <= 1024
            assert imagen.size == (ancho, alto)
        assert len(png) <= 2 * 1024 * 1024

    def test_codificar_png_reporta_dimensiones_del_mapa(self):
        np = pytest.importorskip("numpy")
        from PIL import Image

        infer = _cargar_modulo("catnet_infer_png_dims", INFER_PATH)
        # Sin downscale: dims del mapa (4, 4).
        png, ancho, alto = infer._codificar_png(np.zeros((4, 4), dtype=np.float64), 1024)
        assert (ancho, alto) == (4, 4)
        with Image.open(io.BytesIO(png)) as imagen:
            assert imagen.size == (ancho, alto)

        # Mapa (100, 2048) con downscale: PNG 1024×50 y dims reportadas iguales.
        png, ancho, alto = infer._codificar_png(np.zeros((100, 2048), dtype=np.float64), 1024)
        assert (ancho, alto) == (1024, 50)
        with Image.open(io.BytesIO(png)) as imagen:
            assert imagen.size == (ancho, alto)

    def test_limitar_threads_acota_rango(self):
        infer = _cargar_modulo("catnet_infer_threads", INFER_PATH)
        anterior = {clave: os.environ.get(clave) for clave in ("OMP_NUM_THREADS", "MKL_NUM_THREADS")}
        try:
            assert infer._limitar_threads(64) == 8
            assert infer._limitar_threads(1) == 1
            assert os.environ["OMP_NUM_THREADS"] == "1"
        finally:
            for clave, valor in anterior.items():
                if valor is None:
                    os.environ.pop(clave, None)
                else:
                    os.environ[clave] = valor

    def test_bloquear_red_deja_socket_inutilizable(self):
        infer = _cargar_modulo("catnet_infer_red", INFER_PATH)
        socket_original = socket.socket
        conexion_original = socket.create_connection
        try:
            infer._bloquear_red()
            with pytest.raises(Exception):
                socket.socket()
            with pytest.raises(Exception):
                socket.create_connection(("example.invalid", 80))
        finally:
            socket.socket = socket_original
            socket.create_connection = conexion_original

    def test_sha256_de_bytes_conocidos(self):
        infer = _cargar_modulo("catnet_infer_sha", INFER_PATH)
        with tempfile.NamedTemporaryFile("wb", delete=False) as tmp:
            tmp.write(b"catnet")
            ruta = tmp.name
        try:
            assert infer._sha256(ruta) == hashlib.sha256(b"catnet").hexdigest()
        finally:
            os.unlink(ruta)


class TestCheckRuntime:
    def test_dependencias_freeze_son_modulos_importables(self):
        check = _cargar_modulo("catnet_check_bajo_test", RUNTIME_DIR / "check.py")
        assert check.DEPENDENCIAS_FREEZE == ("numpy", "PIL", "scipy")
        assert "Pillow" not in check.DEPENDENCIAS_FREEZE
        for nombre in check.DEPENDENCIAS_FREEZE:
            assert isinstance(nombre, str) and nombre.isidentifier()
        # El contrato del child (versiones esperadas) queda intacto.
        assert check.PYTHON_ESPERADO == "3.6."
        assert check.TORCH_ESPERADO == "1.1.0"
        assert check.TORCHVISION_ESPERADO == "0.3.0"


# ---------------------------------------------------------------------------
# Frontera padre: configuración y desactivación
# ---------------------------------------------------------------------------


class TestFronteraRuntime:
    def test_resolver_configuracion_sin_defaults_ocultos(self):
        from qtpillo_worker.adaptadores.inferencia.catnet import resolver_configuracion

        vacia = resolver_configuracion({})
        assert vacia.activa is False
        assert vacia.timeout_ms == 150000
        completa = resolver_configuracion({
            "CATNET_RUNTIME_DIR": "/rt", "CATNET_RUNTIME_PYTHON": "/rt/python",
            "CATNET_SOURCE_DIR": "/src", "CATNET_PESOS": "/p.pth.tar",
            "CATNET_MANIFIESTO": "/m.json", "CATNET_TIMEOUT_MS": "999999",
            "CATNET_NUM_THREADS": "64",
        })
        assert completa.activa is True
        assert completa.num_threads == 8
        assert completa.timeout_ms == 450000  # tope de corrida
        assert completa.timeout_ms_corrida == 450000
        acotada = resolver_configuracion({
            "CATNET_RUNTIME_DIR": "/rt", "CATNET_SOURCE_DIR": "/src",
            "CATNET_PESOS": "/p.pth.tar", "CATNET_MANIFIESTO": "/m.json",
            "CATNET_TIMEOUT_MS": "999999", "WORKER_MAX_RUN_SECONDS": "200",
        })
        assert acotada.timeout_ms == 110000  # 200 s - 90 s de margen
        # El presupuesto de corrida tambien se acota: no queda en 450 s.
        assert acotada.timeout_ms_corrida == 110000
        assert acotada.activa is True

    def test_default_runtime_python_es_envoltorio_docker(self):
        from qtpillo_worker.adaptadores.inferencia.catnet import resolver_configuracion

        cfg = resolver_configuracion({
            "CATNET_RUNTIME_DIR": "/rt", "CATNET_SOURCE_DIR": "/src",
            "CATNET_PESOS": "/p.pth.tar", "CATNET_MANIFIESTO": "/m.json",
        })
        assert cfg.activa is True
        assert cfg.runtime_python == os.path.join("/rt", "runtime_python_docker.py")

    def test_runner_default_envia_timeout_al_child(self, tmp_path, monkeypatch):
        from qtpillo_worker.adaptadores.inferencia import catnet as modulo
        from qtpillo_worker.adaptadores.inferencia.catnet import (
            ConfiguracionCATNet,
            FronteraCATNet,
        )

        capturado = {}

        class _Proc:
            returncode = 0
            stdout = '{"ok": true}\n'

        def _run(cmd, **kwargs):
            capturado["cmd"] = cmd
            capturado["kwargs"] = kwargs
            return _Proc()

        monkeypatch.setattr(modulo.subprocess, "run", _run)
        runtime = tmp_path / "rt"
        runtime.mkdir()
        cfg = ConfiguracionCATNet(
            runtime_dir=str(runtime), runtime_python=str(runtime / "rt"),
            source_dir=str(tmp_path), pesos=str(tmp_path / "p"),
            manifiesto=str(tmp_path / "m"),
        )
        respuesta = FronteraCATNet(configuracion=cfg)._runner_default({"pesos": "p"}, 12345)
        assert respuesta == {"ok": True}
        assert capturado["cmd"] == [str(runtime / "rt"), str(runtime / "infer.py")]
        assert capturado["kwargs"]["env"]["CATNET_CHILD_TIMEOUT_MS"] == "12345"

    def test_presupuesto_incompatible_desactiva(self):
        from qtpillo_worker.adaptadores.inferencia.catnet import resolver_configuracion

        # 30 s - 90 s de margen < 1000 ms: no se inventa presupuesto.
        cfg = resolver_configuracion({
            "CATNET_RUNTIME_DIR": "/rt", "CATNET_SOURCE_DIR": "/src",
            "CATNET_PESOS": "/p.pth.tar", "CATNET_MANIFIESTO": "/m.json",
            "WORKER_MAX_RUN_SECONDS": "30",
        })
        assert cfg.activa is False
        assert cfg.motivo_presupuesto == "presupuesto_incompatible"

    def test_runtime_vacio_desactiva_sin_subprocess(self):
        from qtpillo_worker.adaptadores.inferencia.catnet import (
            CATNetError,
            ConfiguracionCATNet,
            FronteraCATNet,
        )

        llamado = {"n": 0}

        def runner(_pedido, _timeout):
            llamado["n"] += 1
            return {}

        frontera = FronteraCATNet(
            configuracion=ConfiguracionCATNet(), runner=runner,
        )
        with pytest.raises(CATNetError) as exc:
            frontera.inferir(b"\xff\xd8\xff\xe0jpeg", mime="image/jpeg")
        assert exc.value.codigo == "desactivada_por_configuracion"
        assert llamado["n"] == 0


# ---------------------------------------------------------------------------
# Provisionador: atestación del shim, hashes y publicación atómica
# ---------------------------------------------------------------------------


def _tarball_code(tmp: Path, contenido: bytes = b"class Arbitrary: pass\n",
                  enlace: str | None = None) -> tuple[Path, str]:
    ruta = tmp / "catnet.tar.gz"
    with tarfile.open(ruta, "w:gz") as archivo:
        info = tarfile.TarInfo("Splicing/data/dataset_arbitrary.py")
        info.size = len(contenido)
        archivo.addfile(info, io.BytesIO(contenido))
        marcador = tarfile.TarInfo("lib/__init__.py")
        marcador.size = 0
        archivo.addfile(marcador, io.BytesIO(b""))
        if enlace is not None:
            symlink = tarfile.TarInfo("lib/link.py")
            symlink.type = tarfile.SYMTYPE
            symlink.linkname = enlace
            archivo.addfile(symlink)
    return ruta, hashlib.sha256(ruta.read_bytes()).hexdigest()


def _manifiesto_provision(tmp: Path, shim_path: Path, *, corromper_shim: bool = False,
                          tarball_seguro: bool = True, enlace: str | None = None) -> Path:
    shim_bytes = shim_path.read_bytes()
    tarball, codigo_sha = _tarball_code(tmp, enlace=enlace)
    if not tarball_seguro:
        inseguro = tmp / "catnet-inseguro.tar.gz"
        with tarfile.open(inseguro, "w:gz") as archivo:
            info = tarfile.TarInfo("../evil.py")
            info.size = 4
            archivo.addfile(info, io.BytesIO(b"evil"))
        tarball = inseguro
        codigo_sha = hashlib.sha256(inseguro.read_bytes()).hexdigest()
    pesos = tmp / "CAT_full_v2.pth.tar"
    pesos.write_bytes(b"pesos-sinteticos")
    shim_sha = hashlib.sha256(shim_bytes).hexdigest()
    if corromper_shim:
        shim_sha = ("0" if shim_sha[0] != "0" else "1") + shim_sha[1:]
    manifiesto = tmp / "CATNET_MANIFIESTO.local.json"
    manifiesto.write_text(json.dumps({
        "revision_codigo": REVISION,
        "fuente_codigo_url": tarball.resolve().as_uri(),
        "codigo_sha256": codigo_sha,
        "pesos_url": pesos.resolve().as_uri(),
        "pesos_sha256": hashlib.sha256(pesos.read_bytes()).hexdigest(),
        "pesos_tamano_bytes": len(pesos.read_bytes()),
        "shim_sha256": shim_sha,
        "licencia_codigo": "Apache-2.0",
        "licencia_pesos": "CC-BY-4.0",
        "evidencia_licencia": "acta del operador",
        "aprobador": "responsable",
        "aprobado_en": "2026-09-19",
    }), encoding="utf-8")
    return manifiesto


def _ejecutar_provision(*argumentos: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(PROVISION_PATH), *argumentos],
        capture_output=True, text=True,
    )


class TestProvision:
    def test_check_only_sin_manifiesto_exit_2(self, tmp_path):
        proc = _ejecutar_provision(
            "--check-only", "--manifiesto", str(tmp_path / "no-existe.json"),
            "--source-dir", str(tmp_path / "src"), "--pesos", str(tmp_path / "p"),
            "--shim", str(SHIM_PATH),
        )
        assert proc.returncode == 2

    def test_root_del_provisionador_es_la_raiz_del_repo(self, tmp_path):
        # (a) Árbol sintético: el default debe resolver a la raíz del repo y no a
        # `<repo>/services`. Con `parents[2]` el manifiesto creado no se
        # encontraría y el mensaje sería "manifiesto local ausente"; el mensaje
        # "incompleto" es lo que fija la regresión.
        raiz = (tmp_path / "repo").resolve()
        copia = raiz / "services" / "worker" / "scripts" / "provisionar_catnet.py"
        copia.parent.mkdir(parents=True)
        copia.write_bytes(PROVISION_PATH.read_bytes())
        manifiesto = raiz / "modelos" / "CATNET_MANIFIESTO.local.json"
        manifiesto.parent.mkdir(parents=True)
        manifiesto.write_text("{}", encoding="utf-8")

        sintetico = _cargar_modulo("provisionar_catnet_sintetico", copia)
        assert sintetico.ROOT == raiz
        assert sintetico.SHIM == raiz / "services" / "worker" / "runtime-catnet" / "catnet_shim.py"
        with pytest.raises(sintetico.ProvisionIncompleta) as exc:
            sintetico._leer_manifiesto(None)
        assert str(exc.value) == "manifiesto local incompleto"

        # (b) Módulo real: ROOT apunta a la raíz del repo y el shim versionado existe.
        real = _cargar_modulo("provisionar_catnet_real", PROVISION_PATH)
        assert real.ROOT == PROVISION_PATH.resolve().parents[3]
        assert real.SHIM.is_file()

    def test_publica_conjunto_y_es_idempotente(self, tmp_path):
        shim_copia = tmp_path / "catnet_shim.py"
        shim_copia.write_bytes(SHIM_PATH.read_bytes())
        manifiesto = _manifiesto_provision(tmp_path, shim_copia)
        out = tmp_path / "modelos"
        source = tmp_path / "CAT-Net"
        pesos = tmp_path / "CAT_full_v2.pth.tar"
        base = ["--manifiesto", str(manifiesto), "--source-dir", str(source),
                "--pesos", str(pesos), "--shim", str(shim_copia),
                "--out-dir", str(out)]
        primero = _ejecutar_provision("--provision", *base)
        assert primero.returncode == 0, primero.stdout + primero.stderr
        assert (source / ".catnet_source.json").is_file()
        assert pesos.is_file()
        segundo = _ejecutar_provision("--provision", *base)
        assert segundo.returncode == 0, segundo.stdout + segundo.stderr
        assert "sin cambios" in segundo.stdout
        assert _ejecutar_provision("--check-only", *base).returncode == 0

    def test_shim_no_atestado_rechaza(self, tmp_path):
        manifiesto = _manifiesto_provision(tmp_path, SHIM_PATH, corromper_shim=True)
        proc = _ejecutar_provision(
            "--provision", "--manifiesto", str(manifiesto),
            "--source-dir", str(tmp_path / "CAT-Net"),
            "--pesos", str(tmp_path / "CAT_full_v2.pth.tar"),
            "--shim", str(SHIM_PATH), "--out-dir", str(tmp_path / "modelos"),
        )
        assert proc.returncode == 2
        assert not (tmp_path / "CAT-Net").exists()

    def test_tarball_con_ruta_insegura_rechazado(self, tmp_path):
        shim_copia = tmp_path / "catnet_shim.py"
        shim_copia.write_bytes(SHIM_PATH.read_bytes())
        manifiesto = _manifiesto_provision(tmp_path, shim_copia, tarball_seguro=False)
        proc = _ejecutar_provision(
            "--provision", "--manifiesto", str(manifiesto),
            "--source-dir", str(tmp_path / "CAT-Net"),
            "--pesos", str(tmp_path / "CAT_full_v2.pth.tar"),
            "--shim", str(shim_copia), "--out-dir", str(tmp_path / "modelos"),
        )
        assert proc.returncode == 2
        assert not (tmp_path / "CAT-Net").exists()
        assert not (tmp_path / "evil.py").exists()

    def test_tarball_con_enlace_rechazado(self, tmp_path):
        shim_copia = tmp_path / "catnet_shim.py"
        shim_copia.write_bytes(SHIM_PATH.read_bytes())
        manifiesto = _manifiesto_provision(
            tmp_path, shim_copia, enlace="../../afuera.py",
        )
        proc = _ejecutar_provision(
            "--provision", "--manifiesto", str(manifiesto),
            "--source-dir", str(tmp_path / "CAT-Net"),
            "--pesos", str(tmp_path / "CAT_full_v2.pth.tar"),
            "--shim", str(shim_copia), "--out-dir", str(tmp_path / "modelos"),
        )
        assert proc.returncode == 2
        assert not (tmp_path / "CAT-Net").exists()
        assert not (tmp_path / "afuera.py").exists()

    def test_publicacion_fallida_preserva_conjunto_previo(self, tmp_path, monkeypatch):
        modulo = _cargar_modulo("provisionar_catnet_bajo_test", PROVISION_PATH)
        out = tmp_path / "modelos"
        source = tmp_path / "CAT-Net"
        pesos = tmp_path / "CAT_full_v2.pth.tar"
        source.mkdir(parents=True)
        (source / "previo.txt").write_text("previo", encoding="utf-8")
        pesos.write_bytes(b"pesos-previos")

        staging = tmp_path / "staging"
        staging.mkdir()
        source_tmp = staging / "source"
        source_tmp.mkdir()
        (source_tmp / "nuevo.txt").write_text("nuevo", encoding="utf-8")
        pesos_staging = staging / "CAT_full_v2.pth.tar"
        pesos_staging.write_bytes(b"pesos-nuevos")

        mover_real = shutil.move

        def mover_fallido(origen, destino):
            if str(origen) == str(pesos_staging):
                raise OSError("fallo simulado de publicacion")
            return mover_real(origen, destino)

        monkeypatch.setattr(modulo.shutil, "move", mover_fallido)
        with pytest.raises(OSError):
            modulo._publicar_conjunto(
                out_dir=out, source_dir=source, source_tmp=source_tmp,
                pesos=pesos, pesos_staging=pesos_staging,
            )
        # El conjunto previo queda intacto y no se publica nada parcial.
        assert (source / "previo.txt").read_text(encoding="utf-8") == "previo"
        assert not (source / "nuevo.txt").exists()
        assert pesos.read_bytes() == b"pesos-previos"
        assert not list(tmp_path.glob("catnet-respaldo-*"))

    def test_pesos_alterado_preserva_previo(self, tmp_path):
        shim_copia = tmp_path / "catnet_shim.py"
        shim_copia.write_bytes(SHIM_PATH.read_bytes())
        manifiesto = _manifiesto_provision(tmp_path, shim_copia)
        out = tmp_path / "modelos"
        source = tmp_path / "CAT-Net"
        pesos = tmp_path / "CAT_full_v2.pth.tar"
        base = ["--manifiesto", str(manifiesto), "--source-dir", str(source),
                "--pesos", str(pesos), "--shim", str(shim_copia), "--out-dir", str(out)]
        assert _ejecutar_provision("--provision", *base).returncode == 0
        previo = pesos.read_bytes()
        datos = json.loads(manifiesto.read_text(encoding="utf-8"))
        datos["pesos_sha256"] = ("0" if datos["pesos_sha256"][0] != "0" else "1") + datos["pesos_sha256"][1:]
        manifiesto.write_text(json.dumps(datos), encoding="utf-8")
        proc = _ejecutar_provision("--provision", *base)
        assert proc.returncode == 2
        assert pesos.read_bytes() == previo
        assert not (out / "CAT_full_v2.pth.tar.tmp").exists()


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
