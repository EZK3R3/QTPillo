"""Pruebas del job de avisos salientes del worker (T6): reintentos, tope 3 y reconciliación.

Todo con dobles: el repositorio simula las RPC del lote 116 (tope 3, cierre terminal) y el publicador registra las
llamadas. Ninguna prueba abre red ni base; la costura productiva contrato+firma vive en la suite de la API.
"""

from __future__ import annotations

import base64
from datetime import UTC, datetime
from uuid import UUID, uuid4

from qtpillo_adaptadores.huella import HuellaSha256
from qtpillo_dominio.casos_uso.webhook_saliente import AvisoSaliente

from qtpillo_worker.avisos import ejecutar_ciclo_avisos, procesar_avisos_pendientes, reconciliar_avisos

REPORTE = UUID("11111111-1111-1111-1111-111111111111")
AVISO = UUID("22222222-2222-2222-2222-222222222222")
EVENTO = 42


class FirmadorDoble:
    huella = "a" * 64

    def kid(self) -> str:
        return "custodia"

    def firmar(self, mensaje: bytes) -> bytes:
        assert mensaje.startswith(b"qtpillo.webhook.v1:")
        return b"\x00" * 64


class RepositorioDoble:
    """Simula `avisos_salientes` + RPCs: tope 3, cierre terminal y idempotencia por (reporte_id, evento_id)."""

    def __init__(self, *, pendientes=None, candidatos=None, destino="mock", url_real=None) -> None:
        self.pendientes: list[AvisoSaliente] = list(pendientes or [])
        self.candidatos = list(candidatos or [])
        self.creados: list[AvisoSaliente] = []
        self.intentos: list[tuple[UUID, int | None, bool, str | None]] = []
        self._por_evento: dict[tuple[UUID, int], AvisoSaliente] = {}
        self._config = {"version": 1, "destino": destino, "timeout_ms": 5000}
        if url_real:
            self._config["url_real"] = url_real

    def configuracion(self):
        return dict(self._config)

    def avisos_pendientes(self, lote: int = 50):
        return [a for a in self.pendientes if a.resultado == "pendiente" and a.intentos < 3][:lote]

    def registrar_intento(self, aviso_id, http_status, ok, error):
        self.intentos.append((aviso_id, http_status, ok, error))
        aviso = next(a for a in self.pendientes if a.aviso_id == aviso_id)
        if aviso.resultado != "pendiente":
            raise RuntimeError("aviso_cerrado")
        n = aviso.intentos + 1
        resultado = "enviado" if ok else ("no_enviado" if n >= 3 else "pendiente")
        actualizado = AvisoSaliente(
            **{**aviso.__dict__, "intentos": n, "resultado": resultado, "ultimo_error": None if ok else error}
        )
        self.pendientes = [actualizado if a.aviso_id == aviso_id else a for a in self.pendientes]
        return actualizado

    def candidatos_reconciliacion(self, lote: int = 50):
        return self.candidatos[:lote]

    def aviso_por_evento(self, reporte_id, evento_id):
        return self._por_evento.get((reporte_id, evento_id))

    def crear_aviso(self, aviso, *, firma):
        existente = self.aviso_por_evento(aviso.reporte_id, aviso.evento_id)
        if existente is not None:
            return existente
        firmado = AvisoSaliente(
            **{
                **aviso.__dict__,
                "firma_b64": None if firma is None else base64.b64encode(firma).decode("ascii"),
            }
        )
        self._por_evento[(aviso.reporte_id, aviso.evento_id)] = firmado
        self.creados.append(firmado)
        self.pendientes.append(firmado)
        return firmado


