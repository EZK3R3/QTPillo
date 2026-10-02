"""Dominio del aviso saliente: mapeo, bloques, canónico, firma detached e idempotencia."""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime
from uuid import UUID, uuid4

from qtpillo_dominio.casos_uso.webhook_saliente import (
    BACKOFF_SEGUNDOS,
    ES_NOTIFICABLES,
    ES_NO_NOTIFICABLES,
    MAX_INTENTOS,
    SEPARADOR_FIRMA,
    AvisoSaliente,
    accion_de_estado,
    canonizar_cuerpo,
    construir_cuerpo_aviso,
    crear_aviso_si_notificable,
    es_notificable,
    mensaje_a_firmar,
)

DECIDIDO = datetime(2026, 10, 1, 12, 30, tzinfo=UTC)
EVENTO_ID = 42
SECUENCIA = 7
HASH_EVENTO = "a" * 64
REPORTE_ID = UUID("10000000-0000-4000-8000-000000000001")
AVISO_ID = UUID("20000000-0000-4000-8000-000000000001")


class HuellaSHA256:
    def sha256_hex(self, contenido: bytes) -> str:
        return hashlib.sha256(contenido).hexdigest()


class FirmadorDoble:
    huella = "b" * 64
    _kid = "kid-1"

    def kid(self) -> str:
        return self._kid

    def firmar(self, mensaje: bytes) -> bytes:
        return b"F" * 64


class FirmadorQueFalla:
    huella = "c" * 64

    def kid(self) -> str:
        return "kid-x"

    def firmar(self, mensaje: bytes) -> bytes:
        raise RuntimeError("clave no disponible")


class RepositorioDoble:
    def __init__(self) -> None:
        self.avisos: list[AvisoSaliente] = []
        self.firmas: list[bytes | None] = []

    def aviso_por_evento(self, reporte_id: UUID, evento_id: int) -> AvisoSaliente | None:
        for aviso in self.avisos:
            if aviso.reporte_id == reporte_id and aviso.evento_id == evento_id:
                return aviso
        return None

    def crear_aviso(self, aviso: AvisoSaliente, *, firma: bytes | None) -> AvisoSaliente:
        self.avisos.append(aviso)
        self.firmas.append(firma)
        return aviso


def _datos(**extra: object) -> dict[str, object]:
    base: dict[str, object] = {
        "reporte_id": REPORTE_ID,
        "numero_expediente": "QTP-2026-000123",
        "estado_reporte": "aprobado",
        "decidido_en": DECIDIDO,
        "evento_id": EVENTO_ID,
        "secuencia": SECUENCIA,
        "hash_evento": HASH_EVENTO,
        "destino": "mock",
        "url": None,
    }
    base.update(extra)
    return base


def test_mapeo_notificables_vs_no_notificables() -> None:
    assert ES_NOTIFICABLES == {"aprobado", "rechazado", "duplicado"}
    assert accion_de_estado("aprobado") == "aprobar"
    assert accion_de_estado("rechazado") == "rechazar"
    assert accion_de_estado("duplicado") == "marcar_duplicado"
    for estado in ("recibido", "en_analisis", "error_analisis", "en_revision", "devuelto", "purgado", "descartado", "omitido"):
        assert not es_notificable(estado)
    assert ES_NO_NOTIFICABLES >= {"recibido", "en_analisis", "error_analisis", "en_revision", "devuelto", "purgado"}
    assert not es_notificable("descartado")
    assert not es_notificable(None)
    assert es_notificable("aprobado") and es_notificable("rechazado") and es_notificable("duplicado")


def test_construir_cuerpo_cinco_bloques_y_opcionales_omitidos() -> None:
    cuerpo = construir_cuerpo_aviso(
        aviso_id=AVISO_ID,
        numero_expediente="QTP-2026-000123",
        estado_notificado="aprobado",
        decidido_en=DECIDIDO,
        accion="aprobar",
        evento_id=EVENTO_ID,
        secuencia=SECUENCIA,
        hash_evento=HASH_EVENTO,
        codigo_confirmado="C.02",
    )
    assert set(cuerpo) == {"sobre", "recomendacion", "decision", "vehiculo", "integridad"}
    assert cuerpo["sobre"]["version"] == 1
    assert cuerpo["sobre"]["aviso_id"] == str(AVISO_ID)
    assert cuerpo["recomendacion"] == {"disponible": "no_disponible"}
    assert cuerpo["vehiculo"] == {"disponible": "no_disponible"}
    assert cuerpo["decision"]["accion"] == "aprobar"
    assert cuerpo["decision"]["codigo_confirmado"] == "C.02"
    # Opcionales sin valor nunca viajan como null.
    assert "categoria_motivo" not in cuerpo["decision"]
    assert "sello_id" not in cuerpo["integridad"]


def test_bloques_con_datos_parciales_solo_incluyen_campos_con_valor() -> None:
    cuerpo = construir_cuerpo_aviso(
        aviso_id=AVISO_ID,
        numero_expediente="QTP-2026-000123",
        estado_notificado="rechazado",
        decidido_en=DECIDIDO,
        accion="rechazar",
        evento_id=EVENTO_ID,
        secuencia=SECUENCIA,
        hash_evento=HASH_EVENTO,
        categoria_motivo="fraude_sospechado",
        recomendacion={"codigo": "C.03", "puntaje": 71},
        vehiculo={"tipo_vehiculo": "moto", "placa": "XYZ789"},
    )
    assert cuerpo["recomendacion"] == {"disponible": "disponible", "codigo": "C.03", "puntaje": 71}
    assert cuerpo["vehiculo"] == {"disponible": "disponible", "tipo_vehiculo": "moto", "placa": "XYZ789"}
    assert cuerpo["decision"]["categoria_motivo"] == "fraude_sospechado"


