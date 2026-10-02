"""Repositorio durable de la operación NeuroCNT: cola, fases y lecturas canónicas.

La cola vive en RPC (`registrar_neurocnt`, `tomar_neurocnt`, `latido_neurocnt`,
`finalizar_neurocnt`); las fases abren y cierran en UNA transacción cada una y
fijan `SET LOCAL qtpillo.neurocnt_token` (y `qtpillo.entorno` cuando se conoce)
antes de escribir. El repositorio nunca decide estados terminales: los aplica.
Ninguna proyección devuelve placa, PII, rutas firmadas ni bytes.
"""

from __future__ import annotations

import json
import threading
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Iterator, Protocol, Sequence
from uuid import uuid4
from zoneinfo import ZoneInfo

from ...errores import ErrorClasificado, sqlstate_de, traducir_error_sql

#: Zona local canónica del contexto (`America/Bogota`, sin horario de verano).
_ZONA_BOGOTA = ZoneInfo("America/Bogota")

#: Código con el que la base rechaza una escritura sin posesión vigente.
CODIGO_POSESION_INVALIDA = "neurocnt_posesion_invalida"

#: Guardias de la base cuyo mensaje es un código determinístico de contrato.
_PATRON_GUARDIA = ("neurocnt_", "modelo_publicado_inmutable", "corpus_cnt_")

#: Cierres de fase con salida: una violación de integridad (SQLSTATE 23xxx) al cerrarlos es
#: determinística para esa salida; no es un fallo de E/S que un reintento vaya a superar.
_FASES_CIERRE_CON_SALIDA = frozenset({"neurocnt_cerrar_extraccion", "neurocnt_cerrar_evaluacion"})
CODIGO_PERSISTENCIA_RECHAZADA = "neurocnt_worker_persistencia_rechazada"

#: Presupuesto de intentos por defecto del trabajo (1..10).
MAX_INTENTOS_DEFECTO = 3
LEASE_S_DEFECTO = 600


class PosesionPerdida(RuntimeError):
    """El token vigente no autoriza la escritura; otro ejecutor debe recuperar."""

    codigo = CODIGO_POSESION_INVALIDA

    def __init__(self) -> None:
        super().__init__(self.codigo)


class RepositorioNeuroCNT(Protocol):
    """Contrato del repositorio durable; sin red y sin lógica de negocio."""

    def registrar(
        self, *, analisis_id: str, reporte_id: str, idempotency_key: str,
        version: int = 1, max_intentos: int = MAX_INTENTOS_DEFECTO,
    ) -> str: ...

    def tomar(self, worker_id: str) -> dict[str, Any] | None: ...

    def tomar_de(self, worker_id: str, ejecucion_id: str) -> dict[str, Any] | None: ...

    def ejecucion(self, ejecucion_id: str) -> dict[str, Any] | None: ...

    def latir(self, ejecucion_id: str, token: str) -> None: ...

    def finalizar(
        self, ejecucion_id: str, token: str, estado: str,
        error_codigo: str | None = None,
        omisiones: Sequence[dict[str, str]] = (),
    ) -> None: ...

    def identidad_modelo(self, clave: str) -> dict[str, Any] | None: ...

    def catalogo_percepcion(self, *, version: int = 1) -> list[dict[str, Any]]: ...

    def catalogo_habilitado(self) -> list[dict[str, Any]]: ...

    def fuentes_habilitadas(
        self, jurisdiccion: str | None, fecha: str | None,
        incluir_simuladas: bool,
    ) -> list[dict[str, Any]]: ...

    def evidencias_procesables(self, reporte_id: str) -> list[dict[str, Any]]: ...

    def vehiculo_objetivo(self, reporte_id: str) -> dict[str, Any] | None: ...

    def contexto_canonico(self, reporte_id: str) -> dict[str, Any]: ...

    def relato_autorizado(self, reporte_id: str) -> dict[str, Any]: ...

    def extraccion_confirmada(
        self, ejecucion_id: str, *, paso_clave: str = "principal",
    ) -> dict[str, Any] | None: ...

    def hechos_de_ejecucion(
        self, ejecucion_id: str, *, paso_clave: str = "principal",
    ) -> list[dict[str, Any]]: ...

    def consultas_confirmadas(
        self, ejecucion_id: str, *, paso_clave: str = "principal",
    ) -> list[dict[str, Any]]: ...

    def consulta(self, consulta_id: str) -> dict[str, Any] | None: ...

    def evaluacion_confirmada(
        self, ejecucion_id: str, *, paso_clave: str = "principal",
    ) -> dict[str, Any] | None: ...

    def abrir_extraccion(
        self, *, extraccion_id: str, ejecucion_id: str, token: str,
        modelo_id: str, prompt_version: str, schema_version: str,
        entrada_canonica: dict[str, Any], paso_clave: str = "principal",
    ) -> None: ...

    def cerrar_extraccion(
        self, *, extraccion_id: str, token: str, estado: str,
        respuesta_canonica: dict[str, Any] | None = None,
        evidencias: Sequence[tuple[str, int]] = (),
        hechos: Sequence[dict[str, Any]] = (),
        traza_id: str | None = None, tokens_entrada: int | None = None,
        tokens_salida: int | None = None, costo_usd: float | None = None,
    ) -> None: ...

    def abrir_evaluacion(
        self, *, evaluacion_id: str, ejecucion_id: str, token: str,
        modelo_id: str, prompt_version: str, schema_version: str,
        entrada_canonica: dict[str, Any], paso_clave: str = "principal",
    ) -> None: ...

    def cerrar_evaluacion(
        self, *, evaluacion_id: str, token: str, estado: str,
        respuesta_canonica: dict[str, Any],
        analisis_id: str, reporte_id: str, ejecucion_id: str,
        hechos_ids: Sequence[str] = (), consultas_ids: Sequence[str] = (),
        candidatas: Sequence[dict[str, Any]] = (),
        traza_id: str | None = None, tokens_entrada: int | None = None,
        tokens_salida: int | None = None, costo_usd: float | None = None,
    ) -> list[str]: ...

    def cerrar_consultas_abiertas(
        self, ejecucion_id: str, token: str, *,
        error_codigo: str = "neurocnt_worker_fase_fallida",
    ) -> None: ...


def _json(valor: Any) -> str:
    return json.dumps(valor if valor is not None else {}, separators=(",", ":"), ensure_ascii=False)


def _es_posesion(error: BaseException) -> bool:
    """El código de posesión puede venir directo, en el diagnóstico o envuelto."""
    vistos = 0
    actual: BaseException | None = error
    while actual is not None and vistos < 4:
        diag = getattr(actual, "diag", None)
        candidatos = (str(actual), str(getattr(diag, "message_primary", None) or ""))
        if any(CODIGO_POSESION_INVALIDA in texto for texto in candidatos):
            return True
        actual = actual.__cause__ or actual.__context__
        vistos += 1
    return False


def _guardia_deterministica(error: BaseException) -> str | None:
    """Código de guardia de la base con semántica de contrato, si lo hay."""
    diag = getattr(error, "diag", None)
    mensaje = str(getattr(diag, "message_primary", None) or error)
    for linea in mensaje.splitlines():
        token = linea.strip()
        if any(token.startswith(prefijo) for prefijo in _PATRON_GUARDIA):
            return token
    return None


def _traducir(
    error: BaseException, *, fase: str = "persistencia", operacion: str | None = None,
) -> BaseException:
    if isinstance(error, PosesionPerdida):
        return error
    if _es_posesion(error):
        return PosesionPerdida()
    guardia = _guardia_deterministica(error)
    if guardia is not None:
        return ErrorClasificado(guardia, fase, False)
    if operacion in _FASES_CIERRE_CON_SALIDA and sqlstate_de(error).startswith("23"):
        return ErrorClasificado(CODIGO_PERSISTENCIA_RECHAZADA, fase, False)
    return traducir_error_sql(error, fase=fase)


