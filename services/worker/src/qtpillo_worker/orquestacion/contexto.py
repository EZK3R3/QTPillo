"""Coordinación única de contexto por reporte, independiente de evidencias."""

from __future__ import annotations

import concurrent.futures
from datetime import datetime, timezone
from typing import Any, Callable

from ..contexto import FUENTES, construir_contexto_geotemporal_reporte, evaluar_precondiciones, fuente_vacia
from ..adaptadores.fuentes.solar import calcular_posicion_solar, evaluar_calendario, hora_local
from ..adaptadores.fuentes.geotemporal import ahora_utc, procedencia


class CoordinadorContexto:
    def __init__(self, *, open_meteo: Any, overpass: Any, entorno: str = "produccion", reloj: Callable[[], datetime] = ahora_utc, monotonic: Callable[[], float] | None = None, presupuesto_global_ms: int = 7000, fixtures: dict[str, Any] | None = None, log: Callable[[dict[str, Any]], None] | None = None):
        self.open_meteo, self.overpass, self.entorno = open_meteo, overpass, entorno
        import time
        self.reloj, self.monotonic = reloj, monotonic or time.monotonic
        self.presupuesto_global_ms = presupuesto_global_ms
        self.fixtures, self.log = fixtures or {}, log or (lambda _evento: None)

    def preparar(self, datos: dict[str, Any]) -> dict[str, Any]:
        estado = evaluar_precondiciones(datos)
        objetivo = estado["instante"]
        timezone_name = datos.get("timezone") if isinstance(datos.get("timezone"), str) else None

        def causa_temporal() -> str:
            return "precondicion_instante" if not estado["instante_valido"] else "ok"

        def vacia(nombre: str, *, necesita_ubicacion: bool, necesita_instante: bool = False) -> dict[str, Any]:
            if necesita_ubicacion and not estado["ubicacion_valida"]:
                causa = "precondicion_ubicacion"
            elif necesita_instante and not estado["instante_valido"]:
                causa = "precondicion_instante"
            else:
                causa = "ciudad_no_disponible"
            return fuente_vacia(nombre, causa, objetivo)

        fuentes = {
            "solar": vacia("solar", necesita_ubicacion=True, necesita_instante=True),
            # Calendar/hora local needs the report instant and an active city,
            # not the point geometry.  Keeping this independent is what makes
            # the degraded state precise when only GPS is absent.
            "calendario": vacia("calendario", necesita_ubicacion=False, necesita_instante=True),
            "open_meteo": vacia("open_meteo", necesita_ubicacion=True, necesita_instante=True),
            "osm_overpass": vacia("osm_overpass", necesita_ubicacion=True),
        }
        posicion, clima, osm = None, None, None
        datos_contexto = dict(datos)
        datos_contexto.update({"hora_local": None, "es_dia_habil": None, "es_festivo": None})
        presupuesto_agotado = False
        if estado["ubicacion_valida"] and estado["instante_valido"]:
            lat, lon, instante = estado["latitud"], estado["longitud"], estado["instante"]
            posicion = calcular_posicion_solar(lat, lon, instante)
            fuentes["solar"] = procedencia("solar", "astral", "real", "ok", objetivo=instante, consultado=self.reloj(), intentos=1, latencias_ms=[0])

        if estado["instante_valido"] and timezone_name:
            festivos = set()
            for item in datos.get("calendario", []) or []:
                valor = item.get("fecha") if isinstance(item, dict) and item.get("verificado", True) else item
                try:
                    festivos.add(datetime.fromisoformat(str(valor)).date())
                except (TypeError, ValueError):
                    pass
            habil, festivo = evaluar_calendario(estado["instante"], timezone_name, festivos)
            if habil is None:
                fuentes["calendario"] = procedencia("calendario", "qtpillo", "no_disponible", "fuera_cobertura", objetivo=estado["instante"], consultado=self.reloj(), intentos=1, latencias_ms=[0])
            else:
                fuentes["calendario"] = procedencia("calendario", "qtpillo", "real", "ok", objetivo=estado["instante"], consultado=self.reloj(), intentos=1, latencias_ms=[0])
                datos_contexto["hora_local"] = hora_local(estado["instante"], timezone_name)
                datos_contexto["es_dia_habil"], datos_contexto["es_festivo"] = habil, festivo
        elif estado["instante_valido"]:
            fuentes["calendario"] = procedencia("calendario", "qtpillo", "no_aplicable", "ciudad_no_disponible", objetivo=estado["instante"], consultado=self.reloj(), intentos=0)

        if estado["ubicacion_valida"]:
            self._require_development_fixtures()
            futuros: dict[str, concurrent.futures.Future] = {}
            executor = concurrent.futures.ThreadPoolExecutor(max_workers=2)
            if estado["instante_valido"]:
                futuros["open_meteo"] = executor.submit(self._externo, self.open_meteo, "open_meteo", estado["latitud"], estado["longitud"], estado["instante"])
            futuros["osm_overpass"] = executor.submit(self._externo, self.overpass, "osm_overpass", estado["latitud"], estado["longitud"], objetivo)
            deadline = self.monotonic() + self.presupuesto_global_ms / 1000
            try:
                pendientes = set(futuros.values())
                terminados, pendientes = concurrent.futures.wait(pendientes, timeout=max(0.0, deadline - self.monotonic()))
                for nombre, futuro in futuros.items():
                    if futuro in terminados:
                        valor, fuente = futuro.result()
                        if self.monotonic() > deadline:
                            presupuesto_agotado = True
                            valor = None
                            fuente = procedencia(nombre, nombre, "no_disponible", "presupuesto_agotado", objetivo=objetivo, consultado=self.reloj(), intentos=0)
                        if nombre == "open_meteo":
                            clima = valor
                        else:
                            osm = valor
                        fuentes[nombre] = fuente
                    else:
                        presupuesto_agotado = True
                        futuro.cancel()
                        fuentes[nombre] = procedencia(nombre, nombre, "no_disponible", "presupuesto_agotado", objetivo=objetivo, consultado=self.reloj(), intentos=0)
            finally:
                executor.shutdown(wait=False, cancel_futures=True)
        # El calendario (hora local, día hábil, festivo) depende del instante y de la
        # ciudad, no del punto GPS: sin ubicación válida solo quedan vacías las
        # fuentes que la necesitan (solar, clima y OSM), y la procedencia del
        # calendario sigue describiendo exactamente sus datos.
        contexto = construir_contexto_geotemporal_reporte(datos_contexto, posicion=posicion, clima=clima, osm=osm, fuentes=list(fuentes.values()), calculado_en=self.reloj())
        self.log({"etapa": "contexto", "fuentes": [{"nombre": f["nombre"], "estado": f["estado"], "causa": f["causa"], "intentos": f["intentos"], "cache_usada": f["cache_usada"], "cache_edad_s": f["cache_edad_s"]} for f in contexto["fuentes"]], "pipeline_version": contexto["pipeline_version"], "presupuesto_agotado": presupuesto_agotado, "metricas": {"presupuesto_agotado": int(presupuesto_agotado)}})
        return contexto

    def _require_development_fixtures(self) -> None:
        if self.entorno == "desarrollo" and set(self.fixtures) != {"open_meteo", "osm_overpass"}:
            raise ValueError("fixtures_contexto_ausentes")

    def _externo(self, cliente: Any, nombre: str, lat: float, lon: float, instante: datetime) -> tuple[dict[str, Any] | None, dict[str, Any]]:
        if self.entorno == "desarrollo":
            if nombre not in self.fixtures:
                raise ValueError("fixtures_contexto_ausentes")
            return self.fixtures[nombre], procedencia(nombre, "fixture", "simulada", "ok", objetivo=instante, consultado=self.reloj(), intentos=1, latencias_ms=[0])
        try:
            valor, fuente = cliente.consultar(lat, lon, instante)
            fuente = {**fuente, "nombre": nombre}
            return valor, fuente
        except Exception:
            return None, procedencia(nombre, nombre, "no_disponible", "salida_invalida", objetivo=instante, consultado=self.reloj(), intentos=1)


__all__ = ["CoordinadorContexto"]
