"""E2 — `ingerir_reporte`: un recibo válido por evidencia, del mismo uid y ruta, no vencido; `limite` propagado."""

from __future__ import annotations

from datetime import timedelta
from uuid import UUID

import dobles_dominio as d
import pytest
from qtpillo_contratos import IngestaReporteV1, ReporteCreadoV1
from qtpillo_dominio.casos_uso.ingesta import ingerir_reporte
from qtpillo_dominio.errores import ErrorDominio

OTRO_REPORTE = UUID("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee")


@pytest.fixture
def ingerir(usuario, repo, recibos, reloj, auditor, reporte_creado):
    repo.reporte_creado = reporte_creado

    def _ingerir(cuerpo: dict | None = None, tokens: list[str] | None = None):
        cuerpo = d.cuerpo_ingesta() if cuerpo is None else cuerpo
        if tokens is None:
            tokens = [recibos.emitir(d.datos_recibo())]
        return ingerir_reporte(
            usuario,
            IngestaReporteV1.model_validate(cuerpo),
            tokens,
            repo=repo,
            verificador=recibos,
            reloj=reloj,
            auditor=auditor,
        )

    return _ingerir


def test_recibo_valido_llama_crear_reporte_con_los_argumentos_p_y_el_sha256_del_recibo(
    ingerir, repo, usuario, auditor, reporte_creado
) -> None:
    resultado = ingerir()

    assert resultado is reporte_creado
    nombre, quien, argumentos = repo.llamadas[0]
    assert (nombre, quien) == ("crear_reporte", usuario)
    assert argumentos["p_reporte_id"] == str(d.REPORTE_ID)
    assert argumentos["p_ubicacion"] == {"lat": 6.25, "lon": -75.56}
    assert argumentos["p_precision_gps_m"] == 5.5
    assert argumentos["p_aviso_legal_id"] == "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    assert argumentos["p_consentimiento_hash"] == "ee" * 32
    assert argumentos["p_origen_captura"] == "live"
    evidencia = argumentos["p_evidencias"][0]
    assert evidencia["sha256_servidor"] == d.sha256_hex(d.JPEG)
    assert evidencia["hash_cliente"] == d.sha256_hex(d.JPEG)
    assert evidencia["ruta_storage"] == d.RUTA
    for ausente in (
        "p_tap",
        "p_descripcion",
        "p_tipo_vehiculo",
        "p_capturado_en",
        "p_cliente_version",
        "p_fingerprint_dispositivo",
        "p_reporte_externo_id",
        "p_metadatos_captura",
        "p_excluir_fotos_entrenamiento",
    ):
        assert ausente not in argumentos
    assert auditor.acciones() == ["api.reporte_ingerido"]
    registro = auditor.registros[0]
    assert (registro.actor_tipo, registro.actor_id, registro.resultado) == ("sistema", d.UID, "ok")
    assert registro.detalle == {"evidencias": 1}


def test_los_opcionales_presentes_se_mapean_a_sus_p(ingerir, repo) -> None:
    cuerpo = d.cuerpo_ingesta() | {
        "tap": {"x": 0.5, "y": 0.25},
        "descripcion": "Carro sobre el anden",
        "tipo_vehiculo": "carro",
        "capturado_en": "2026-09-15T11:59:00-05:00",
        "cliente_version": "1.4.0",
        "fingerprint_dispositivo": "ab" * 8,
        "reporte_externo_id": "SSDD-77",
    }
    ingerir(cuerpo)
    argumentos = repo.llamadas[0][2]
    assert argumentos["p_tap"] == {"x": 0.5, "y": 0.25}
    assert argumentos["p_descripcion"] == "Carro sobre el anden"
    assert argumentos["p_tipo_vehiculo"] == "carro"
    assert argumentos["p_capturado_en"] == "2026-09-15T11:59:00-05:00"
    assert argumentos["p_cliente_version"] == "1.4.0"
    assert argumentos["p_fingerprint_dispositivo"] == "ab" * 8
    assert argumentos["p_reporte_externo_id"] == "SSDD-77"


def test_fotos_excluidas_del_entrenamiento_viajan_como_p_excluir_fotos_entrenamiento(ingerir, repo) -> None:
    ingerir(d.cuerpo_ingesta() | {"excluir_fotos_entrenamiento": True})
    assert repo.llamadas[0][2]["p_excluir_fotos_entrenamiento"] is True