class PublicadorDoble:
    def __init__(self, *, ok=True, status=200, error=None) -> None:
        self.ok = ok
        self.status = status
        self.error = error
        self.llamadas: list[dict] = []

    def publicar(self, destino, url, cuerpo, *, aviso_id, firma_b64, kid, huella, hash_cuerpo):
        self.llamadas.append(
            {
                "destino": destino,
                "url": url,
                "cuerpo": cuerpo,
                "aviso_id": aviso_id,
                "firma_b64": firma_b64,
                "kid": kid,
                "huella": huella,
                "hash_cuerpo": hash_cuerpo,
            }
        )
        return (self.ok, self.status, self.error)


def _aviso(*, intentos=1, firma_b64="ZmlybWE=", cuerpo=None):
    return AvisoSaliente(
        aviso_id=AVISO,
        reporte_id=REPORTE,
        evento_id=EVENTO,
        numero_expediente="QTP-2026-000123",
        estado_notificado="aprobado",
        accion="aprobar",
        cuerpo=cuerpo
        or {
            "sobre": {
                "version": 1,
                "aviso_id": str(AVISO),
                "numero_expediente": "QTP-2026-000123",
                "estado_notificado": "aprobado",
                "decidido_en": "2026-10-01T12:00:00+00:00",
            },
            "recomendacion": {"disponible": "no_disponible"},
            "decision": {"accion": "aprobar", "decidido_en": "2026-10-01T12:00:00+00:00"},
            "vehiculo": {"disponible": "no_disponible"},
            "integridad": {"evento_id": EVENTO, "secuencia": 3, "hash": "b" * 64},
        },
        hash_cuerpo="c" * 64,
        firma_b64=firma_b64,
        kid="custodia",
        huella="a" * 64,
        destino="mock",
        url=None,
        resultado="pendiente",
        intentos=intentos,
    )


def _candidato(**over):
    base = {
        "reporte_id": str(REPORTE),
        "numero_expediente": "QTP-2026-000123",
        "estado_notificado": "aprobado",
        "evento_id": EVENTO,
        "secuencia": 3,
        "hash_evento": "b" * 64,
        "decidido_en": "2026-10-01T12:00:00+00:00",
        "codigo_confirmado": "A.01",
        "categoria_motivo": None,
        "clasificacion": {"codigo": "A.01", "literal": "Pico y placa", "confianza": 0.9},
        "score": {"score": 77, "decision_umbral": "aceptar"},
        "vehiculo": {"tipo": "automovil", "placa": "ABC123", "placa_legible": True},
    }
    base.update(over)
    return base


def test_reintento_envia_y_registra_un_intento():
    repo = RepositorioDoble(pendientes=[_aviso(intentos=1)])
    publicador = PublicadorDoble(ok=True)
    contadores = procesar_avisos_pendientes(repositorio=repo, publicador=publicador)

    assert contadores == {"procesados": 1, "enviados": 1, "no_enviados": 0, "errores": 0}
    assert repo.intentos == [(AVISO, 200, True, None)]
    assert publicador.llamadas[0]["destino"] == "mock"
    # El cuerpo reenviado es el persistido, serializado a bytes canónicos con el mismo hash.
    cuerpo = publicador.llamadas[0]["cuerpo"]
    assert isinstance(cuerpo, bytes) and cuerpo.startswith(b'{"decision":')
    assert publicador.llamadas[0]["hash_cuerpo"] == "c" * 64


def test_sin_firma_no_transmite_y_consume_intento():
    repo = RepositorioDoble(pendientes=[_aviso(intentos=1, firma_b64=None)])
    publicador = PublicadorDoble(ok=True)
    contadores = procesar_avisos_pendientes(repositorio=repo, publicador=publicador)

    assert publicador.llamadas == []
    assert contadores["procesados"] == 1 and contadores["enviados"] == 0
    assert repo.intentos == [(AVISO, None, False, "firma_no_disponible")]


def test_tercer_fallo_cierra_no_enviado_y_lo_ignora():
    repo = RepositorioDoble(pendientes=[_aviso(intentos=2)])
    publicador = PublicadorDoble(ok=False, status=500, error="destino_no_disponible")
    contadores = procesar_avisos_pendientes(repositorio=repo, publicador=publicador)

    assert contadores["no_enviados"] == 1
    assert repo.pendientes[0].resultado == "no_enviado"
    # Una segunda pasada no lo vuelve a tomar: terminal, sin más intentos.
    assert procesar_avisos_pendientes(repositorio=repo, publicador=publicador)["procesados"] == 0


