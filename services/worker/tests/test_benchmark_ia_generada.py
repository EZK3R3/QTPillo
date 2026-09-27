"""Pruebas del benchmark gobernado de IA generada y su CLI (CA8)."""

from __future__ import annotations

import json

import httpx
import pytest

from qtpillo_pixelguard.dataset import ReporteBenchmark
from qtpillo_worker.benchmark_ia_generada import (
    agregar_benchmark_ia_generada,
    ejecutar_benchmark_ia_generada,
    reporte_a_evaluacion_corrida,
)


SHA = "a" * 64
#: Destino que autoriza la base por proveedor: cada clave va a su propio gateway.
_DESTINOS = {
    "innti-dev": "https://litellm.quipux.com/v1",
    "deepseek-v4-flash-vision-exp": "https://opencode.ai/zen/go/v1",
}


def _png() -> bytes:
    from io import BytesIO

    from PIL import Image

    buffer = BytesIO()
    Image.new("RGB", (8, 8), (10, 20, 30)).save(buffer, format="PNG")
    return buffer.getvalue()


def _respuesta_ia(clasificacion: str = "ia_generada") -> httpx.Response:
    salida = {"estado": "evaluada", "clasificacion": clasificacion,
              "indicador": 0.9, "confianza": 0.8}
    return httpx.Response(
        200, json={"choices": [{"message": {"content": json.dumps(salida)}}]})


class _WorkerIA:
    """Doble de PostgresWorker que expone el gobierno real del CLI."""

    def __init__(self, *, autorizado=True, aceptado=False, abiertas=False):
        self._autorizado = autorizado
        self._aceptado = aceptado
        self._abiertas = abiertas
        self.reservas: list[tuple] = []
        self.aceptaciones: list[tuple] = []
        self.aceptacion_consultas: list[tuple] = []
        self.cierres: list[tuple] = []
        self.transferencia_id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"

    def consultar_autorizacion_proveedor_ia_generada(self, nombre):
        if not self._autorizado:
            return None
        return {
            "id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "autorizado": True,
            "destino_base_url": _DESTINOS.get(nombre, "https://litellm.quipux.com/v1"),
            "retencion_modo": "zdr_contrato",
            "retencion_dias": 0, "retencion_vigencia": "2026-12-31",
            "limite_segundos": 30, "limite_costo_usd": 0,
        }

    def consultar_aceptacion_proveedor_ia_generada(self, servicio, modelo, revision, prompt):
        # Igual que la RPC: la aceptación es por combinación exacta y la
        # revisión es `{servicio}+prompt:{prompt}`.
        self.aceptacion_consultas.append((servicio, modelo, revision, prompt))
        return bool(self._aceptado) and revision == f"{servicio}+prompt:{prompt}"

    def reservar_transferencia_ia_generada(self, *args):
        self.reservas.append(args)
        return self.transferencia_id

    def cerrar_transferencia_ia_generada(self, *args):
        self.cierres.append(args)

    def consultar_cache_ia_generada(self, *args):
        return None

    def fijar_cache_ia_generada(self, *args):
        return None

    def registrar_aceptacion_proveedor(self, *args):
        self.aceptaciones.append(args)
        return "cccccccc-cccc-4ccc-8ccc-cccccccccccc"

    def hay_transferencias_abiertas_ia_generada(self, version):
        return self._abiertas


class _Candidato:
    def __init__(self, clasificaciones, *, estado="evaluada", costo=0.0):
        self.clasificaciones = list(clasificaciones)
        self.estado = estado
        self.costo = costo
        self.llamadas = 0

    def evaluar(self, binario, *, origen_dato="real"):
        indice = self.llamadas
        self.llamadas += 1
        clasificacion = self.clasificaciones[indice] if indice < len(self.clasificaciones) else None
        return {
            "estado_detector": self.estado,
            "clasificacion": clasificacion,
            "detalle": {"duracion_ms": 12.0},
            "costo_usd": self.costo,
        }


def _muestras() -> list[dict]:
    return [
        {"categoria": "ia_generada", "split": "test", "sha256": SHA,
         "etiquetas_ia_generada": {"variantes": ["recompresion"]}},
        {"categoria": "ia_generada", "split": "test", "sha256": SHA,
         "etiquetas_ia_generada": {"variantes": ["recaptura"]}},
        {"categoria": "autentica", "split": "test", "sha256": SHA},
        {"categoria": "editada", "split": "test", "sha256": SHA},
    ]