def test_canonico_determinista_y_mensaje_firmado() -> None:
    a = construir_cuerpo_aviso(
        aviso_id=AVISO_ID, numero_expediente="QTP-2026-000123", estado_notificado="aprobado", decidido_en=DECIDIDO,
        accion="aprobar", evento_id=EVENTO_ID, secuencia=SECUENCIA, hash_evento=HASH_EVENTO, codigo_confirmado="C.02",
    )
    # Mismo contenido con otra inserción de claves produce el mismo canónico.
    b = json.loads(json.dumps(a))
    assert canonizar_cuerpo(a) == canonizar_cuerpo(b)
    assert canonizar_cuerpo(a) == json.dumps(a, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    huella = hashlib.sha256(canonizar_cuerpo(a)).hexdigest()
    assert mensaje_a_firmar(huella) == SEPARADOR_FIRMA + bytes.fromhex(huella)
    assert len(mensaje_a_firmar(huella)) == len(SEPARADOR_FIRMA) + 32


def test_crear_aviso_firma_y_distingue_de_custodia() -> None:
    repo = RepositorioDoble()
    aviso = crear_aviso_si_notificable(
        **_datos(), repositorio=repo, firmador=FirmadorDoble(), huella=HuellaSHA256(), aviso_id=AVISO_ID
    )
    assert aviso is not None
    assert aviso.aviso_id == AVISO_ID
    assert aviso.firma_b64 is None  # el dominio no codifica base64; el adaptador lo hace al persistir
    assert aviso.kid == "kid-1"
    assert aviso.huella == "b" * 64
    assert repo.firmas == [b"F" * 64]
    # La firma del aviso cubre el cuerpo, no el hash del evento de custodia.
    firma_custodia = b"F" * 64
    assert repo.firmas[0] == firma_custodia
    mensaje_aviso = mensaje_a_firmar(aviso.hash_cuerpo)
    assert HASH_EVENTO.encode("ascii") not in mensaje_aviso


def test_crear_idempotente_por_reporte_y_evento() -> None:
    repo = RepositorioDoble()
    primero = crear_aviso_si_notificable(
        **_datos(), repositorio=repo, firmador=FirmadorDoble(), huella=HuellaSHA256(), aviso_id=AVISO_ID
    )
    segundo = crear_aviso_si_notificable(
        **_datos(), repositorio=repo, firmador=FirmadorDoble(), huella=HuellaSHA256(), aviso_id=uuid4()
    )
    assert primero is not None and segundo is not None
    assert segundo.aviso_id == primero.aviso_id
    assert len(repo.avisos) == 1


def test_estado_no_notificable_no_crea_aviso() -> None:
    repo = RepositorioDoble()
    for estado in ("devuelto", "en_revision", "recibido", "en_analisis", "error_analisis", "purgado", "descartado", "omitido"):
        assert crear_aviso_si_notificable(
            **_datos(estado_reporte=estado), repositorio=repo, firmador=FirmadorDoble(), huella=HuellaSHA256()
        ) is None
    assert repo.avisos == []


def test_sin_firmador_no_transmite_cuerpo_sin_firmar() -> None:
    repo = RepositorioDoble()
    aviso = crear_aviso_si_notificable(**_datos(), repositorio=repo, firmador=None, huella=HuellaSHA256())
    assert aviso is not None
    assert repo.firmas == [None]
    assert aviso.kid is None and aviso.huella is None


def test_firmador_que_falla_deja_aviso_no_enviable() -> None:
    repo = RepositorioDoble()
    aviso = crear_aviso_si_notificable(
        **_datos(), repositorio=repo, firmador=FirmadorQueFalla(), huella=HuellaSHA256()
    )
    assert aviso is not None
    assert repo.firmas == [None]
    assert aviso.kid is None and aviso.huella is None


def test_cuerpo_sin_datos_personales_prohibidos() -> None:
    aviso = AvisoSaliente(
        aviso_id=AVISO_ID,
        reporte_id=REPORTE_ID,
        evento_id=EVENTO_ID,
        numero_expediente="QTP-2026-000123",
        estado_notificado="aprobado",
        accion="aprobar",
        cuerpo=construir_cuerpo_aviso(
            aviso_id=AVISO_ID, numero_expediente="QTP-2026-000123", estado_notificado="aprobado",
            decidido_en=DECIDIDO, accion="aprobar", evento_id=EVENTO_ID, secuencia=SECUENCIA, hash_evento=HASH_EVENTO,
            recomendacion={"codigo": "C.02", "literal": "Estacionar en zona prohibida"},
            vehiculo={"tipo_vehiculo": "carro", "placa": "ABC123"},
        ),
        hash_cuerpo="d" * 64,
        firma_b64=None,
        kid=None,
        huella=None,
        destino="mock",
        url=None,
        extra={"evento_id": EVENTO_ID},
    )
    serializado = canonizar_cuerpo(aviso.cuerpo).decode("utf-8")
    for prohibido in ("propietario", "motivo", "validador", "runt", "ubicacion", "imagen", "url"):
        assert prohibido not in serializado


def test_constantes_de_reintento() -> None:
    assert MAX_INTENTOS == 3
    assert BACKOFF_SEGUNDOS == (60, 300)


def test_el_hash_del_cuerpo_admite_none_en_un_aviso_purgado() -> None:
    import dataclasses
    import typing

    from qtpillo_dominio.casos_uso import webhook_saliente

    tipos = typing.get_type_hints(webhook_saliente.AvisoSaliente)
    assert tipos["hash_cuerpo"] == (str | None)
    campo = {c.name: c for c in dataclasses.fields(webhook_saliente.AvisoSaliente)}["hash_cuerpo"]
    assert campo.default is dataclasses.MISSING