def test_sin_exclusion_o_con_false_no_se_envia_el_parametro_y_rige_el_default_de_la_base(ingerir, repo) -> None:
    ingerir(d.cuerpo_ingesta() | {"excluir_fotos_entrenamiento": False})
    ingerir(d.cuerpo_ingesta())
    assert all("p_excluir_fotos_entrenamiento" not in llamada[2] for llamada in repo.llamadas)
    assert len(repo.llamadas) == 2


def test_tres_evidencias_casan_con_sus_recibos_por_ruta_sin_importar_el_orden(ingerir, repo, recibos) -> None:
    rutas = [f"{d.UID}/{d.REPORTE_ID}/{i}{d.NOMBRE[1:]}" for i in ("1", "2", "3")]
    contenidos = [d.JPEG, d.JPEG + b"\x01", d.JPEG + b"\x02"]
    cuerpo = d.cuerpo_ingesta(
        *[d.evidencia_ingesta(ruta=r, tamano=len(c), orden=i + 1) for i, (r, c) in enumerate(zip(rutas, contenidos, strict=True))]
    )
    tokens = [recibos.emitir(d.datos_recibo(ruta=r, contenido=c)) for r, c in zip(rutas, contenidos, strict=True)]

    ingerir(cuerpo, list(reversed(tokens)))

    evidencias = repo.llamadas[0][2]["p_evidencias"]
    assert [e["orden"] for e in evidencias] == [1, 2, 3]
    assert [e["sha256_servidor"] for e in evidencias] == [d.sha256_hex(c) for c in contenidos]


@pytest.mark.parametrize("cantidad", [0, 2])
def test_cantidad_de_recibos_distinta_de_evidencias_es_recibo_invalido_sin_tocar_la_base(
    ingerir, repo, recibos, cantidad: int
) -> None:
    tokens = [recibos.emitir(d.datos_recibo()) for _ in range(cantidad)]
    with pytest.raises(ErrorDominio) as excinfo:
        ingerir(tokens=tokens)
    assert (excinfo.value.code, excinfo.value.tipo) == ("recibo_original_invalido", "invalido")
    assert repo.llamadas == []


@pytest.mark.parametrize(
    "datos",
    [
        d.datos_recibo(expira_en=d.AHORA),  # vencido en el instante exacto
        d.datos_recibo(expira_en=d.AHORA - timedelta(seconds=1)),  # vencido
        d.datos_recibo(uid=d.OTRO_UID),  # ajeno
        d.datos_recibo(ruta=f"{d.UID}/{d.REPORTE_ID}/5{d.NOMBRE[1:]}"),  # otra ruta
        d.datos_recibo(tamano=len(d.JPEG) + 1),  # tamaño distinto
        d.datos_recibo(mime="image/png"),  # mime distinto
    ],
    ids=["vencido_exacto", "vencido", "ajeno", "otra_ruta", "tamano", "mime"],
)
def test_recibo_incoherente_es_recibo_invalido_sin_tocar_la_base(ingerir, repo, recibos, auditor, datos) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        ingerir(tokens=[recibos.emitir(datos)])
    assert excinfo.value.code == "recibo_original_invalido"
    assert repo.llamadas == []
    assert auditor.registros == []


def test_ruta_fuera_del_prefijo_uid_reporte_es_recibo_invalido(ingerir, repo, recibos) -> None:
    ruta_ajena = f"{d.UID}/{OTRO_REPORTE}/{d.NOMBRE}"
    cuerpo = d.cuerpo_ingesta(d.evidencia_ingesta(ruta=ruta_ajena))
    with pytest.raises(ErrorDominio) as excinfo:
        ingerir(cuerpo, [recibos.emitir(d.datos_recibo(ruta=ruta_ajena))])
    assert excinfo.value.code == "recibo_original_invalido"
    assert repo.llamadas == []


def test_recibo_alterado_o_desconocido_es_recibo_invalido(ingerir, repo) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        ingerir(tokens=["v1." + "0" * 20 + "." + "X" * 43])
    assert excinfo.value.code == "recibo_original_invalido"
    assert repo.llamadas == []