def test_ambos_candidatos_agregan_matrices_coherentes():
    muestras = _muestras()
    innti = _Candidato(["ia_generada", "ia_generada", "no_ia", "no_ia"])
    deepseek = _Candidato(["ia_generada", "no_ia", "no_ia", "ia_generada"])
    bloque = agregar_benchmark_ia_generada(
        {"innti-dev": [innti.evaluar(m, origen_dato="real") for m in muestras],
         "deepseek-v4-flash-vision-exp": [deepseek.evaluar(m, origen_dato="real") for m in muestras]},
        muestras, origen_dato="real",
    )
    por_candidato = {r.candidato: r for r in bloque.resultados}
    assert por_candidato["innti-dev"].tp == 2
    assert por_candidato["innti-dev"].tn == 2
    assert por_candidato["innti-dev"].fp == 0
    assert por_candidato["deepseek-v4-flash-vision-exp"].fp == 1
    assert por_candidato["deepseek-v4-flash-vision-exp"].fn == 1
    assert bloque.oficialidad == "no_oficial"
    assert "smoke_ausente" in bloque.causas_no_oficialidad
    assert {s.valor for s in bloque.variantes} == {"recompresion", "recaptura"}


def test_oficialidad_completa():
    muestras = _muestras()
    innti = _Candidato(["ia_generada", "ia_generada", "no_ia", "no_ia"])
    bloque = agregar_benchmark_ia_generada(
        {"innti-dev": [innti.evaluar(m) for m in muestras]},
        muestras, dataset_estado={"estado": "listo", "activo": True},
        dataset_hash=SHA, hash_esperado=SHA, origen_dato="real",
        smoke_vigente=True, autorizaciones_vigentes=True, transferencias_cerradas=True,
    )
    assert bloque.oficialidad == "oficial"
    assert bloque.causas_no_oficialidad == []


def test_ejecutar_benchmark_ia_generada_sanea_y_no_incluye_ids():
    muestras = _muestras()
    candidatos = {
        "innti-dev": _Candidato(["ia_generada", "ia_generada", "no_ia", "no_ia"]),
        "deepseek-v4-flash-vision-exp": _Candidato(["no_ia"] * 4),
    }
    reporte = ejecutar_benchmark_ia_generada(
        "ds-2026-09-v1", candidatos, muestras=muestras,
        cargador_binarios=lambda _m: b"PNG",
    )
    assert isinstance(reporte, ReporteBenchmark)
    assert reporte.ia_generada_shadow is not None
    serializado = reporte.model_dump_json()
    assert "ruta_storage" not in serializado
    assert "sha256" not in serializado or SHA not in serializado


def test_secundario_sin_retencion_no_bloquea_al_principal():
    muestras = _muestras()
    payload = reporte_a_evaluacion_corrida(
        ejecutar_benchmark_ia_generada(
            "ds-2026-09-v1",
            {"innti-dev": _Candidato(["ia_generada", "ia_generada", "no_ia", "no_ia"]),
             "deepseek-v4-flash-vision-exp": _Candidato([], estado="desactivada")},
            muestras=muestras, cargador_binarios=lambda _m: b"PNG",
        ),
        perfil_ejecucion_id="33333333-3333-4333-8333-333333333333",
    )
    bloque = payload["resultados"]["ia_generada_shadow"]
    principal = next(r for r in bloque["resultados"] if r["candidato"] == "innti-dev")
    secundario = next(r for r in bloque["resultados"]
                      if r["candidato"] == "deepseek-v4-flash-vision-exp")
    assert principal["tp"] == 2
    assert secundario["no_evaluables"] == 4
    assert bloque["oficialidad"] == "no_oficial"
    assert "resultado_obligatorio_ausente" in bloque["causas_no_oficialidad"]


