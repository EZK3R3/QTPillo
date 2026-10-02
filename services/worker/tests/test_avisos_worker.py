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

    assert contadores == {"procesados": 1, "enviados": 1, "no_enviados": 0, "errores": 0, "aplazados": 0,
                          "omitidos": 0}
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

def test_aviso_con_reclamo_por_vencer_no_se_publica():
    """Publicarlo con el reclamo vencido lo dejaría sin registro y otro proceso lo reenviaría."""
    repo = RepositorioDoble(pendientes=[_aviso(intentos=1)])
    repo.segundos_reclamo = 330
    publicador = PublicadorDoble(ok=True)
    instantes = iter([0.0, 320.0])  # reclamo a t=0; el aviso llega a t=320 (quedan 10 s)
    contadores = procesar_avisos_pendientes(repositorio=repo, publicador=publicador,
                                            reloj=lambda: next(instantes))
    assert contadores["aplazados"] == 1 and contadores["procesados"] == 0
    assert publicador.llamadas == [] and repo.intentos == []


def test_al_apagar_no_se_publican_mas_avisos_del_lote():
    repo = RepositorioDoble(pendientes=[_aviso(intentos=1)])
    publicador = PublicadorDoble(ok=True)
    contadores = procesar_avisos_pendientes(repositorio=repo, publicador=publicador,
                                            continuar=lambda: False)
    assert contadores["aplazados"] == 1 and publicador.llamadas == []


def test_lote_por_pasada_acotado():
    from qtpillo_worker.avisos import LOTE_POR_DEFECTO

    assert LOTE_POR_DEFECTO <= 10


def test_destino_ocupado_no_consume_intento_y_queda_aplazado():
    """Cupo de entregas lleno: nada salió, así que no se registra intento."""
    repo = RepositorioDoble(pendientes=[_aviso(intentos=1)])
    publicador = PublicadorDoble(ok=False, status=None, error="destino_ocupado")
    contadores = procesar_avisos_pendientes(repositorio=repo, publicador=publicador)
    assert len(publicador.llamadas) == 1
    assert repo.intentos == []
    assert contadores["aplazados"] == 1 and contadores["procesados"] == 0


def test_fallo_real_del_destino_si_consume_intento():
    repo = RepositorioDoble(pendientes=[_aviso(intentos=1)])
    publicador = PublicadorDoble(ok=False, status=503, error="http_503")
    procesar_avisos_pendientes(repositorio=repo, publicador=publicador)
    assert repo.intentos == [(AVISO, 503, False, "http_503")]


class RepositorioConReclamo(RepositorioDoble):
    """Doble con el reclamo por aviso del adaptador Postgres (`restante_reclamo_s`, `liberar`)."""

    def __init__(self, *, restante, **kwargs) -> None:
        super().__init__(**kwargs)
        self.restante = restante
        self.liberados: list = []

    def restante_reclamo_s(self, aviso_id):
        return self.restante

    def liberar(self, aviso_id) -> bool:
        self.liberados.append(aviso_id)
        return True


def test_reclamo_por_vencer_se_libera_sin_publicar():
    repo = RepositorioConReclamo(restante=10.0, pendientes=[_aviso(intentos=1)])
    publicador = PublicadorDoble(ok=True)
    contadores = procesar_avisos_pendientes(repositorio=repo, publicador=publicador)
    assert publicador.llamadas == [] and repo.intentos == []
    assert repo.liberados == [AVISO] and contadores["aplazados"] == 1


def test_reclamo_vigente_publica_y_registra():
    repo = RepositorioConReclamo(restante=300.0, pendientes=[_aviso(intentos=1)])
    publicador = PublicadorDoble(ok=True)
    procesar_avisos_pendientes(repositorio=repo, publicador=publicador)
    assert len(publicador.llamadas) == 1 and repo.intentos == [(AVISO, 200, True, None)]
    assert repo.liberados == []


def test_destino_ocupado_libera_el_reclamo():
    repo = RepositorioConReclamo(restante=300.0, pendientes=[_aviso(intentos=1)])
    publicador = PublicadorDoble(ok=False, status=None, error="destino_ocupado")
    contadores = procesar_avisos_pendientes(repositorio=repo, publicador=publicador)
    assert repo.intentos == [] and repo.liberados == [AVISO]
    assert contadores["aplazados"] == 1


def test_sin_reclamo_propio_no_publica_ni_libera():
    repo = RepositorioConReclamo(restante=None, pendientes=[_aviso(intentos=1)])
    publicador = PublicadorDoble(ok=True)
    contadores = procesar_avisos_pendientes(repositorio=repo, publicador=publicador)
    assert publicador.llamadas == [] and repo.liberados == [] and contadores["aplazados"] == 1


def test_el_ciclo_del_worker_solo_usa_funciones_con_execute_del_worker():
    """El worker solo tiene EXECUTE sobre reclamar_avisos, registrar_intento,
    liberar_reclamo_aviso y crear_aviso: el ciclo no llama a los métodos que usan otras."""
    from pathlib import Path

    fuente = Path(__file__).resolve().parents[1] / "src" / "qtpillo_worker" / "avisos.py"
    texto = fuente.read_text(encoding="utf-8")
    for prohibido in ("marcar_resultado", "reclamar(", "aviso_purgado", "causa_visible_desde", "reporte_purgado"):
        assert prohibido not in texto


def test_aviso_purgado_sin_hash_no_se_publica_y_libera_el_reclamo():
    from dataclasses import replace

    repo = RepositorioConReclamo(restante=300.0, pendientes=[replace(_aviso(intentos=1), hash_cuerpo=None)])
    publicador = PublicadorDoble(ok=True)
    contadores = procesar_avisos_pendientes(repositorio=repo, publicador=publicador)
    assert publicador.llamadas == [] and repo.intentos == []
    assert repo.liberados == [AVISO]
    assert contadores["omitidos"] == 1 and contadores["procesados"] == 0