class RepositorioNeuroCNTPostgres:
    """Implementación RPC-only de la cola y transaccional de las fases."""

    def __init__(
        self,
        database_url: str,
        *,
        token: str | None = None,
        entorno: str | None = None,
        connect: Callable[..., Any] | None = None,
    ) -> None:
        self.database_url = database_url
        self.token = token
        self.entorno = entorno
        self._connect = connect

    def _factory(self) -> Callable[..., Any]:
        if self._connect is not None:
            return self._connect
        # connect_timeout acotado: un host que no responde no bloquea la corrida.
        from ..postgres import conectar_psycopg

        return conectar_psycopg()

    # --- cola ---------------------------------------------------------------
    def registrar(
        self, *, analisis_id: str, reporte_id: str, idempotency_key: str,
        version: int = 1, max_intentos: int = MAX_INTENTOS_DEFECTO,
    ) -> str:
        with self._fase("neurocnt_registrar") as cur:
            self._ejecutar(cur, """
                select public.registrar_neurocnt(
                  %s::uuid, %s::uuid,
                  (select pipeline_version from public.analisis where id = %s::uuid),
                  %s, %s::smallint, %s::smallint)
            """, (analisis_id, reporte_id, analisis_id, idempotency_key, version, max_intentos))
            fila = cur.fetchone()
        if fila is None or fila[0] is None:
            raise RuntimeError("neurocnt_registro_sin_id")
        return str(fila[0])

    def tomar(self, worker_id: str) -> dict[str, Any] | None:
        """Toma global de recuperación: el trabajo tomable más antiguo de la cola."""
        with self._fase("neurocnt_tomar") as cur:
            self._ejecutar(cur, "select * from public.tomar_neurocnt(%s)", (worker_id,))
            return _fila_cursor(cur)

    def tomar_de(self, worker_id: str, ejecucion_id: str) -> dict[str, Any] | None:
        """Toma exactamente `ejecucion_id`; `None` si no es tomable ahora."""
        with self._fase("neurocnt_tomar_de") as cur:
            self._ejecutar(
                cur, "select * from public.tomar_neurocnt_de(%s, %s::uuid)",
                (worker_id, ejecucion_id),
            )
            return _fila_cursor(cur)

    def ejecucion(self, ejecucion_id: str) -> dict[str, Any] | None:
        """Estado actual de una ejecución, sin token ni resultado."""
        with self._fase("neurocnt_ejecucion") as cur:
            self._ejecutar(cur, """
                select id, analisis_id, reporte_id, estado::text as estado,
                       error_codigo, intento, max_intentos
                  from public.neurocnt_ejecuciones where id = %s::uuid
            """, (ejecucion_id,))
            return _fila_cursor(cur)

    def latir(self, ejecucion_id: str, token: str) -> None:
        with self._fase("neurocnt_latido") as cur:
            self._ejecutar(
                cur, "select public.latido_neurocnt(%s::uuid, %s::uuid)",
                (ejecucion_id, token),
            )

    def finalizar(
        self, ejecucion_id: str, token: str, estado: str,
        error_codigo: str | None = None,
        omisiones: Sequence[dict[str, str]] = (),
    ) -> None:
        with self._fase("neurocnt_finalizar") as cur:
            self._ejecutar(cur, """
                select public.finalizar_neurocnt(
                  %s::uuid, %s::uuid, %s::public.estado_neurocnt_ejecucion, %s, %s::jsonb)
            """, (ejecucion_id, token, estado, error_codigo,
                  _json([dict(omision) for omision in omisiones])))

    # --- lecturas canónicas -------------------------------------------------
    def identidad_modelo(self, clave: str) -> dict[str, Any] | None:
        with self._fase("neurocnt_modelo") as cur:
            self._ejecutar(cur, """
                select id, clave, tipo::text, prompt_version, activo
                  from public.modelos_ia where clave = %s
            """, (clave,))
            return _fila_cursor(cur)

    def catalogo_percepcion(self, *, version: int = 1) -> list[dict[str, Any]]:
        with self._fase("neurocnt_catalogo_percepcion") as cur:
            self._ejecutar(cur, """
                select clave, version, tipo_valor::text, valores_permitidos,
                       cardinalidad::text, requiere_soporte_visual
                  from public.hechos_catalogo
                 where version = %s and activo
                 order by clave
            """, (version,))
            return _filas_cursor(cur)

    def catalogo_habilitado(self) -> list[dict[str, Any]]:
        """Códigos habilitados (literal nulo) y pares (código, literal) habilitados.

        La base admite una candidata con `literal` nulo si el código está
        vigente, verificado y aplicable; el catálogo entregado es la unión de
        ambos casos. Una fila «No aplica» queda fuera de la lectura aunque siga
        visible en el catálogo público.
        """
        with self._fase("neurocnt_catalogo_habilitado") as cur:
            self._ejecutar(cur, """
                select codigo, literal from (
                  select i.codigo as codigo, null::text as literal
                    from public.infracciones i
                   where i.vigente and i.verificado and i.aplica
                  union all
                  select l.codigo_infraccion as codigo, l.literal as literal
                    from public.infraccion_literales l
                    join public.infracciones i on i.codigo = l.codigo_infraccion
                   where l.vigente and l.verificado and l.aplica and i.vigente and i.verificado and i.aplica
                ) catalogo
                order by codigo, literal nulls first
            """, ())
            return _filas_cursor(cur)

    def fuentes_habilitadas(
        self, jurisdiccion: str | None, fecha: str | None,
        incluir_simuladas: bool,
    ) -> list[dict[str, Any]]:
        with self._fase("neurocnt_fuentes") as cur:
            self._ejecutar(cur, """
                select id, tipo::text, titulo, dominio, url_base, referencia_oficial,
                       jurisdiccion, vigente_desde, vigente_hasta, activa, verificada,
                       simulada
                  from public.fuentes_normativas_habilitadas(%s, %s::date, %s)
            """, (jurisdiccion, fecha, bool(incluir_simuladas)))
            return _filas_cursor(cur)

    def evidencias_procesables(self, reporte_id: str) -> list[dict[str, Any]]:
        with self._fase("neurocnt_evidencias") as cur:
            self._ejecutar(cur, """
                select e.id as evidencia_id, e.orden, e.mime, e.tamano_bytes as bytes,
                       e.ancho_px, e.alto_px, e.bucket, e.ruta_storage,
                       m.clave as transformacion_version
                  from public.evidencias e
                  join public.modelos_ia m on m.id = e.modelo_id
                 where e.reporte_id = %s::uuid
                   and e.tipo = 'redactada'
                   and e.purgado_en is null
                   and e.integridad_verificada_en is not null
                   and e.ancho_px > 0 and e.alto_px > 0
                 order by e.orden, e.id
            """, (reporte_id,))
            return _filas_cursor(cur)

    def vehiculo_objetivo(self, reporte_id: str) -> dict[str, Any] | None:
        """Vehículo objetivo sin placa: el dígito de restricción lo calcula la base.

        La posición del dígito es la de `reglas_pico_placa` para la ciudad y el tipo
        de vehículo del reporte (en Medellín, último para carros y primero para
        motos); sin regla aplicable se usa el último. La placa no sale de la base.
        """
        with self._fase("neurocnt_vehiculo") as cur:
            self._ejecutar(cur, """
                select v.id, v.tipo_vehiculo::text as tipo, v.placa_confianza,
                       case coalesce(pp.posicion_digito::text, 'ultimo')
                         when 'primero' then substring(v.placa from '[0-9]')::smallint
                         else substring(v.placa from '([0-9])$')::smallint
                       end as digito_restriccion
                  from public.vehiculos_reporte v
                  join public.reportes r on r.id = v.reporte_id
                  left join lateral (
                    select rp.posicion_digito
                      from public.reglas_pico_placa rp
                     where rp.ciudad_id = r.ciudad_id
                       and rp.tipo_vehiculo = v.tipo_vehiculo
                     order by (coalesce(r.capturado_en, r.recibido_en)::date
                               between rp.vigente_desde
                                   and coalesce(rp.vigente_hasta, 'infinity'::date)) desc,
                              rp.vigente_desde desc
                     limit 1
                  ) pp on true
                 where v.reporte_id = %s::uuid and v.es_objetivo and v.tipo_vehiculo is not null
                 order by v.creado_en, v.id
                 limit 1
            """, (reporte_id,))
            fila = _fila_cursor(cur)
        if fila is None:
            return None
        digito = fila.get("digito_restriccion")
        confianza = fila.get("placa_confianza")
        return {
            "vehiculo_id": str(fila["id"]),
            "tipo": str(fila["tipo"]),
            "placa_confianza": None if confianza is None else float(confianza),
            "digito_restriccion": None if digito is None else int(digito),
        }

    def contexto_canonico(self, reporte_id: str) -> dict[str, Any]:
        with self._fase("neurocnt_contexto") as cur:
            self._ejecutar(cur, """
                select ciudad_id, capturado_en from public.reportes where id = %s::uuid
            """, (reporte_id,))
            fila = _fila_cursor(cur) or {}
        ciudad = fila.get("ciudad_id")
        capturado = fila.get("capturado_en")
        if ciudad is None or capturado is None:
            return {"disponible": False, "ciudad_id": None, "fecha_hora_local": None}
        local = capturado.astimezone(_ZONA_BOGOTA)
        return {
            "disponible": True,
            "ciudad_id": str(ciudad),
            "fecha_hora_local": local.isoformat(timespec="microseconds"),
        }

    def relato_autorizado(self, reporte_id: str) -> dict[str, Any]:
        """Descripción del reporte y versión del aviso que el ciudadano aceptó, sin PII adicional.

        La versión del aviso sale de `avisos_legales.version` (la fila que el reporte referencia con
        `aviso_legal_id`); es lo que decide si la finalidad IA-relato quedó declarada y autorizada.
        """
        with self._fase("neurocnt_relato") as cur:
            self._ejecutar(cur, """
                select r.descripcion_ciudadano as texto, a.version as aviso_version
                  from public.reportes r
                  join public.avisos_legales a on a.id = r.aviso_legal_id
                 where r.id = %s::uuid
            """, (reporte_id,))
            fila = _fila_cursor(cur)
        if fila is None:
            return {"texto": None, "aviso_version": None}
        texto = fila.get("texto")
        return {
            "texto": texto if isinstance(texto, str) else None,
            "aviso_version": fila.get("aviso_version"),
        }

    def casos_referencia_configuracion(self) -> dict[str, Any] | None:
        """Interruptor publicado de los casos de referencia (`neurocnt_casos_referencia.v1`).

        Lo lee la función de la base solo para `qtpillo_worker` (lote `neurocnt_casos_referencia`); `None` si no hay
        configuración publicada. Apagarlo en `configuraciones` vuelve a la solicitud sin
        apartado en la corrida siguiente, sin redespliegue.
        """
        with self._fase("neurocnt_casos_referencia_configuracion") as cur:
            self._ejecutar(cur, "select public.neurocnt_casos_referencia_vigente()", ())
            fetchone = getattr(cur, "fetchone", None)
            fila = fetchone() if callable(fetchone) else None
        return _jsonb_objeto(fila[0] if fila else None)

    def casos_parecidos(self, reporte_id: str, analisis_id: str) -> dict[str, Any] | None:
        """Patrones agregados del equipo para el reporte (`casos_parecidos.v1`, lote `casos_parecidos`).

        El universo es el del origen de la corrida (real o simulado, DA-67): un análisis
        simulado nunca recibe antecedentes reales. Sin la fila del análisis no se asume
        ningún origen: no se consulta y devuelve ``None`` (la evaluación sigue sin el
        apartado). La base agrega por firma estructurada con k mínimo y no devuelve ids,
        placas, fechas, textos ni coordenadas.
        """
        with self._fase("neurocnt_casos_parecidos") as cur:
            self._ejecutar(cur, """
                select public.casos_parecidos(a.reporte_id, a.origen_dato)
                  from public.analisis a
                 where a.id = %s::uuid and a.reporte_id = %s::uuid
            """, (analisis_id, reporte_id))
            fetchone = getattr(cur, "fetchone", None)
            fila = fetchone() if callable(fetchone) else None
        return _jsonb_objeto(fila[0] if fila else None)

    def extraccion_confirmada(
        self, ejecucion_id: str, *, paso_clave: str = "principal",
    ) -> dict[str, Any] | None:
        with self._fase("neurocnt_extraccion_confirmada") as cur:
            self._ejecutar(cur, """
                select id, entrada_canonica, respuesta_canonica
                  from public.extracciones_visuales
                 where ejecucion_id = %s::uuid and paso_clave = %s and estado = 'valida'
                 order by creado_en desc, id desc
                 limit 1
            """, (ejecucion_id, paso_clave))
            fila = _fila_cursor(cur)
        if fila is None:
            return None
        return {
            "extraccion_id": str(fila["id"]),
            "entrada_canonica": fila.get("entrada_canonica"),
            "respuesta_canonica": fila.get("respuesta_canonica"),
        }

    def hechos_de_ejecucion(
        self, ejecucion_id: str, *, paso_clave: str = "principal",
    ) -> list[dict[str, Any]]:
        with self._fase("neurocnt_hechos") as cur:
            self._ejecutar(cur, """
                select hv.id::text as hecho_id, hv.clave, hv.catalogo_version,
                       coalesce(to_jsonb(hv.valor_texto), to_jsonb(hv.valor_numero),
                                to_jsonb(hv.valor_booleano), 'null'::jsonb) as valor,
                       hv.indeterminado, hv.confianza::float8 as confianza
                  from public.hechos_visuales hv
                  join public.extracciones_visuales x on x.id = hv.extraccion_id
                 where x.ejecucion_id = %s::uuid and x.paso_clave = %s and x.estado = 'valida'
                 order by hv.orden
            """, (ejecucion_id, paso_clave))
            return _filas_cursor(cur)

    def consultas_confirmadas(
        self, ejecucion_id: str, *, paso_clave: str = "principal",
    ) -> list[dict[str, Any]]:
        with self._fase("neurocnt_consultas") as cur:
            self._ejecutar(cur, """
                select q.id::text as consulta_id, q.fuente_id::text as fuente_id,
                       q.estado::text as estado,
                       (select coalesce(jsonb_agg(jsonb_build_object(
                          'orden', r.orden, 'url_final', r.url_final, 'titulo', r.titulo,
                          'referencia_detectada', r.referencia_detectada,
                          'fragmento_snapshot', r.fragmento_snapshot,
                          'hash_fragmento', r.hash_fragmento,
                          'recuperado_en', to_char(r.recuperado_en at time zone 'UTC',
                                                   'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                          'puntaje_recuperacion', r.puntaje_recuperacion) order by r.orden), '[]'::jsonb)
                          from public.consulta_resultados r where r.consulta_id = q.id) as resultados
                  from public.consultas_normativas q
                 where q.ejecucion_id = %s::uuid and q.paso_clave = %s
                   and q.estado in ('completada', 'sin_resultados')
                 order by q.creado_en, q.id
            """, (ejecucion_id, paso_clave))
            return _filas_cursor(cur)

    def consulta(self, consulta_id: str) -> dict[str, Any] | None:
        with self._fase("neurocnt_consulta") as cur:
            self._ejecutar(cur, """
                select id, fuente_id, estado::text as estado, error_codigo
                  from public.consultas_normativas where id = %s::uuid
            """, (consulta_id,))
            fila = _fila_cursor(cur)
        if fila is None:
            return None
        return {
            "consulta_id": str(fila["id"]),
            "fuente_id": str(fila["fuente_id"]),
            "estado": str(fila["estado"]),
            "error_codigo": fila.get("error_codigo"),
        }

    def evaluacion_confirmada(
        self, ejecucion_id: str, *, paso_clave: str = "principal",
    ) -> dict[str, Any] | None:
        with self._fase("neurocnt_evaluacion_confirmada") as cur:
            self._ejecutar(cur, """
                select id, estado::text as estado, respuesta_canonica
                  from public.evaluaciones_normativas
                 where ejecucion_id = %s::uuid and paso_clave = %s
                   and estado in ('con_candidatas', 'sin_coincidencias', 'datos_insuficientes')
                 order by creado_en desc, id desc
                 limit 1
            """, (ejecucion_id, paso_clave))
            fila = _fila_cursor(cur)
        if fila is None:
            return None
        return {
            "evaluacion_id": str(fila["id"]),
            "estado": str(fila["estado"]),
            "respuesta_canonica": fila.get("respuesta_canonica"),
        }

    # --- fases --------------------------------------------------------------
    def abrir_extraccion(
        self, *, extraccion_id: str, ejecucion_id: str, token: str,
        modelo_id: str, prompt_version: str, schema_version: str,
        entrada_canonica: dict[str, Any], paso_clave: str = "principal",
    ) -> None:
        with self._fase("neurocnt_abrir_extraccion", token=token) as cur:
            self._ejecutar(cur, """
                insert into public.extracciones_visuales
                  (id, ejecucion_id, modelo_id, prompt_version, schema_version,
                   entrada_canonica, paso_clave)
                values (%s::uuid, %s::uuid, %s::uuid, %s, %s, %s::jsonb, %s)
            """, (extraccion_id, ejecucion_id, modelo_id, prompt_version,
                  schema_version, _json(entrada_canonica), paso_clave))

    def cerrar_extraccion(
        self, *, extraccion_id: str, token: str, estado: str,
        respuesta_canonica: dict[str, Any] | None = None,
        evidencias: Sequence[tuple[str, int]] = (),
        hechos: Sequence[dict[str, Any]] = (),
        traza_id: str | None = None, tokens_entrada: int | None = None,
        tokens_salida: int | None = None, costo_usd: float | None = None,
    ) -> None:
        with self._fase("neurocnt_cerrar_extraccion", token=token) as cur:
            for evidencia_id, orden in evidencias:
                self._ejecutar(cur, """
                    insert into public.extraccion_evidencias (extraccion_id, evidencia_id, orden)
                    values (%s::uuid, %s::uuid, %s)
                """, (extraccion_id, evidencia_id, orden))
            for orden, hecho in enumerate(hechos, 1):
                valor = hecho.get("valor")
                indeterminado = bool(hecho.get("indeterminado"))
                valor_texto = valor if (not indeterminado and isinstance(valor, str)) else None
                valor_booleano = valor if (not indeterminado and isinstance(valor, bool)) else None
                valor_numero = (
                    valor if (not indeterminado and isinstance(valor, (int, float))
                              and not isinstance(valor, bool)) else None
                )
                self._ejecutar(cur, """
                    insert into public.hechos_visuales
                      (extraccion_id, orden, clave, catalogo_version, valor_texto,
                       valor_numero, valor_booleano, indeterminado, confianza)
                    values (%s::uuid, %s, %s, %s, %s, %s, %s, %s, %s)
                    returning id
                """, (extraccion_id, orden, hecho["clave"], hecho["catalogo_version"],
                      valor_texto, valor_numero, valor_booleano, indeterminado,
                      float(hecho["confianza"])))
                fila = cur.fetchone()
                hecho_id = str(fila[0]) if fila else None
                if hecho_id is None:
                    raise RuntimeError("neurocnt_hecho_sin_id")
                for soporte in hecho.get("soportes") or []:
                    bbox = list(soporte["bbox"])
                    self._ejecutar(cur, """
                        insert into public.hechos_evidencias
                          (hecho_id, evidencia_id, bbox_x, bbox_y, bbox_ancho, bbox_alto, descripcion)
                        values (%s::uuid, %s::uuid, %s, %s, %s, %s, %s)
                    """, (hecho_id, soporte["evidencia_id"], bbox[0], bbox[1],
                          bbox[2], bbox[3], soporte["descripcion"]))
            if not evidencias:
                self._ejecutar(cur, "select 1", ())
            self._ejecutar(cur, """
                update public.extracciones_visuales
                   set estado = %s::public.estado_extraccion_visual,
                       respuesta_canonica = %s::jsonb,
                       traza_id = %s, tokens_entrada = %s, tokens_salida = %s, costo_usd = %s
                 where id = %s::uuid
            """, (estado, None if respuesta_canonica is None else _json(respuesta_canonica),
                  traza_id, tokens_entrada, tokens_salida, costo_usd, extraccion_id))

    def abrir_evaluacion(
        self, *, evaluacion_id: str, ejecucion_id: str, token: str,
        modelo_id: str, prompt_version: str, schema_version: str,
        entrada_canonica: dict[str, Any], paso_clave: str = "principal",
    ) -> None:
        with self._fase("neurocnt_abrir_evaluacion", token=token) as cur:
            self._ejecutar(cur, """
                insert into public.evaluaciones_normativas
                  (id, ejecucion_id, modelo_id, prompt_version, schema_version,
                   entrada_canonica, paso_clave)
                values (%s::uuid, %s::uuid, %s::uuid, %s, %s, %s::jsonb, %s)
            """, (evaluacion_id, ejecucion_id, modelo_id, prompt_version,
                  schema_version, _json(entrada_canonica), paso_clave))

    def cerrar_evaluacion(
        self, *, evaluacion_id: str, token: str, estado: str,
        respuesta_canonica: dict[str, Any],
        analisis_id: str, reporte_id: str, ejecucion_id: str,
        hechos_ids: Sequence[str] = (), consultas_ids: Sequence[str] = (),
        candidatas: Sequence[dict[str, Any]] = (),
        traza_id: str | None = None, tokens_entrada: int | None = None,
        tokens_salida: int | None = None, costo_usd: float | None = None,
    ) -> list[str]:
        clasificaciones: list[str] = []
        with self._fase("neurocnt_cerrar_evaluacion", token=token) as cur:
            for hecho_id in hechos_ids:
                self._ejecutar(cur, """
                    insert into public.evaluacion_hechos (evaluacion_id, hecho_id)
                    values (%s::uuid, %s::uuid)
                """, (evaluacion_id, hecho_id))
            for consulta_id in consultas_ids:
                self._ejecutar(cur, """
                    insert into public.evaluacion_consultas (evaluacion_id, consulta_id)
                    values (%s::uuid, %s::uuid)
                """, (evaluacion_id, consulta_id))
            for candidata in candidatas:
                self._ejecutar(cur, """
                    insert into public.clasificaciones
                      (analisis_id, reporte_id, fuente, codigo_infraccion, literal,
                       confianza, razonamiento, esquema_valido, modelo_id, prompt_version,
                       neurocnt_ejecucion_id, evaluacion_normativa_id, metodo)
                    select %s::uuid, %s::uuid, 'neurocnt', %s, %s, %s, %s, true,
                           e.modelo_id, e.prompt_version, %s::uuid, e.id, 'llm_fundamentado'
                      from public.evaluaciones_normativas e where e.id = %s::uuid
                    returning id
                """, (analisis_id, reporte_id, candidata["codigo"], candidata.get("literal"),
                      float(candidata["confianza"]), candidata["explicacion"],
                      ejecucion_id, evaluacion_id))
                fila = cur.fetchone()
                if fila is None or fila[0] is None:
                    raise RuntimeError("neurocnt_candidata_sin_id")
                clasificacion_id = str(fila[0])
                clasificaciones.append(clasificacion_id)
                for hecho_id in candidata.get("hechos_ids") or []:
                    self._ejecutar(cur, """
                        insert into public.clasificacion_hechos (clasificacion_id, hecho_id)
                        values (%s::uuid, %s::uuid)
                    """, (clasificacion_id, hecho_id))
                for soporte in candidata.get("soportes_normativos") or []:
                    self._ejecutar(cur, """
                        insert into public.clasificacion_soportes_normativos
                          (clasificacion_id, consulta_id, resultado_orden)
                        values (%s::uuid, %s::uuid, %s)
                    """, (clasificacion_id, soporte["consulta_id"], soporte["resultado_orden"]))
            if not hechos_ids and not consultas_ids and not candidatas:
                self._ejecutar(cur, "select 1", ())
            self._ejecutar(cur, """
                update public.evaluaciones_normativas
                   set estado = %s::public.estado_evaluacion_normativa,
                       respuesta_canonica = %s::jsonb,
                       traza_id = %s, tokens_entrada = %s, tokens_salida = %s, costo_usd = %s
                 where id = %s::uuid
            """, (estado, _json(respuesta_canonica), traza_id, tokens_entrada,
                  tokens_salida, costo_usd, evaluacion_id))
        return clasificaciones

    def cerrar_consultas_abiertas(
        self, ejecucion_id: str, token: str, *,
        error_codigo: str = "neurocnt_worker_fase_fallida",
    ) -> None:
        with self._fase("neurocnt_cerrar_consultas", token=token) as cur:
            self._ejecutar(cur, """
                update public.consultas_normativas
                   set estado = 'fallida'::public.estado_consulta_normativa, error_codigo = %s
                 where ejecucion_id = %s::uuid and estado = 'en_proceso'
            """, (error_codigo, ejecucion_id))

    # --- transacciones ------------------------------------------------------
    @contextmanager
    def _fase(self, nombre: str, *, token: str | None = None) -> Iterator[Any]:
        """Abre exactamente una transacción para una fase y fija el token local."""
        conexion = self._factory()(self.database_url)
        try:
            cursor = conexion.cursor()
            try:
                token_efectivo = token or self.token
                if token_efectivo:
                    cursor.execute(
                        "select set_config('qtpillo.neurocnt_token', %s, true)",
                        (str(token_efectivo),),
                    )
                if self.entorno:
                    cursor.execute(
                        "select set_config('qtpillo.entorno', %s, true)", (self.entorno,)
                    )
                yield cursor
            except Exception as exc:  # noqa: BLE001
                conexion.rollback()
                if isinstance(exc, ValueError):
                    raise
                raise _traducir(exc, fase="persistencia", operacion=nombre) from exc
            else:
                try:
                    conexion.commit()
                except Exception as exc:  # noqa: BLE001
                    # Las guardas diferidas (`neurocnt_validar_cierre`: snapshot de hechos y
                    # soportes, soporte mínimo) y las restricciones diferidas fallan aquí, no en
                    # el execute: pasan por la misma traducción que cualquier error de la fase.
                    try:
                        conexion.rollback()
                    except Exception:  # noqa: BLE001
                        pass
                    raise _traducir(exc, fase="persistencia", operacion=nombre) from exc
            finally:
                close = getattr(cursor, "close", None)
                if close:
                    close()
        finally:
            close = getattr(conexion, "close", None)
            if close:
                close()

    @staticmethod
    def _ejecutar(cur: Any, sql: str, params: tuple[Any, ...]) -> None:
        cur.execute(sql, params)