def test_cli_run_persiste_agregado():
    from qtpillo_worker.benchmark_ia_generada_cli import ejecutar_run

    class _Repo:
        def __init__(self):
            self.payload = None

        def registrar_evaluacion_corrida(self, payload):
            self.payload = payload
            return "eval-1"

    repo = _Repo()
    muestras = [
        {"categoria": "ia_generada", "split": "test", "dataset_hash": SHA,
         "dataset_estado": "listo", "dataset_activo": True, "semilla": 7,
         "ruta_storage": "x/y.jpg"},
    ]
    salida = ejecutar_run(
        _WorkerIA(), repo, version="ds-2026-09-v1", particion="test",
        perfil_ejecucion_id="33333333-3333-4333-8333-333333333333",
        muestras=muestras,
        candidatos={"innti-dev": _Candidato(["ia_generada"])},
        cargador_binarios=lambda _m: b"PNG",
    )
    assert salida["evaluacion_id"] == "eval-1"
    assert salida["oficialidad"] == "no_oficial"
    assert repo.payload["prompt_version"] == "ia-generada.v2"


def test_cli_run_oficialidad_derivada_sin_transferencias_abiertas():
    from qtpillo_worker.benchmark_ia_generada_cli import ejecutar_run

    class _Repo:
        def registrar_evaluacion_corrida(self, payload):
            return "eval-1"

    muestras = [
        {"categoria": "ia_generada", "split": "test", "dataset_hash": SHA,
         "dataset_estado": "listo", "dataset_activo": True, "semilla": 7},
    ]
    salida = ejecutar_run(
        _WorkerIA(aceptado=True, abiertas=False), _Repo(),
        version="ds-2026-09-v1", particion="test",
        perfil_ejecucion_id="33333333-3333-4333-8333-333333333333",
        muestras=muestras,
        candidatos={"innti-dev": _Candidato(["ia_generada"])},
        cargador_binarios=lambda _m: b"PNG",
    )
    assert salida["oficialidad"] == "oficial"
    assert salida["estado"] == "completo"


def test_cli_run_no_oficial_con_transferencia_abierta():
    from qtpillo_worker.benchmark_ia_generada_cli import ejecutar_run

    capturado = {}

    class _Repo:
        def registrar_evaluacion_corrida(self, payload):
            capturado["payload"] = payload
            return "eval-1"

    muestras = [
        {"categoria": "ia_generada", "split": "test", "dataset_hash": SHA,
         "dataset_estado": "listo", "dataset_activo": True, "semilla": 7},
    ]
    salida = ejecutar_run(
        _WorkerIA(aceptado=True, abiertas=True), _Repo(),
        version="ds-2026-09-v1", particion="test",
        perfil_ejecucion_id="33333333-3333-4333-8333-333333333333",
        muestras=muestras,
        candidatos={"innti-dev": _Candidato(["ia_generada"])},
        cargador_binarios=lambda _m: b"PNG",
    )
    assert salida["oficialidad"] == "no_oficial"
    bloque = capturado["payload"]["resultados"]["ia_generada_shadow"]
    assert "transferencia_no_cerrada" in bloque["causas_no_oficialidad"]


def test_cli_smoke_bootstrap_vincula_transferencia_real():
    from qtpillo_worker.benchmark_ia_generada_cli import ejecutar_smoke

    worker = _WorkerIA(aceptado=False)
    salida = ejecutar_smoke(
        worker, candidato="innti-dev", imagen=_png(), api_key="k",
        version="ds-2026-09-v1",
        transporte=httpx.MockTransport(lambda _r: _respuesta_ia()),
    )
    assert salida["estado"] == "evaluada"
    # El smoke reserva aunque no exista aceptación previa...
    assert worker.reservas and worker.reservas[0][2] == "smoke"
    # ...y registra la aceptación vinculada a la transferencia del smoke.
    assert worker.aceptaciones
    assert worker.aceptaciones[0][-1] == worker.transferencia_id
    # La transferencia del smoke queda cerrada.
    assert worker.cierres and worker.cierres[0][1] == "exito"


def test_revision_compuesta_por_candidato():
    from qtpillo_worker.adaptadores.inferencia.ia_generada import (
        REVISION_IA_GENERADA,
        revision_autorizada,
    )

    assert revision_autorizada("innti-dev") == "innti-dev+prompt:ia-generada.v2"
    assert revision_autorizada("innti-dev") == REVISION_IA_GENERADA
    assert (revision_autorizada("deepseek-v4-flash-vision-exp")
            == "deepseek-v4-flash-vision-exp+prompt:ia-generada.v2")