def test_dos_workers_no_duplican_intento():
    aviso = _aviso(intentos=1)
    repo1 = RepositorioDoble(pendientes=[aviso])
    # El segundo worker comparte el estado del aviso y ve que el primero ya lo cerró.
    repo2 = RepositorioDoble(pendientes=[aviso])
    publicador1 = PublicadorDoble(ok=True)
    procesar_avisos_pendientes(repositorio=repo1, publicador=publicador1)
    repo2.pendientes = repo1.pendientes  # refleja el cierre del primero

    contadores = procesar_avisos_pendientes(repositorio=repo2, publicador=PublicadorDoble(ok=True))

    assert contadores["procesados"] == 0
    assert len(repo1.intentos) == 1


def test_reconciliacion_crea_pendiente_una_sola_vez():
    repo = RepositorioDoble(candidatos=[_candidato()])
    resultado = reconciliar_avisos(repositorio=repo, firmador=FirmadorDoble(), huella=HuellaSha256())

    assert resultado == {"creados": 1}
    creado = repo.creados[0]
    assert creado.estado_notificado == "aprobado" and creado.accion == "aprobar"
    assert creado.firma_b64 is not None
    assert creado.cuerpo["recomendacion"]["codigo"] == "A.01"
    assert creado.cuerpo["vehiculo"]["placa"] == "ABC123"
    assert "propietario" not in creado.cuerpo["vehiculo"]

    # Idempotente: al segundo intento el candidato ya no aparece (el aviso existe).
    repo.candidatos = []
    assert reconciliar_avisos(repositorio=repo, firmador=FirmadorDoble(), huella=HuellaSha256()) == {"creados": 0}


def test_reconciliacion_ignora_estados_no_notificables():
    repo = RepositorioDoble(candidatos=[_candidato(estado_notificado="devuelto")])
    assert reconciliar_avisos(repositorio=repo, firmador=FirmadorDoble(), huella=HuellaSha256()) == {"creados": 0}
    assert repo.creados == []


def test_ciclo_reconcilia_y_luego_entrega():
    repo = RepositorioDoble(candidatos=[_candidato()])
    publicador = PublicadorDoble(ok=True)
    contadores = ejecutar_ciclo_avisos(
        repositorio=repo, publicador=publicador, firmador=FirmadorDoble(), huella=HuellaSha256()
    )

    assert contadores["creados"] == 1
    assert contadores["enviados"] == 1
    assert publicador.llamadas[0]["aviso_id"] == str(repo.creados[0].aviso_id)


def test_sin_firmador_la_reconciliacion_no_transmite():
    repo = RepositorioDoble(candidatos=[_candidato()])
    publicador = PublicadorDoble(ok=True)
    ejecutar_ciclo_avisos(repositorio=repo, publicador=publicador, firmador=None, huella=HuellaSha256())

    assert repo.creados[0].firma_b64 is None
    assert publicador.llamadas == []


def test_configuracion_por_defecto_es_mock():
    repo = RepositorioDoble(pendientes=[_aviso()])
    publicador = PublicadorDoble(ok=True)
    procesar_avisos_pendientes(repositorio=repo, publicador=publicador)
    assert publicador.llamadas[0]["destino"] == "mock" and publicador.llamadas[0]["url"] is None


def test_instante_z_se_normaliza():
    repo = RepositorioDoble(candidatos=[_candidato(decidido_en="2026-10-01T12:00:00Z")])
    reconciliar_avisos(repositorio=repo, firmador=FirmadorDoble(), huella=HuellaSha256())
    assert "2026-10-01T12:00:00" in repo.creados[0].cuerpo["sobre"]["decidido_en"]