def _jsonb_objeto(valor: Any) -> dict[str, Any] | None:
    """Objeto `jsonb` como lo entrega psycopg (`dict`) o como texto JSON; `None` en otro caso."""
    if isinstance(valor, (bytes, bytearray)):
        valor = bytes(valor).decode("utf-8", errors="replace")
    if isinstance(valor, str):
        try:
            valor = json.loads(valor)
        except ValueError:
            return None
    return dict(valor) if isinstance(valor, dict) else None


def _fila_cursor(cur: Any) -> dict[str, Any] | None:
    fetchone = getattr(cur, "fetchone", None)
    fila = fetchone() if callable(fetchone) else None
    if fila is None:
        return None
    if hasattr(fila, "keys"):
        return dict(fila)
    descripcion = getattr(cur, "description", ()) or ()
    nombres = [dato.name if hasattr(dato, "name") else dato[0] for dato in descripcion]
    return dict(zip(nombres, fila))


def _filas_cursor(cur: Any) -> list[dict[str, Any]]:
    fetchall = getattr(cur, "fetchall", None)
    filas = fetchall() if callable(fetchall) else []
    if not filas:
        return []
    if hasattr(filas[0], "keys"):
        return [dict(fila) for fila in filas]
    descripcion = getattr(cur, "description", ()) or ()
    nombres = [dato.name if hasattr(dato, "name") else dato[0] for dato in descripcion]
    return [dict(zip(nombres, fila)) for fila in filas]


