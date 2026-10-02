"""PostgREST con el JWT del usuario reenviado (puerto `RepositorioUsuario`): la RLS y las funciones INVOKER deciden.

`POST /rest/v1/rpc/crear_reporte` y `POST /rest/v1/rpc/registrar_acceso_evidencia` con `apikey` anon y
`Authorization: Bearer <jwt del usuario>`. Los errores de la base llegan como `{code, message, details, hint}`: el
`code` es el SQLSTATE y `details` el DETAIL de PL/pgSQL [No verificado: PostgREST publica el DETAIL en `details`;
se leen también `detail` y `hint`]. `limite_ingesta` (P0001) conserva `{eje, ventana_minutos, maximo}` para
`Retry-After`. Un JWT rechazado por PostgREST (401, `PGRST30x`) es `token_invalido`.

`rol_de` lee `GET /rest/v1/perfiles?select=rol&id=eq.<sub>` con el mismo JWT (política `perfiles_select_propio`): el rol
de negocio lo decide la base, nunca un claim. Cualquier fallo devuelve `None` (el asistente responde como público).
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from uuid import UUID

import httpx
from pydantic import ValidationError

from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_dominio.modelos import (
    AccesoEvidencia,
    AccesoFotograma,
    AccesoVideoTemporal,
    ExpedienteFicha,
    ReporteCreadoV1,
    SolicitudVideoTemporal,
    VehiculoObjetivo,
    instante,
)

from qtpillo_adaptadores.traduccion import (
    LISTA_ACCESO_EVIDENCIA,
    LISTA_CREAR_REPORTE,
    LISTA_VIDEO_TEMPORAL,
    ListaBlanca,
    traducir,
)

TIMEOUT = httpx.Timeout(20.0, connect=5.0)
TIMEOUT_ROL = httpx.Timeout(5.0, connect=3.0)
ROLES_PERFIL = frozenset({"ciudadano", "validador", "administrador"})
ACEPTA_OBJETO = "application/vnd.pgrst.object+json"


COLUMNAS_OBJETIVO = (
    "placa,placa_legible,tipo_vehiculo,color,marca,runt_snapshot,"
    "color_obs,color_obs_conf,marca_obs,marca_obs_conf,clase_obs,clase_obs_conf"
)


def _json(respuesta: httpx.Response) -> object:
    try:
        return respuesta.json()
    except ValueError:
        return None


def _texto(valor: object) -> str | None:
    return valor if isinstance(valor, str) and valor.strip() else None


def _confianza(valor: object) -> float | None:
    if isinstance(valor, bool) or not isinstance(valor, (int, float, str)):
        return None
    try:
        numero = float(valor)
    except ValueError:
        return None
    return numero if 0.0 <= numero <= 1.0 else None


def _vehiculo_objetivo(fila: Mapping[str, object]) -> VehiculoObjetivo:
    snapshot = fila.get("runt_snapshot")
    return VehiculoObjetivo(
        placa=_texto(fila.get("placa")),
        placa_legible=fila.get("placa_legible") is not False,
        tipo_vehiculo=_texto(fila.get("tipo_vehiculo")),
        color=_texto(fila.get("color")),
        marca=_texto(fila.get("marca")),
        runt_snapshot=snapshot if isinstance(snapshot, Mapping) else None,
        color_observado=_texto(fila.get("color_obs")),
        color_observado_confianza=_confianza(fila.get("color_obs_conf")),
        marca_observada=_texto(fila.get("marca_obs")),
        marca_observada_confianza=_confianza(fila.get("marca_obs_conf")),
        clase_observada=_texto(fila.get("clase_obs")),
        clase_observada_confianza=_confianza(fila.get("clase_obs_conf")),
    )


class RepositorioPostgrest:
    def __init__(self, supabase_url: str, anon_key: str, cliente: httpx.Client | None = None) -> None:
        self._url = supabase_url.rstrip("/")
        self._anon = anon_key
        self._cliente = cliente or httpx.Client(timeout=TIMEOUT)

    def _rpc(self, usuario: Usuario, funcion: str, argumentos: Mapping[str, object], *, lista: ListaBlanca, code_duplicado: str) -> Mapping[str, object]:
        try:
            respuesta = self._cliente.post(
                f"{self._url}/rest/v1/rpc/{funcion}",
                content=json.dumps(argumentos, ensure_ascii=False, default=str).encode("utf-8"),
                headers={
                    "apikey": self._anon,
                    "Authorization": f"Bearer {usuario.jwt}",
                    "Content-Type": "application/json",
                    "Accept": ACEPTA_OBJETO,
                },
                timeout=TIMEOUT,
            )
        except httpx.HTTPError as exc:
            raise ErrorDominio("base_datos_no_disponible", "dependencia") from exc
        datos = _json(respuesta)
        if respuesta.status_code >= 400:
            raise self._error(respuesta.status_code, datos, lista=lista, code_duplicado=code_duplicado)
        if isinstance(datos, list):
            datos = datos[0] if len(datos) == 1 else None
        if not isinstance(datos, Mapping):
            raise ErrorDominio("respuesta_invalida", "dependencia")
        return datos

    @staticmethod
    def _error(status: int, datos: object, *, lista: ListaBlanca, code_duplicado: str) -> ErrorDominio:
        cuerpo: Mapping[str, object] = datos if isinstance(datos, Mapping) else {}
        code = str(cuerpo.get("code") or "")
        if status == 401 or code.startswith("PGRST30"):
            return ErrorDominio("token_invalido", "no_autenticado")
        detalle = cuerpo.get("details")
        if detalle is None:
            detalle = cuerpo.get("detail", cuerpo.get("hint"))
        return traducir(
            sqlstate=code or None,
            mensaje=str(cuerpo.get("message") or ""),
            detalle=detalle,
            lista=lista,
            code_duplicado=code_duplicado,
        )

    def crear_reporte(self, usuario: Usuario, argumentos: Mapping[str, object]) -> ReporteCreadoV1:
        fila = self._rpc(usuario, "crear_reporte", argumentos, lista=LISTA_CREAR_REPORTE, code_duplicado="reporte_ya_recibido")
        try:
            return ReporteCreadoV1.model_validate(dict(fila))
        except ValidationError as exc:
            raise ErrorDominio("respuesta_invalida", "dependencia") from exc

    def crear_reporte_clip(self, usuario: Usuario, argumentos: Mapping[str, object]) -> tuple[ReporteCreadoV1, bool]:
        """`rpc/crear_reporte_clip`; `creado=False` cuando la base reconoció el mismo material (ya_recibido)."""
        fila = self._rpc(
            usuario, "crear_reporte_clip", argumentos, lista=LISTA_CREAR_REPORTE, code_duplicado="reporte_ya_recibido"
        )
        try:
            return ReporteCreadoV1.model_validate(dict(fila)), not bool(fila.get("ya_recibido"))
        except ValidationError as exc:
            raise ErrorDominio("respuesta_invalida", "dependencia") from exc

    def registrar_acceso_evidencia(self, usuario: Usuario, evidencia_id: UUID, motivo: str | None) -> AccesoEvidencia:
        fila = self._rpc(
            usuario,
            "registrar_acceso_evidencia",
            {"p_evidencia_id": str(evidencia_id), "p_motivo": motivo},
            lista=LISTA_ACCESO_EVIDENCIA,
            code_duplicado="conflicto",
        )
        bucket, ruta, ttl = fila.get("bucket"), fila.get("ruta_storage"), fila.get("ttl_segundos")
        if not isinstance(bucket, str) or not isinstance(ruta, str) or isinstance(ttl, bool) or not isinstance(ttl, int):
            raise ErrorDominio("respuesta_invalida", "dependencia")
        return AccesoEvidencia(bucket=bucket, ruta_storage=ruta, ttl_segundos=ttl)


    # ------------------------------------------------ secuencia y video temporal (CA-backoffice-visor-secuencia)

    def _get(self, usuario: Usuario, tabla: str, params: Mapping[str, object]) -> list[Mapping[str, object]]:
        """GET PostgREST con el JWT del usuario; un fallo de red/estado es `base_datos_no_disponible`."""
        try:
            respuesta = self._cliente.get(
                f"{self._url}/rest/v1/{tabla}",
                params={clave: str(valor) for clave, valor in params.items()},
                headers={
                    "apikey": self._anon,
                    "Authorization": f"Bearer {usuario.jwt}",
                    "Accept": "application/json",
                },
                timeout=TIMEOUT,
            )
        except httpx.HTTPError as exc:
            raise ErrorDominio("base_datos_no_disponible", "dependencia") from exc
        if respuesta.status_code >= 400:
            raise ErrorDominio("base_datos_no_disponible", "dependencia")
        datos = _json(respuesta)
        if not isinstance(datos, list):
            raise ErrorDominio("respuesta_invalida", "dependencia")
        return [f for f in datos if isinstance(f, Mapping)]

    def leer_secuencia_clip(self, usuario: Usuario, reporte_id: UUID) -> Mapping[str, object]:
        """Lee el clip y sus fotogramas anonimizados por `reporte_id` (RLS validador)."""
        filtro = {"reporte_id": f"eq.{reporte_id}", "select": "estado,duracion_s"}
        clips = self._get(usuario, "reportes_clips", filtro)
        if not clips:
            return {"estado_clip": "no_encontrado", "duracion_s": 0.0, "fotogramas": []}
        clip = clips[0]
        fotos = self._get(
            usuario,
            "clips_fotogramas",
            {
                "reporte_id": f"eq.{reporte_id}",
                "select": "id,tipo,indice,ancho_px,alto_px",
                "order": "tipo,indice",
            },
        )
        return {
            "estado_clip": str(clip.get("estado") or "recibido"),
            "duracion_s": float(clip.get("duracion_s") or 0.0),
            "fotogramas": [
                {
                    "id": str(f.get("id")),
                    "tipo": str(f.get("tipo") or ""),
                    "indice": int(f.get("indice") or 0),
                    "ancho_px": int(f.get("ancho_px") or 0),
                    "alto_px": int(f.get("alto_px") or 0),
                }
                for f in fotos
            ],
        }

    def registrar_acceso_fotograma_clip(self, usuario: Usuario, fotograma_id: UUID) -> AccesoFotograma:
        fila = self._rpc(
            usuario,
            "registrar_acceso_fotograma_clip",
            {"p_fotograma_id": str(fotograma_id)},
            lista=LISTA_VIDEO_TEMPORAL,
            code_duplicado="conflicto",
        )
        bucket, ruta, ttl = fila.get("bucket"), fila.get("ruta_storage"), fila.get("ttl_segundos")
        if not isinstance(bucket, str) or not isinstance(ruta, str) or isinstance(ttl, bool) or not isinstance(ttl, int):
            raise ErrorDominio("respuesta_invalida", "dependencia")
        return AccesoFotograma(bucket=bucket, ruta_storage=ruta, ttl_segundos=ttl)

    def solicitar_video_temporal(self, usuario: Usuario, reporte_id: UUID) -> SolicitudVideoTemporal:
        fila = self._rpc(
            usuario,
            "solicitar_video_temporal",
            {"p_reporte_id": str(reporte_id)},
            lista=LISTA_VIDEO_TEMPORAL,
            code_duplicado="conflicto",
        )
        solicitud_id, estado, expira = fila.get("solicitud_id"), fila.get("estado"), fila.get("expira_en")
        if estado == "denegado":
            raise ErrorDominio("no_autorizado", "prohibido")
        if not isinstance(solicitud_id, str) or not isinstance(estado, str):
            raise ErrorDominio("respuesta_invalida", "dependencia")
        try:
            expira_en = None if expira is None else instante(str(expira))
        except ValueError as exc:
            raise ErrorDominio("respuesta_invalida", "dependencia") from exc
        return SolicitudVideoTemporal(
            solicitud_id=UUID(solicitud_id),
            estado=estado,
            expira_en=expira_en,
            reutilizada=bool(fila.get("reutilizada")),
        )

    def url_video_temporal(self, usuario: Usuario, solicitud_id: UUID) -> AccesoVideoTemporal:
        fila = self._rpc(
            usuario,
            "url_video_temporal",
            {"p_solicitud_id": str(solicitud_id)},
            lista=LISTA_VIDEO_TEMPORAL,
            code_duplicado="conflicto",
        )
        estado = fila.get("estado")
        if estado == "vencido":
            raise ErrorDominio("video_vencido", "no_encontrado")
        if estado != "listo":
            raise ErrorDominio("video_no_disponible", "no_encontrado")
        bucket, ruta, ttl, expira = (
            fila.get("bucket"),
            fila.get("ruta_storage"),
            fila.get("ttl_segundos"),
            fila.get("expira_en"),
        )
        if not isinstance(bucket, str) or not isinstance(ruta, str) or isinstance(ttl, bool) or not isinstance(ttl, int):
            raise ErrorDominio("respuesta_invalida", "dependencia")
        if not isinstance(expira, str):
            raise ErrorDominio("respuesta_invalida", "dependencia")
        try:
            expira_en = instante(expira)
        except ValueError as exc:
            raise ErrorDominio("respuesta_invalida", "dependencia") from exc
        return AccesoVideoTemporal(bucket=bucket, ruta_storage=ruta, ttl_segundos=ttl, expira_en=expira_en)

    def estado_video_temporal(
        self, usuario: Usuario, reporte_id: UUID, solicitud_id: UUID | None = None
    ) -> tuple[str, str, object | None]:
        params: dict[str, object] = {
            "select": "id,estado,expira_en",
            "reporte_id": f"eq.{reporte_id}",
            "order": "creado_en.desc",
            "limit": "1",
        }
        if solicitud_id is not None:
            params["id"] = f"eq.{solicitud_id}"
        filas = self._get(usuario, "clips_videos_temporales", params)
        if not filas:
            raise ErrorDominio("video_no_disponible", "no_encontrado")
        fila = filas[0]
        expira = fila.get("expira_en")
        try:
            expira_en = None if expira is None else instante(str(expira))
        except ValueError as exc:
            raise ErrorDominio("respuesta_invalida", "dependencia") from exc
        return str(fila.get("id")), str(fila.get("estado")), expira_en

    # ------------------------------------------------ ficha integrada (DA-96, puerto `LectorFicha`)

    def rol_perfil(self, usuario: Usuario) -> str | None:
        """Rol de `perfiles` con el JWT; `None` sin fila o con un rol fuera de `ROLES_PERFIL`. A diferencia de
        `rol_de`, un fallo de la base es `base_datos_no_disponible` (la ficha no confunde una caída con un 403)."""
        filas = self._get(usuario, "perfiles", {"select": "rol", "id": f"eq.{usuario.uid}"})
        rol = filas[0].get("rol") if len(filas) == 1 else None
        return rol if isinstance(rol, str) and rol in ROLES_PERFIL else None

    def expediente_ficha(self, usuario: Usuario, reporte_id: UUID) -> ExpedienteFicha | None:
        """Reporte (ciudad, tipo declarado) y su vehículo objetivo, leídos con el JWT; la ciudad, del catálogo público
        (un fallo ahí deja el nombre en null, nunca rompe la ficha)."""
        reportes = self._get(
            usuario, "reportes", {"select": "id,ciudad_id,tipo_vehiculo_declarado", "id": f"eq.{reporte_id}", "limit": "1"}
        )
        if not reportes:
            return None
        reporte = reportes[0]
        filas = self._get(
            usuario,
            "vehiculos_reporte",
            {
                "select": COLUMNAS_OBJETIVO,
                "reporte_id": f"eq.{reporte_id}",
                "es_objetivo": "is.true",
                "limit": "1",
            },
        )
        ciudad_id = reporte.get("ciudad_id") if isinstance(reporte.get("ciudad_id"), str) else None
        ciudad_nombre = None
        if ciudad_id:
            try:
                ciudades = self._get(usuario, "ciudades", {"select": "nombre", "codigo_dane": f"eq.{ciudad_id}", "limit": "1"})
                nombre = ciudades[0].get("nombre") if ciudades else None
                ciudad_nombre = nombre if isinstance(nombre, str) else None
            except ErrorDominio:
                ciudad_nombre = None
        declarado = reporte.get("tipo_vehiculo_declarado")
        return ExpedienteFicha(
            reporte_id=reporte_id,
            ciudad_codigo=ciudad_id,
            ciudad_nombre=ciudad_nombre,
            tipo_vehiculo_declarado=declarado if isinstance(declarado, str) else None,
            vehiculo=_vehiculo_objetivo(filas[0]) if filas else None,
        )

    def rol_de(self, usuario: Usuario) -> str | None:
        """Rol de `perfiles` para el propio usuario (RLS con su JWT); `None` ante cualquier fallo o sin fila."""
        try:
            respuesta = self._cliente.get(
                f"{self._url}/rest/v1/perfiles",
                params={"select": "rol", "id": f"eq.{usuario.uid}"},
                headers={"apikey": self._anon, "Authorization": f"Bearer {usuario.jwt}", "Accept": "application/json"},
                timeout=TIMEOUT_ROL,
            )
        except httpx.HTTPError:
            return None
        if respuesta.status_code != 200:
            return None
        datos = _json(respuesta)
        if not isinstance(datos, list) or len(datos) != 1 or not isinstance(datos[0], Mapping):
            return None
        rol = datos[0].get("rol")
        return rol if isinstance(rol, str) and rol in ROLES_PERFIL else None


__all__ = ["ACEPTA_OBJETO", "ROLES_PERFIL", "RepositorioPostgrest"]