def test_adaptador_deriva_revision_del_servicio():
    from qtpillo_worker.benchmark_ia_generada_cli import construir_adaptador

    worker = _WorkerIA()
    innti = construir_adaptador(worker, "innti-dev", "k", "ds-2026-09-v1")
    secundario = construir_adaptador(
        worker, "deepseek-v4-flash-vision-exp", "k", "ds-2026-09-v1")
    assert innti.revision == "innti-dev+prompt:ia-generada.v2"
    assert secundario.revision == "deepseek-v4-flash-vision-exp+prompt:ia-generada.v2"


def test_cli_smoke_secundario_registra_revision_propia():
    from qtpillo_worker.benchmark_ia_generada_cli import ejecutar_smoke

    worker = _WorkerIA(aceptado=False)
    salida = ejecutar_smoke(
        worker, candidato="deepseek-v4-flash-vision-exp", imagen=_png(), api_key="k",
        version="ds-2026-09-v1",
        transporte=httpx.MockTransport(lambda _r: _respuesta_ia()),
    )
    assert salida["estado"] == "evaluada"
    assert worker.reservas and worker.reservas[0][2] == "smoke"
    # (proveedor_id, servicio, modelo, revision, prompt, sha, transferencia)
    assert worker.aceptaciones
    assert worker.aceptaciones[0][1] == "deepseek-v4-flash-vision-exp"
    assert (worker.aceptaciones[0][3]
            == "deepseek-v4-flash-vision-exp+prompt:ia-generada.v2")
    assert worker.aceptaciones[0][-1] == worker.transferencia_id


def test_cli_run_secundario_deriva_smoke_con_revision_propia():
    from qtpillo_worker.benchmark_ia_generada_cli import ejecutar_run

    class _Repo:
        def registrar_evaluacion_corrida(self, payload):
            return "eval-1"

    muestras = [
        {"categoria": "ia_generada", "split": "test", "dataset_hash": SHA,
         "dataset_estado": "listo", "dataset_activo": True, "semilla": 7},
    ]
    worker = _WorkerIA(aceptado=True, abiertas=False)
    salida = ejecutar_run(
        worker, _Repo(),
        version="ds-2026-09-v1", particion="test",
        perfil_ejecucion_id="33333333-3333-4333-8333-333333333333",
        muestras=muestras,
        candidatos={"deepseek-v4-flash-vision-exp": _Candidato(["no_ia"])},
        cargador_binarios=lambda _m: b"PNG",
    )
    # La aceptación de smoke se consulta con la revisión del candidato; con la
    # revisión de `innti-dev` la oficialidad quedaría en `no_oficial`.
    assert any(
        revision == "deepseek-v4-flash-vision-exp+prompt:ia-generada.v2"
        for (_servicio, _modelo, revision, _prompt) in worker.aceptacion_consultas
    )
    assert salida["oficialidad"] == "oficial"


def test_cli_smoke_sin_autorizacion_no_transfiere():
    from qtpillo_worker.benchmark_ia_generada_cli import ejecutar_smoke

    worker = _WorkerIA(autorizado=False)
    salida = ejecutar_smoke(
        worker, candidato="innti-dev", imagen=_png(), api_key="k",
        version="ds-2026-09-v1",
        transporte=httpx.MockTransport(lambda _r: _respuesta_ia()),
    )
    assert salida["estado"] == "desactivada"
    assert worker.reservas == []
    assert worker.aceptaciones == []


def test_credencial_remota_ata_clave_y_hosts_por_candidato():
    from qtpillo_worker.benchmark_ia_generada_cli import _credencial_remota
    from qtpillo_worker.config import ConfiguracionProveedoresRemotos

    config = ConfiguracionProveedoresRemotos(
        innti_dev_api_key="clave-innti", opencode_go_api_key="clave-opencode")
    assert _credencial_remota(config, "innti-dev") == (
        "clave-innti", frozenset({"litellm.quipux.com"}))
    assert _credencial_remota(config, "deepseek-v4-flash-vision-exp") == (
        "clave-opencode", frozenset({"opencode.ai"}))
    assert _credencial_remota(config, "candidato-desconocido") == ("", frozenset())