class RepositorioNeuroCNTMemoria:
    """Doble en memoria fiel del repositorio; nunca abre red ni base.

    Modela la cola con token rotativo, lease, intentos finitos, cierre de
    llamadas abiertas del intento perdido, reutilización de fases confirmadas y
    derivación del estado terminal desde las filas guardadas.
    """

    def __init__(
        self, *, lease_s: float = LEASE_S_DEFECTO,
        ahora: Callable[[], datetime] | None = None,
    ) -> None:
        self.lease_s = lease_s
        self._ahora = ahora or (lambda: datetime.now(timezone.utc))
        self._lock = threading.Lock()
        self.ejecuciones: dict[str, dict[str, Any]] = {}
        self._por_clave: dict[str, str] = {}
        self.extracciones: dict[str, dict[str, Any]] = {}
        self.evidencias_extraccion: dict[str, list[tuple[str, int]]] = {}
        self.hechos: dict[str, list[dict[str, Any]]] = {}
        self.consultas: dict[str, dict[str, Any]] = {}
        self.evaluaciones: dict[str, dict[str, Any]] = {}
        self.clasificaciones: list[dict[str, Any]] = []
        self.modelos: dict[str, dict[str, Any]] = {}
        self._catalogo_percepcion: list[dict[str, Any]] = []
        self._catalogo_habilitado: list[dict[str, Any]] = []
        self._fuentes: list[dict[str, Any]] = []
        self._evidencias: list[dict[str, Any]] = []
        self._vehiculo: dict[str, Any] | None = None
        self._contexto: dict[str, Any] = {
            "disponible": False, "ciudad_id": None, "fecha_hora_local": None,
        }
        self._relato: dict[str, Any] = {"texto": None, "aviso_version": None}

    # --- utilidades de fixture ---------------------------------------------
    def sembrar_modelo(
        self, clave: str, *, tipo: str, prompt_version: str, activo: bool = True,
    ) -> str:
        modelo_id = str(uuid4())
        self.modelos[clave] = {
            "id": modelo_id, "clave": clave, "tipo": tipo,
            "prompt_version": prompt_version, "activo": activo,
        }
        return modelo_id

    def sembrar_catalogo_percepcion(self, filas: Sequence[dict[str, Any]]) -> None:
        self._catalogo_percepcion = [dict(fila) for fila in filas]

    def sembrar_catalogo_habilitado(self, filas: Sequence[dict[str, Any]]) -> None:
        self._catalogo_habilitado = [dict(fila) for fila in filas]

    def sembrar_fuentes(self, fuentes: Sequence[dict[str, Any]]) -> None:
        self._fuentes = [dict(fuente) for fuente in fuentes]

    def sembrar_evidencias(self, evidencias: Sequence[dict[str, Any]]) -> None:
        self._evidencias = [dict(evidencia) for evidencia in evidencias]

    def sembrar_vehiculo(self, vehiculo: dict[str, Any] | None) -> None:
        self._vehiculo = None if vehiculo is None else dict(vehiculo)

    def sembrar_contexto(self, contexto: dict[str, Any]) -> None:
        self._contexto = dict(contexto)

    def sembrar_relato(self, texto: str | None, aviso_version: str | None) -> None:
        self._relato = {"texto": texto, "aviso_version": aviso_version}

    def sembrar_consulta(
        self, *, ejecucion_id: str, fuente_id: str, estado: str = "completada",
        resultados: Sequence[dict[str, Any]] = (), paso_clave: str = "principal",
        error_codigo: str | None = None,
    ) -> str:
        """Cierra una consulta ya registrada (fixtures y dobles de la operación)."""
        consulta_id = str(uuid4())
        self.consultas[consulta_id] = {
            "id": consulta_id, "ejecucion_id": ejecucion_id, "fuente_id": fuente_id,
            "paso_clave": paso_clave, "estado": estado,
            "error_codigo": error_codigo,
            "resultados": [dict(resultado) for resultado in resultados],
            "creado_en": self._ahora(), "finalizado_en": self._ahora(),
        }
        return consulta_id

    # --- cola ---------------------------------------------------------------
    def registrar(
        self, *, analisis_id: str, reporte_id: str, idempotency_key: str,
        version: int = 1, max_intentos: int = MAX_INTENTOS_DEFECTO,
    ) -> str:
        with self._lock:
            existente = self._por_clave.get(idempotency_key)
            if existente is not None:
                fila = self.ejecuciones[existente]
                # max_intentos es presupuesto, no identidad: se conserva el primero.
                if (fila["analisis_id"], fila["reporte_id"], fila["version"]) != (
                        analisis_id, reporte_id, version):
                    raise ErrorClasificado("neurocnt_idempotencia_conflicto", "persistencia", False)
                return existente
            ejecucion_id = str(uuid4())
            self.ejecuciones[ejecucion_id] = {
                "id": ejecucion_id, "analisis_id": analisis_id, "reporte_id": reporte_id,
                "version": version, "max_intentos": int(max_intentos), "estado": "pendiente",
                "intento": 0, "worker_id": None, "token": None,
                "latido_en": None, "finalizado_en": None, "error_codigo": None,
                "capacidades_omitidas": [], "resultado_canonico": None,
                "creado_en": self._ahora(),
            }
            self._por_clave[idempotency_key] = ejecucion_id
            return ejecucion_id

    def _tomable(self, fila: dict[str, Any], limite: datetime) -> bool:
        return fila["estado"] in ("pendiente", "fallida_reintentable") or (
            fila["estado"] == "en_proceso" and fila["latido_en"] is not None
            and fila["latido_en"] < limite)

    def _reclamar(self, fila: dict[str, Any], worker_id: str) -> dict[str, Any] | None:
        """Semántica común de la toma; `None` si agotó intentos (queda definitiva)."""
        if fila["estado"] == "en_proceso":
            self._cerrar_llamadas_abiertas(fila["id"])
        if fila["intento"] >= fila["max_intentos"]:
            fila["estado"] = "fallida_definitiva"
            fila["finalizado_en"] = self._ahora()
            fila["error_codigo"] = "intentos_agotados"
            fila["token"] = None
            return None
        fila["estado"] = "en_proceso"
        fila["intento"] += 1
        fila["worker_id"] = worker_id
        fila["token"] = str(uuid4())
        fila["latido_en"] = self._ahora()
        fila["finalizado_en"] = None
        fila["error_codigo"] = None
        return dict(fila)

    def tomar(self, worker_id: str) -> dict[str, Any] | None:
        """Toma global (`tomar_neurocnt`): el trabajo tomable más antiguo."""
        with self._lock:
            limite = self._ahora() - timedelta(seconds=self.lease_s)
            candidatas = [
                fila for fila in self.ejecuciones.values() if self._tomable(fila, limite)
            ]
            for fila in sorted(candidatas, key=lambda item: item["creado_en"]):
                tomada = self._reclamar(fila, worker_id)
                if tomada is not None:
                    return tomada
            return None

    def tomar_de(self, worker_id: str, ejecucion_id: str) -> dict[str, Any] | None:
        """Toma por id (`tomar_neurocnt_de`): solo esa ejecución, o `None`."""
        if not worker_id or len(worker_id) > 120:
            raise ErrorClasificado("neurocnt_worker_invalido", "persistencia", False)
        with self._lock:
            fila = self.ejecuciones.get(str(ejecucion_id))
            limite = self._ahora() - timedelta(seconds=self.lease_s)
            if fila is None or not self._tomable(fila, limite):
                return None
            return self._reclamar(fila, worker_id)

    def ejecucion(self, ejecucion_id: str) -> dict[str, Any] | None:
        with self._lock:
            fila = self.ejecuciones.get(str(ejecucion_id))
            if fila is None:
                return None
            return {
                clave: fila[clave] for clave in (
                    "id", "analisis_id", "reporte_id", "estado", "error_codigo",
                    "intento", "max_intentos")
            }

    def _cerrar_llamadas_abiertas(self, ejecucion_id: str) -> None:
        for extraccion in self.extracciones.values():
            if extraccion["ejecucion_id"] == ejecucion_id and extraccion["estado"] == "en_proceso":
                extraccion["estado"] = "fallida"
                extraccion["finalizado_en"] = self._ahora()
        for consulta in self.consultas.values():
            if consulta["ejecucion_id"] == ejecucion_id and consulta["estado"] == "en_proceso":
                consulta["estado"] = "fallida"
                consulta["error_codigo"] = "lease_expirado"
                consulta["finalizado_en"] = self._ahora()
        for evaluacion in self.evaluaciones.values():
            if evaluacion["ejecucion_id"] == ejecucion_id and evaluacion["estado"] == "en_proceso":
                evaluacion["estado"] = "fallida"
                evaluacion["respuesta_canonica"] = {
                    "schema_version": "neurocnt_resultado_normativo.v1",
                    "estado": "fallida", "candidatas": [], "omisiones": [],
                }
                evaluacion["finalizado_en"] = self._ahora()

    def latir(self, ejecucion_id: str, token: str) -> None:
        with self._lock:
            self._exigir_posesion(ejecucion_id, token)
            self.ejecuciones[ejecucion_id]["latido_en"] = self._ahora()

    def finalizar(
        self, ejecucion_id: str, token: str, estado: str,
        error_codigo: str | None = None,
        omisiones: Sequence[dict[str, str]] = (),
    ) -> None:
        with self._lock:
            self._exigir_posesion(ejecucion_id, token)
            if estado not in ("completada", "completada_con_omisiones",
                              "fallida_reintentable", "fallida_definitiva"):
                raise ErrorClasificado("neurocnt_estado_final_invalido", "persistencia", False)
            omitidas = [dict(omision) for omision in omisiones]
            if (estado == "completada" and omitidas) or (
                    estado == "completada_con_omisiones" and not omitidas):
                raise ErrorClasificado("neurocnt_omisiones_estado", "persistencia", False)
            abiertas = self._llamadas_en_proceso(ejecucion_id)
            if abiertas:
                raise ErrorClasificado("neurocnt_llamadas_pendientes", "persistencia", False)
            if estado == "completada" and not any(
                    evaluacion["estado"] in ("con_candidatas", "sin_coincidencias")
                    for evaluacion in self.evaluaciones.values()
                    if evaluacion["ejecucion_id"] == ejecucion_id):
                raise ErrorClasificado("neurocnt_sin_evaluacion", "persistencia", False)
            fila = self.ejecuciones[ejecucion_id]
            if estado == "fallida_reintentable" and fila["intento"] >= fila["max_intentos"]:
                estado = "fallida_definitiva"
            fila["estado"] = estado
            fila["finalizado_en"] = self._ahora()
            fila["error_codigo"] = error_codigo
            fila["token"] = None
            fila["capacidades_omitidas"] = omitidas
            if estado in ("completada", "completada_con_omisiones"):
                fila["resultado_canonico"] = {
                    "schema_version": "neurocnt_completado.v1",
                    "ejecucion_id": ejecucion_id,
                    "analisis_id": fila["analisis_id"],
                    "estado": estado,
                    "clasificaciones_ids": [
                        candidata["id"] for candidata in self.clasificaciones
                        if candidata["ejecucion_id"] == ejecucion_id
                    ],
                    "capacidades_omitidas": omitidas,
                }

    def _llamadas_en_proceso(self, ejecucion_id: str) -> list[str]:
        abiertas: list[str] = []
        abiertas += [clave for clave, valor in self.extracciones.items()
                     if valor["ejecucion_id"] == ejecucion_id and valor["estado"] == "en_proceso"]
        abiertas += [clave for clave, valor in self.consultas.items()
                     if valor["ejecucion_id"] == ejecucion_id and valor["estado"] == "en_proceso"]
        abiertas += [clave for clave, valor in self.evaluaciones.items()
                     if valor["ejecucion_id"] == ejecucion_id and valor["estado"] == "en_proceso"]
        return abiertas

    def _exigir_posesion(self, ejecucion_id: str, token: str) -> None:
        fila = self.ejecuciones.get(ejecucion_id)
        limite = self._ahora() - timedelta(seconds=self.lease_s)
        if (fila is None or fila["estado"] != "en_proceso"
                or fila["token"] != str(token)
                or fila["latido_en"] is None or fila["latido_en"] < limite):
            raise PosesionPerdida()

    # --- lecturas canónicas -------------------------------------------------
    def identidad_modelo(self, clave: str) -> dict[str, Any] | None:
        fila = self.modelos.get(clave)
        return None if fila is None else dict(fila)

    def catalogo_percepcion(self, *, version: int = 1) -> list[dict[str, Any]]:
        return [dict(fila) for fila in self._catalogo_percepcion if fila.get("version") == version]

    def catalogo_habilitado(self) -> list[dict[str, Any]]:
        return [dict(fila) for fila in self._catalogo_habilitado]

    def fuentes_habilitadas(
        self, jurisdiccion: str | None, fecha: str | None,
        incluir_simuladas: bool,
    ) -> list[dict[str, Any]]:
        habilitadas = []
        for fuente in self._fuentes:
            if not fuente.get("activa") or not fuente.get("verificada"):
                continue
            if fuente.get("simulada") and not incluir_simuladas:
                continue
            jurisdiccion_fuente = fuente.get("jurisdiccion")
            if jurisdiccion_fuente is not None and jurisdiccion is not None \
                    and jurisdiccion_fuente != jurisdiccion:
                continue
            habilitadas.append(dict(fuente))
        return sorted(habilitadas, key=lambda fila: str(fila["id"]))

    def evidencias_procesables(self, reporte_id: str) -> list[dict[str, Any]]:
        return [
            dict(evidencia) for evidencia in self._evidencias
            if evidencia.get("reporte_id") == reporte_id
            and evidencia.get("tipo") == "redactada"
            and evidencia.get("purgado_en") is None
            and evidencia.get("integridad_verificada_en") is not None
            and int(evidencia.get("ancho_px", 0)) > 0
            and int(evidencia.get("alto_px", 0)) > 0
            and evidencia.get("modelo_id") is not None
        ]

    def vehiculo_objetivo(self, reporte_id: str) -> dict[str, Any] | None:
        return None if self._vehiculo is None else dict(self._vehiculo)

    def contexto_canonico(self, reporte_id: str) -> dict[str, Any]:
        return dict(self._contexto)

    def relato_autorizado(self, reporte_id: str) -> dict[str, Any]:
        return dict(self._relato)

    def sembrar_casos_referencia(
        self, *, configuracion: dict[str, Any] | BaseException | None = None,
        casos: dict[str, Any] | BaseException | None = None,
    ) -> None:
        """Interruptor y patrones del equipo; una excepción sembrada se lanza al leer."""
        self._casos_configuracion = configuracion
        self._casos_parecidos = casos
        self.lecturas_casos: list[tuple[str, str]] = []

    def casos_referencia_configuracion(self) -> dict[str, Any] | None:
        valor = getattr(self, "_casos_configuracion", None)
        if isinstance(valor, BaseException):
            raise valor
        return None if valor is None else json.loads(json.dumps(valor))

    def casos_parecidos(self, reporte_id: str, analisis_id: str) -> dict[str, Any] | None:
        lecturas = getattr(self, "lecturas_casos", None)
        if lecturas is not None:
            lecturas.append((reporte_id, analisis_id))
        valor = getattr(self, "_casos_parecidos", None)
        if isinstance(valor, BaseException):
            raise valor
        return None if valor is None else json.loads(json.dumps(valor))

    def extraccion_confirmada(
        self, ejecucion_id: str, *, paso_clave: str = "principal",
    ) -> dict[str, Any] | None:
        validas = [
            extraccion for extraccion in self.extracciones.values()
            if extraccion["ejecucion_id"] == ejecucion_id
            and extraccion["paso_clave"] == paso_clave and extraccion["estado"] == "valida"
        ]
        if not validas:
            return None
        extraccion = sorted(validas, key=lambda fila: fila["creado_en"])[-1]
        return {
            "extraccion_id": extraccion["id"],
            "entrada_canonica": extraccion["entrada_canonica"],
            "respuesta_canonica": extraccion["respuesta_canonica"],
        }

    def hechos_de_ejecucion(
        self, ejecucion_id: str, *, paso_clave: str = "principal",
    ) -> list[dict[str, Any]]:
        validas = [
            extraccion for extraccion in self.extracciones.values()
            if extraccion["ejecucion_id"] == ejecucion_id
            and extraccion["paso_clave"] == paso_clave and extraccion["estado"] == "valida"
        ]
        if not validas:
            return []
        extraccion = sorted(validas, key=lambda fila: fila["creado_en"])[-1]
        return [
            {clave: hecho[clave] for clave in (
                "hecho_id", "clave", "catalogo_version", "valor", "indeterminado", "confianza")}
            for hecho in sorted(self.hechos.get(extraccion["id"], []),
                                key=lambda fila: fila["orden"])
        ]

    def consultas_confirmadas(
        self, ejecucion_id: str, *, paso_clave: str = "principal",
    ) -> list[dict[str, Any]]:
        confirmadas = [
            consulta for consulta in self.consultas.values()
            if consulta["ejecucion_id"] == ejecucion_id
            and consulta["paso_clave"] == paso_clave
            and consulta["estado"] in ("completada", "sin_resultados")
        ]
        return [
            {
                "consulta_id": consulta["id"], "fuente_id": consulta["fuente_id"],
                "estado": consulta["estado"],
                "resultados": [dict(resultado) for resultado in consulta["resultados"]],
            }
            for consulta in sorted(confirmadas, key=lambda fila: (fila["creado_en"], fila["id"]))
        ]

    def consulta(self, consulta_id: str) -> dict[str, Any] | None:
        fila = self.consultas.get(consulta_id)
        if fila is None:
            return None
        return {
            "consulta_id": consulta_id, "fuente_id": fila["fuente_id"],
            "estado": fila["estado"], "error_codigo": fila["error_codigo"],
        }

    def evaluacion_confirmada(
        self, ejecucion_id: str, *, paso_clave: str = "principal",
    ) -> dict[str, Any] | None:
        confirmadas = [
            evaluacion for evaluacion in self.evaluaciones.values()
            if evaluacion["ejecucion_id"] == ejecucion_id
            and evaluacion["paso_clave"] == paso_clave
            and evaluacion["estado"] in ("con_candidatas", "sin_coincidencias", "datos_insuficientes")
        ]
        if not confirmadas:
            return None
        evaluacion = sorted(confirmadas, key=lambda fila: fila["creado_en"])[-1]
        return {
            "evaluacion_id": evaluacion["id"], "estado": evaluacion["estado"],
            "respuesta_canonica": evaluacion["respuesta_canonica"],
        }

    # --- fases --------------------------------------------------------------
    def abrir_extraccion(
        self, *, extraccion_id: str, ejecucion_id: str, token: str,
        modelo_id: str, prompt_version: str, schema_version: str,
        entrada_canonica: dict[str, Any], paso_clave: str = "principal",
    ) -> None:
        with self._lock:
            self._exigir_posesion(ejecucion_id, token)
            if any(extraccion["ejecucion_id"] == ejecucion_id
                   and extraccion["paso_clave"] == paso_clave
                   and extraccion["estado"] == "valida"
                   for extraccion in self.extracciones.values()):
                raise ErrorClasificado("neurocnt_paso_ya_confirmado", "persistencia", False)
            self.extracciones[extraccion_id] = {
                "id": extraccion_id, "ejecucion_id": ejecucion_id,
                "paso_clave": paso_clave, "estado": "en_proceso",
                "entrada_canonica": dict(entrada_canonica), "respuesta_canonica": None,
                "creado_en": self._ahora(), "finalizado_en": None,
            }

    def cerrar_extraccion(
        self, *, extraccion_id: str, token: str, estado: str,
        respuesta_canonica: dict[str, Any] | None = None,
        evidencias: Sequence[tuple[str, int]] = (),
        hechos: Sequence[dict[str, Any]] = (),
        traza_id: str | None = None, tokens_entrada: int | None = None,
        tokens_salida: int | None = None, costo_usd: float | None = None,
    ) -> None:
        with self._lock:
            extraccion = self.extracciones[extraccion_id]
            self._exigir_posesion(extraccion["ejecucion_id"], token)
            self.evidencias_extraccion[extraccion_id] = [(str(eid), int(orden))
                                                         for eid, orden in evidencias]
            guardados = []
            for orden, hecho in enumerate(hechos, 1):
                guardados.append({
                    "hecho_id": str(uuid4()), "clave": hecho["clave"],
                    "catalogo_version": int(hecho["catalogo_version"]),
                    "valor": hecho.get("valor"),
                    "indeterminado": bool(hecho.get("indeterminado")),
                    "confianza": float(hecho["confianza"]), "orden": orden,
                })
            self.hechos[extraccion_id] = guardados
            extraccion["estado"] = estado
            extraccion["respuesta_canonica"] = (
                None if respuesta_canonica is None else dict(respuesta_canonica)
            )
            extraccion["finalizado_en"] = self._ahora()

    def abrir_evaluacion(
        self, *, evaluacion_id: str, ejecucion_id: str, token: str,
        modelo_id: str, prompt_version: str, schema_version: str,
        entrada_canonica: dict[str, Any], paso_clave: str = "principal",
    ) -> None:
        with self._lock:
            self._exigir_posesion(ejecucion_id, token)
            if any(evaluacion["ejecucion_id"] == ejecucion_id
                   and evaluacion["paso_clave"] == paso_clave
                   and evaluacion["estado"] in ("con_candidatas", "sin_coincidencias",
                                                "datos_insuficientes")
                   for evaluacion in self.evaluaciones.values()):
                raise ErrorClasificado("neurocnt_paso_ya_confirmado", "persistencia", False)
            self.evaluaciones[evaluacion_id] = {
                "id": evaluacion_id, "ejecucion_id": ejecucion_id,
                "modelo_id": modelo_id, "prompt_version": prompt_version,
                "schema_version": schema_version,
                "paso_clave": paso_clave, "estado": "en_proceso",
                "entrada_canonica": dict(entrada_canonica), "respuesta_canonica": None,
                "hechos_ids": [], "consultas_ids": [],
                "creado_en": self._ahora(), "finalizado_en": None,
            }

    def cerrar_evaluacion(
        self, *, evaluacion_id: str, token: str, estado: str,
        respuesta_canonica: dict[str, Any],
        analisis_id: str, reporte_id: str, ejecucion_id: str,
        hechos_ids: Sequence[str] = (), consultas_ids: Sequence[str] = (),
        candidatas: Sequence[dict[str, Any]] = (),
        traza_id: str | None = None, tokens_entrada: int | None = None,
        tokens_salida: int | None = None, costo_usd: float | None = None,
    ) -> list[str]:
        with self._lock:
            evaluacion = self.evaluaciones[evaluacion_id]
            self._exigir_posesion(ejecucion_id, token)
            evaluacion["hechos_ids"] = [str(hid) for hid in hechos_ids]
            evaluacion["consultas_ids"] = [str(cid) for cid in consultas_ids]
            ids: list[str] = []
            for candidata in candidatas:
                clasificacion_id = str(uuid4())
                self.clasificaciones.append({
                    "id": clasificacion_id, "ejecucion_id": ejecucion_id,
                    "prompt_version": evaluacion.get("prompt_version"),
                    "analisis_id": analisis_id, "reporte_id": reporte_id,
                    "codigo": candidata["codigo"], "literal": candidata.get("literal"),
                    "confianza": float(candidata["confianza"]),
                    "explicacion": candidata["explicacion"],
                    "hechos_ids": list(candidata.get("hechos_ids") or []),
                    "soportes": [dict(soporte) for soporte in candidata.get("soportes_normativos") or []],
                })
                ids.append(clasificacion_id)
            evaluacion["estado"] = estado
            evaluacion["respuesta_canonica"] = dict(respuesta_canonica)
            evaluacion["traza_id"] = traza_id
            evaluacion["tokens_entrada"] = tokens_entrada
            evaluacion["tokens_salida"] = tokens_salida
            evaluacion["costo_usd"] = costo_usd
            evaluacion["finalizado_en"] = self._ahora()
            return ids

    def cerrar_consultas_abiertas(
        self, ejecucion_id: str, token: str, *,
        error_codigo: str = "neurocnt_worker_fase_fallida",
    ) -> None:
        with self._lock:
            self._exigir_posesion(ejecucion_id, token)
            for consulta in self.consultas.values():
                if consulta["ejecucion_id"] == ejecucion_id and consulta["estado"] == "en_proceso":
                    consulta["estado"] = "fallida"
                    consulta["error_codigo"] = error_codigo
                    consulta["finalizado_en"] = self._ahora()


__all__ = [
    "CODIGO_POSESION_INVALIDA",
    "MAX_INTENTOS_DEFECTO",
    "PosesionPerdida",
    "RepositorioNeuroCNT",
    "RepositorioNeuroCNTMemoria",
    "RepositorioNeuroCNTPostgres",
]
