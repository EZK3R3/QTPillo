"""Preservación del presupuesto automático frente a la vía manual (CA-avisos-envio-manual, T5).

El worker sigue gobernando tres intentos automáticos y nunca lee `avisos_intervenciones_manuales`. Estas pruebas
demuestran que una intervención manual no consume ni amplía ese presupuesto y que un `no_enviado` con tres
automáticos agotados no se reabre solo: sólo lo mueve una acción humana.
"""

from __future__ import annotations

from pathlib import Path
from uuid import UUID

from qtpillo_dominio.casos_uso.webhook_saliente import AvisoSaliente

from qtpillo_worker.avisos import procesar_avisos_pendientes

REPORTE = UUID("11111111-1111-1111-1111-111111111111")
AVISO = UUID("22222222-2222-2222-2222-222222222222")
EVENTO = 42


class RepositorioDoble:
    """Simula `avisos_salientes` (tope tres) y lleva aparte las intervenciones manuales."""

    def __init__(self, *, avisos=None, intervenciones=None) -> None:
        self.avisos: list[AvisoSaliente] = list(avisos or [])
        self.intervenciones: list[dict] = list(intervenciones or [])
        self.intentos: list[tuple[UUID, int | None, bool, str | None]] = []

    def configuracion(self):
        return {"version": 1, "destino": "mock", "timeout_ms": 5000}

    def avisos_pendientes(self, lote: int = 50):
        # Igual que el SQL del worker: sólo `pendiente` con intentos < 3 (nunca `no_enviado`).
        return [a for a in self.avisos if a.resultado == "pendiente" and a.intentos < 3][:lote]

    def registrar_intento(self, aviso_id, http_status, ok, error):  # noqa: ANN001
        self.intentos.append((aviso_id, http_status, ok, error))
        aviso = next(a for a in self.avisos if a.aviso_id == aviso_id)
        n = aviso.intentos + 1
        resultado = "enviado" if ok else ("no_enviado" if n >= 3 else "pendiente")
        actualizado = AvisoSaliente(**{**aviso.__dict__, "intentos": n, "resultado": resultado, "ultimo_error": None if ok else error})
        self.avisos = [actualizado if a.aviso_id == aviso_id else a for a in self.avisos]
        return actualizado


class PublicadorDoble:
    def __init__(self, *, ok=True) -> None:
        self.ok = ok
        self.llamadas: list[dict] = []

    def publicar(self, destino, url, cuerpo, *, aviso_id, firma_b64, kid, huella, hash_cuerpo):  # noqa: ANN001
        self.llamadas.append({"aviso_id": aviso_id, "destino": destino})
        return (self.ok, 200 if self.ok else 500, None if self.ok else "destino_no_disponible")


def _aviso(*, intentos: int, resultado: str = "pendiente") -> AvisoSaliente:
    return AvisoSaliente(
        aviso_id=AVISO,
        reporte_id=REPORTE,
        evento_id=EVENTO,
        numero_expediente="QTP-2026-000123",
        estado_notificado="aprobado",
        accion="aprobar",
        cuerpo={
            "sobre": {"version": 1, "aviso_id": str(AVISO), "numero_expediente": "QTP-2026-000123",
                      "estado_notificado": "aprobado", "decidido_en": "2026-10-01T12:00:00+00:00"},
            "recomendacion": {"disponible": "no_disponible"},
            "decision": {"accion": "aprobar", "decidido_en": "2026-10-01T12:00:00+00:00"},
            "vehiculo": {"disponible": "no_disponible"},
            "integridad": {"evento_id": EVENTO, "secuencia": 3, "hash": "b" * 64},
        },
        hash_cuerpo="c" * 64,
        firma_b64="ZmlybWE=",
        kid="custodia",
        huella="a" * 64,
        destino="mock",
        url=None,
        resultado=resultado,
        intentos=intentos,
    )


def test_manual_no_consume_ni_amplia_el_presupuesto() -> None:
    repo = RepositorioDoble(
        avisos=[_aviso(intentos=1)],
        intervenciones=[{"aviso_id": AVISO, "accion": "reintentar", "ok": False}],
    )
    publicador = PublicadorDoble(ok=True)
    contadores = procesar_avisos_pendientes(repositorio=repo, publicador=publicador)

    assert contadores["enviados"] == 1
    assert repo.avisos[0].intentos == 2 and repo.avisos[0].resultado == "enviado"
    assert len(repo.intervenciones) == 1  # el worker no toca el historial manual


def test_no_enviado_con_tres_automaticos_no_se_reabre() -> None:
    repo = RepositorioDoble(
        avisos=[_aviso(intentos=3, resultado="no_enviado")],
        intervenciones=[{"aviso_id": AVISO, "accion": "reintentar", "ok": False}],
    )
    publicador = PublicadorDoble(ok=True)
    contadores = procesar_avisos_pendientes(repositorio=repo, publicador=publicador)

    assert contadores["procesados"] == 0 and publicador.llamadas == []
    assert repo.avisos[0].intentos == 3 and repo.avisos[0].resultado == "no_enviado"


def test_manual_exitoso_no_genera_cuarto_automatico() -> None:
    repo = RepositorioDoble(
        avisos=[_aviso(intentos=3, resultado="enviado")],
        intervenciones=[{"aviso_id": AVISO, "accion": "reintentar", "ok": True}],
    )
    contadores = procesar_avisos_pendientes(repositorio=repo, publicador=PublicadorDoble(ok=True))

    assert contadores["procesados"] == 0
    assert repo.avisos[0].intentos == 3
    assert len(repo.intervenciones) == 1


def test_el_worker_no_lee_la_tabla_de_intervenciones_manuales() -> None:
    source = (Path(__file__).resolve().parents[1] / "src/qtpillo_worker/avisos.py").read_text(encoding="utf-8")
    assert "intervenciones_manuales" not in source