class _WorkerDestino(_WorkerIA):
    """La autorización de la base apunta a un destino fijo, sea cual sea el proveedor."""

    def __init__(self, destino: str, **kwargs):
        super().__init__(**kwargs)
        self._destino = destino

    def consultar_autorizacion_proveedor_ia_generada(self, nombre):
        autorizacion = super().consultar_autorizacion_proveedor_ia_generada(nombre)
        return None if autorizacion is None else dict(autorizacion, destino_base_url=self._destino)


@pytest.mark.parametrize(("candidato", "destino"), [
    ("deepseek-v4-flash-vision-exp", "https://litellm.quipux.com/v1"),
    ("innti-dev", "https://opencode.ai/zen/go/v1"),
    ("innti-dev", "https://api.innti.dev"),
])
def test_cli_smoke_con_destino_de_otro_proveedor_no_transfiere(candidato, destino):
    """El smoke real exige el gateway del dueño de la clave: sin request, reserva ni aceptación."""
    from qtpillo_worker.benchmark_ia_generada_cli import ejecutar_smoke
    from qtpillo_worker.config import (
        HOSTS_APROBADOS_INNTI_DEV,
        HOSTS_APROBADOS_OPENCODE_GO,
    )

    llamadas: list[httpx.Request] = []
    worker = _WorkerDestino(destino, aceptado=False)
    hosts = (HOSTS_APROBADOS_INNTI_DEV if candidato == "innti-dev"
             else HOSTS_APROBADOS_OPENCODE_GO)
    salida = ejecutar_smoke(
        worker, candidato=candidato, imagen=_png(), api_key="clave", version="ds-2026-09-v1",
        transporte=httpx.MockTransport(lambda r: llamadas.append(r) or _respuesta_ia()),
        hosts_aprobados=hosts,
    )
    assert salida["estado"] == "fallida"
    assert salida["causa"] == "destino_no_aprobado"
    assert llamadas == []
    assert worker.reservas == [] and worker.aceptaciones == [] and worker.cierres == []


def test_cli_run_sin_muestras_falla():
    from qtpillo_worker.benchmark_ia_generada_cli import ejecutar_run

    with pytest.raises(RuntimeError):
        ejecutar_run(_WorkerIA(), object(), version="ds-2026-09-v1", particion="test",
                     perfil_ejecucion_id="33333333-3333-4333-8333-333333333333",
                     muestras=[], candidatos={})


class _WorkerCatalogo:
    """Doble que expone el estado de vigencia del catálogo (modelo + autorización)."""

    def __init__(self, *, activos, autorizados):
        self._activos = set(activos)
        self._autorizados = set(autorizados)

    def modelo_ia_activo(self, clave):
        return clave in self._activos

    def consultar_autorizacion_proveedor_ia_generada(self, nombre):
        if nombre not in self._autorizados:
            return None
        return {"autorizado": True}


def test_candidatos_activos_deriva_por_estado():
    from qtpillo_worker.benchmark_ia_generada_cli import candidatos_ia_generada_activos

    # DeepSeek retirado (`activo=false`) y proveedor revocado; solo innti-dev vigente.
    worker = _WorkerCatalogo(activos={"innti-dev"}, autorizados={"innti-dev"})
    assert candidatos_ia_generada_activos(worker) == ("innti-dev",)


def test_candidatos_activos_excluye_por_cada_senal():
    from qtpillo_worker.benchmark_ia_generada_cli import candidatos_ia_generada_activos

    # Activo pero sin autorización vigente → fuera.
    assert candidatos_ia_generada_activos(
        _WorkerCatalogo(activos={"innti-dev"}, autorizados=set())) == ()
    # Autorizado pero retirado → fuera.
    assert candidatos_ia_generada_activos(
        _WorkerCatalogo(activos=set(), autorizados={"innti-dev"})) == ()


def test_smoke_choices_derivadas_del_estado():
    from qtpillo_worker.benchmark_ia_generada_cli import construir_parser

    parser = construir_parser(("innti-dev",))
    args = parser.parse_args([
        "smoke", "--candidato", "innti-dev", "--imagen", "x",
        "--version", "ds-2026-09-v3",
    ])
    assert args.candidato == "innti-dev"
    with pytest.raises(SystemExit):
        parser.parse_args([
            "smoke", "--candidato", "deepseek-v4-flash-vision-exp",
            "--imagen", "x", "--version", "ds-2026-09-v3",
        ])