def test_verificador_que_lanza_otra_excepcion_es_recibo_invalido(usuario, repo, reloj, auditor, reporte_creado) -> None:
    class VerificadorRoto:
        def verificar(self, recibo, ahora):
            raise ValueError("base64 invalido")

    repo.reporte_creado = reporte_creado
    with pytest.raises(ErrorDominio) as excinfo:
        ingerir_reporte(
            usuario,
            IngestaReporteV1.model_validate(d.cuerpo_ingesta()),
            ["v1.x.y"],
            repo=repo,
            verificador=VerificadorRoto(),
            reloj=reloj,
            auditor=auditor,
        )
    assert excinfo.value.code == "recibo_original_invalido"
    assert excinfo.value.detalle == {"motivo": "formato"}
    assert repo.llamadas == []


def test_limite_de_ingesta_se_propaga_con_su_detalle_sin_auditar_exito(ingerir, repo, auditor) -> None:
    repo.reporte_creado = ErrorDominio("limite_ingesta", "limite", {"eje": "autor", "ventana_minutos": 60, "maximo": 10})

    with pytest.raises(ErrorDominio) as excinfo:
        ingerir()

    assert (excinfo.value.code, excinfo.value.tipo) == ("limite_ingesta", "limite")
    assert excinfo.value.detalle == {"eje": "autor", "ventana_minutos": 60, "maximo": 10}
    assert auditor.registros == []


def test_reporte_ya_recibido_se_propaga(ingerir, repo) -> None:
    repo.reporte_creado = ErrorDominio("reporte_ya_recibido", "conflicto")
    with pytest.raises(ErrorDominio) as excinfo:
        ingerir()
    assert excinfo.value.tipo == "conflicto"


def test_fallo_de_auditoria_no_rompe_la_ingesta(ingerir, auditor, reporte_creado) -> None:
    auditor.fallo = RuntimeError("auditoria caida")
    assert ingerir() is reporte_creado


@pytest.mark.parametrize(("via", "origen"), [("camara", "live"), ("galeria", "galeria")])
def test_metadatos_captura_coherentes_viajan_como_p_metadatos_captura_sin_claves_nulas(ingerir, repo, via, origen) -> None:
    metadatos = d.metadatos_captura(via)
    ingerir(d.cuerpo_ingesta() | {"origen_captura": origen, "metadatos_captura": metadatos})

    argumentos = repo.llamadas[0][2]
    assert argumentos["p_origen_captura"] == origen
    assert argumentos["p_metadatos_captura"] == metadatos
    assert "archivo" not in argumentos["p_metadatos_captura"] if via == "camara" else "camara" not in argumentos["p_metadatos_captura"]


@pytest.mark.parametrize(
    ("via", "origen"), [("camara", "galeria"), ("camara", "desconocido"), ("galeria", "live"), ("galeria", "desconocido")]
)
def test_metadatos_incoherentes_con_el_origen_se_rechazan_antes_de_verificar_recibos(
    ingerir, repo, auditor, via, origen
) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        ingerir(d.cuerpo_ingesta() | {"origen_captura": origen, "metadatos_captura": d.metadatos_captura(via)}, tokens=[])

    assert (excinfo.value.code, excinfo.value.tipo) == ("metadatos_incoherentes", "invalido")
    assert excinfo.value.detalle == {"campo": "metadatos_captura/via"}
    assert repo.llamadas == []
    assert auditor.registros == []


def test_metadatos_incoherentes_de_la_base_se_propagan(ingerir, repo) -> None:
    repo.reporte_creado = ErrorDominio("metadatos_incoherentes", "invalido")
    with pytest.raises(ErrorDominio) as excinfo:
        ingerir(d.cuerpo_ingesta() | {"metadatos_captura": d.metadatos_captura("camara")})
    assert excinfo.value.code == "metadatos_incoherentes"


def test_la_respuesta_trae_el_numero_de_expediente_que_asigna_la_base(ingerir, repo) -> None:
    creado = ReporteCreadoV1(
        reporte_id=str(d.REPORTE_ID), estado="recibido", recibido_en="2026-09-15T12:00:01+00:00", numero_expediente="QTP-2026-000042"
    )
    repo.reporte_creado = creado
    resultado = ingerir()
    assert resultado.numero_expediente == "QTP-2026-000042"
    assert resultado.model_dump(mode="json", exclude_none=True)["numero_expediente"] == "QTP-2026-000042"
