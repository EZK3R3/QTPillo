"""Fixture determinista del recorrido E2E aislado de NeuroCNT (CA-neurocnt-e2e).

Construye en runtime, con los mecanismos reales ya existentes, el expediente
completo de cada escenario: identidades, reporte, evidencias (original y derivada
redactada con su objeto en Storage), vehículo objetivo, fuente normativa simulada,
publicación del corpus de prueba por la vía humana auditada y el subtrabajo
registrado. No toca `seed.sql` ni migraciones: el fixture vive en el arnés.

Los UUID de cada escenario son deterministas (uuid5 sobre un espacio fijo), de
modo que una corrida es reproducible. La subida a Storage la hace el llamante con
`SupabaseStorage.subir_derivada` (service role solo para Storage; nunca contra
tablas).
"""

from __future__ import annotations

import base64
import hashlib
import json
from dataclasses import dataclass
from typing import Any
from uuid import UUID, uuid5

#: JPEG mínimo determinista (1x1). El transporte real resuelve estos bytes desde
#: Storage; el doble del VLM exige que su sha256 coincida con la huella congelada.
BINARIO_DERIVADA: bytes = base64.b64decode(
    "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a"
    "HBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAA"
    "AAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=="
)
HUELLA_DERIVADA: str = hashlib.sha256(BINARIO_DERIVADA).hexdigest()
#: Huella del original (no se procesa; solo satisface el CHECK de formato hex).
HUELLA_ORIGINAL: str = hashlib.sha256(b"neurocnt-e2e-original").hexdigest()
ANCHO_DERIVADA = 1
ALTO_DERIVADA = 1
MIME_DERIVADA = "image/jpeg"

BUCKET_DERIVADAS = "evidencias-derivadas"
BUCKET_ORIGINALES = "evidencias-originales"

CLAVE_MODELO_REDACCION = "redaccion-egoblur-gen2"
CLAVE_MODELO_VLM = "neurocnt-vlm-innti-dev"
CLAVE_MODELO_EVALUADOR = "neurocnt-evaluador-innti-dev"
CLAVES_MODELOS = (CLAVE_MODELO_REDACCION, CLAVE_MODELO_VLM, CLAVE_MODELO_EVALUADOR)

CORPUS_INFRACCION = "C.24"
CORPUS_LITERAL = "e"

FUENTE_DOMINIO = "normativa-e2e.test"
FUENTE_URL_BASE = f"https://{FUENTE_DOMINIO}/ley"
FUENTE_TITULO = "Fuente normativa simulada del arnés E2E"
FUENTE_REFERENCIA = "Referencia de prueba del arnés E2E"
FUENTE_TIPO = "ley"

VEHICULO_PLACA = "ABC123"
#: El enum de BD `public.tipo_vehiculo` (carro|moto|taxi|bus|camion|bicicleta|otro) no
#: coincide con el enum del contrato `neurocnt_caso_clasificacion.v1` para
#: `vehiculo.tipo` (motocicleta|automovil|camion|bus|bicicleta|otro), y la
#: proyección protegida `vehiculo_objetivo` no traduce. El fixture usa el valor
#: `otro`, presente en ambos vocabularios, para que la capacidad
#: `restriccion_por_placa` sea evaluable. La incompatibilidad queda declarada como
#: hallazgo del arnés (un reporte real con `moto`/`carro` falla el contrato).
VEHICULO_TIPO = "otro"
VEHICULO_BBOX = [0.1, 0.1, 0.2, 0.2]
VEHICULO_PLACA_CONFIANZA = 0.9
#: Coordenada dentro de una ciudad activa con polígono (Medellín). El trigger de
#: geofence de `reportes` asigna la ciudad activa y `contexto_canonico` queda
#: disponible (Bogotá no está activa ni tiene polígono sembrado).
UBICACION_LON = -75.58
UBICACION_LAT = 6.24

#: Espacio de nombres fijo: los UUID de cada escenario son reproducibles.
_ESPACIO = UUID("6f2a5c1e-9b3d-4f7a-8c21-5e0d7a4b6c33")

#: Escenarios del arnés. El orden de ejecución (la fuente caída al final) lo fija
#: el CLI; aquí solo se enumeran.
ESCENARIOS = ("feliz", "vacio", "fuente_caida", "muerte")

#: Fecha local del reporte y vigencia de la fuente por escenario. Los escenarios
#: comparten la base, y `fuentes_normativas_habilitadas` selecciona por jurisdicción
#: y vigencia: dar a cada escenario una fecha y una vigencia propias aísla su fuente
#: sin limpiar la base entre escenarios.
FECHAS_ESCENARIO: dict[str, str] = {
    "feliz": "2026-09-23",
    "vacio": "2026-09-24",
    "muerte": "2026-09-25",
    "fuente_caida": "2026-09-26",
}


class ErrorE2E(RuntimeError):
    """Error del arnés con código estable y sin contenido sensible."""

    def __init__(self, codigo: str) -> None:
        self.codigo = codigo
        super().__init__(codigo)


class BaseNoLimpia(ErrorE2E):
    """La base local ya tiene filas del fixture: hay que rehacerla antes de correr."""

    def __init__(self) -> None:
        super().__init__("neurocnt_e2e_base_no_limpia")


@dataclass(frozen=True, slots=True)
class DatosE2E:
    """Identidad determinista del fixture de un escenario."""

    escenario: str
    autor_id: str
    admin_id: str
    reporte_id: str
    evidencia_original_id: str
    evidencia_redactada_id: str
    vehiculo_id: str
    fuente_id: str
    analisis_id: str
    clave_ejecucion: str
    fecha: str
    ruta_original: str
    ruta_derivada: str
    email_autor: str
    email_admin: str


def _id(escenario: str, nombre: str) -> str:
    return str(uuid5(_ESPACIO, f"{escenario}:{nombre}"))


def datos_para(escenario: str) -> DatosE2E:
    """Datos deterministas del escenario; nunca reutiliza UUID entre escenarios."""
    if escenario not in ESCENARIOS:
        raise ValueError(f"escenario desconocido: {escenario!r}")
    autor = _id(escenario, "autor")
    reporte = _id(escenario, "reporte")
    evidencia = _id(escenario, "evidencia_redactada")
    original = _id(escenario, "evidencia_original")
    analisis = _id(escenario, "analisis")
    return DatosE2E(
        escenario=escenario,
        autor_id=autor,
        admin_id=_id(escenario, "admin"),
        reporte_id=reporte,
        evidencia_original_id=original,
        evidencia_redactada_id=evidencia,
        vehiculo_id=_id(escenario, "vehiculo"),
        fuente_id=_id(escenario, "fuente"),
        analisis_id=analisis,
        clave_ejecucion=f"neurocnt:{analisis}:v1",
        fecha=FECHAS_ESCENARIO[escenario],
        ruta_original=f"{autor}/{reporte}/{original}.jpg",
        ruta_derivada=f"{autor}/{reporte}/{evidencia}.jpg",
        email_autor=f"autor-{escenario}@e2e.test",
        email_admin=f"admin-{escenario}@e2e.test",
    )


# --- lectura de precondiciones ----------------------------------------------


def _leer_modelos(cur: Any) -> dict[str, str]:
    cur.execute(
        "select clave, id from public.modelos_ia where clave = any(%s)",
        (list(CLAVES_MODELOS),),
    )
    filas = {str(clave): str(ident) for clave, ident in cur.fetchall()}
    if set(filas) != set(CLAVES_MODELOS):
        raise ErrorE2E("neurocnt_e2e_entorno_invalido")
    return filas


def _leer_aviso(cur: Any) -> tuple[str, str]:
    cur.execute(
        "select id, sha256 from public.avisos_legales "
        "where vigente_hasta is null limit 1"
    )
    fila = cur.fetchone()
    if fila is None:
        raise ErrorE2E("neurocnt_e2e_entorno_invalido")
    return str(fila[0]), str(fila[1])


# --- preparación ------------------------------------------------------------


def _insertar_identidades(cur: Any, datos: DatosE2E) -> None:
    for identificador, email in (
        (datos.autor_id, datos.email_autor),
        (datos.admin_id, datos.email_admin),
    ):
        cur.execute(
            "insert into auth.users(instance_id,id,aud,role,email,created_at,updated_at) "
            "values('00000000-0000-0000-0000-000000000000',%s,'authenticated',"
            "'authenticated',%s,now(),now()) on conflict (id) do nothing",
            (identificador, email),
        )
    # Sin JWT, el guardia de perfiles permite al owner elevar el rol del admin.
    cur.execute(
        "update public.perfiles set rol='administrador' where id=%s", (datos.admin_id,)
    )


def _insertar_reporte(cur: Any, datos: DatosE2E, aviso: tuple[str, str]) -> None:
    cur.execute(
        "insert into public.reportes(id,autor_id,ubicacion,aviso_legal_id,consentimiento_hash,"
        "capturado_en) select %s,%s,extensions.st_setsrid(extensions.st_makepoint(%s,%s),4326)"
        "::extensions.geography,%s,%s,%s::timestamptz",
        (datos.reporte_id, datos.autor_id, UBICACION_LON, UBICACION_LAT, aviso[0], aviso[1],
         f"{datos.fecha}T10:00:00-05:00"),
    )


def _insertar_evidencias(cur: Any, datos: DatosE2E, modelos: dict[str, str]) -> None:
    cur.execute(
        "insert into public.evidencias(id,reporte_id,tipo,orden,bucket,ruta_storage,mime,"
        "tamano_bytes,sha256_servidor,derivada_de,modelo_id,ancho_px,alto_px,"
        "integridad_verificada_en) values(%s,%s,'original',1,'evidencias-originales',%s,"
        "'image/jpeg',%s,%s,null,null,%s,%s,now())",
        (datos.evidencia_original_id, datos.reporte_id, datos.ruta_original,
         len(BINARIO_DERIVADA), HUELLA_ORIGINAL, ANCHO_DERIVADA, ALTO_DERIVADA),
    )
    cur.execute(
        "insert into public.evidencias(id,reporte_id,tipo,orden,bucket,ruta_storage,mime,"
        "tamano_bytes,sha256_servidor,derivada_de,modelo_id,regiones_redactadas,ancho_px,"
        "alto_px,integridad_verificada_en) values(%s,%s,'redactada',1,"
        "'evidencias-derivadas',%s,'image/jpeg',%s,%s,%s,%s,'[]'::jsonb,%s,%s,now())",
        (datos.evidencia_redactada_id, datos.reporte_id, datos.ruta_derivada,
         len(BINARIO_DERIVADA), HUELLA_DERIVADA, datos.evidencia_original_id,
         modelos[CLAVE_MODELO_REDACCION], ANCHO_DERIVADA, ALTO_DERIVADA),
    )


def _insertar_vehiculo(cur: Any, datos: DatosE2E) -> None:
    cur.execute(
        "insert into public.vehiculos_reporte(id,reporte_id,evidencia_id,es_objetivo,bbox,"
        "tipo_vehiculo,placa,placa_confianza) values(%s,%s,%s,true,%s::jsonb,"
        "%s::public.tipo_vehiculo,%s,%s)",
        (datos.vehiculo_id, datos.reporte_id, datos.evidencia_redactada_id,
         json.dumps(VEHICULO_BBOX), VEHICULO_TIPO, VEHICULO_PLACA,
         VEHICULO_PLACA_CONFIANZA),
    )


def _insertar_fuente(cur: Any, datos: DatosE2E) -> None:
    cur.execute(
        "insert into public.fuentes_normativas(id,tipo,titulo,dominio,url_base,"
        "referencia_oficial,vigente_desde,vigente_hasta,activa,verificada,simulada) values(%s,"
        "%s::public.tipo_fuente_normativa,%s,%s,%s,%s,%s::date,%s::date,true,true,true)",
        (datos.fuente_id, FUENTE_TIPO, FUENTE_TITULO, FUENTE_DOMINIO, FUENTE_URL_BASE,
         FUENTE_REFERENCIA, datos.fecha, datos.fecha),
    )


_CAMPOS_CORPUS = ("descripcion", "fuente_normativa", "vigente", "verificado", "aplica")


def _leer_fila_corpus(cur: Any, tabla: str, condicion: str, params: tuple) -> dict[str, Any]:
    cur.execute(
        f"select descripcion, fuente_normativa, vigente, verificado, aplica from public.{tabla} "
        f"where {condicion}",
        params,
    )
    fila = cur.fetchone()
    if fila is None:
        raise ErrorE2E("neurocnt_e2e_entorno_invalido")
    return dict(zip(_CAMPOS_CORPUS, fila))


def _publicar_corpus(cur: Any, datos: DatosE2E) -> None:
    """Publica C.24 y C.24/e por la vía humana auditada, con `esperado` leído de la base.

    Idempotente: si el par ya está verificado no republica (no habría cambio).
    """
    cur.execute(
        "select i.verificado and l.verificado from public.infracciones i "
        "join public.infraccion_literales l on l.codigo_infraccion = i.codigo "
        "and l.literal = %s where i.codigo = %s",
        (CORPUS_LITERAL, CORPUS_INFRACCION),
    )
    fila = cur.fetchone()
    if fila is None:
        raise ErrorE2E("neurocnt_e2e_entorno_invalido")
    if fila[0]:
        return
    infraccion = _leer_fila_corpus(
        cur, "infracciones", "codigo = %s", (CORPUS_INFRACCION,)
    )
    literal = _leer_fila_corpus(
        cur, "infraccion_literales",
        "codigo_infraccion = %s and literal = %s", (CORPUS_INFRACCION, CORPUS_LITERAL),
    )
    cambios = [
        {"op": "actualizar", "objeto": "infraccion", "codigo": CORPUS_INFRACCION,
         "esperado": infraccion, "nuevo": {**infraccion, "verificado": True}},
        {"op": "actualizar", "objeto": "literal", "codigo_infraccion": CORPUS_INFRACCION,
         "literal": CORPUS_LITERAL, "esperado": literal,
         "nuevo": {**literal, "verificado": True}},
    ]
    cur.execute(
        "select set_config('request.jwt.claims', %s, true)",
        (json.dumps({"sub": datos.admin_id, "role": "authenticated"}),),
    )
    cur.execute(
        "select public.publicar_corpus_cnt(%s::jsonb)", (json.dumps(cambios),)
    )
    cur.execute("select set_config('request.jwt.claims', '', true)")


def _registrar_analisis(cur: Any, datos: DatosE2E) -> None:
    cur.execute(
        "insert into public.analisis(id,reporte_id) values(%s,%s)",
        (datos.analisis_id, datos.reporte_id),
    )
    cur.execute(
        "update public.analisis a set estado='en_proceso', pipeline_version=("
        "select c.valor->>'version' from antifraude.perfiles_ejecucion p "
        "join public.configuraciones c on c.id=p.configuracion_pipeline_id "
        "where p.id=a.perfil_ejecucion_id) where a.id=%s",
        (datos.analisis_id,),
    )
    cur.execute("set local role qtpillo_worker")
    cur.execute(
        "select public.registrar_neurocnt(%s::uuid,%s::uuid,(select pipeline_version from "
        "public.analisis where id=%s::uuid),%s::text,1::smallint,3::smallint)",
        (datos.analisis_id, datos.reporte_id, datos.analisis_id, datos.clave_ejecucion),
    )
    cur.execute("reset role")


def preparar(conexion_admin: Any, storage: Any, datos: DatosE2E) -> DatosE2E:
    """Deja el expediente completo del escenario y el objeto de Storage.

    Todo dentro de una transacción de la conexión admin; el objeto se sube antes
    del commit para que el resolver real lo encuentre cuando corra el ciclo.
    """
    try:
        with conexion_admin.cursor() as cur:
            modelos = _leer_modelos(cur)
            aviso = _leer_aviso(cur)
            _insertar_identidades(cur, datos)
            _insertar_reporte(cur, datos, aviso)
            _insertar_evidencias(cur, datos, modelos)
            _insertar_vehiculo(cur, datos)
            _insertar_fuente(cur, datos)
            _publicar_corpus(cur, datos)
            _registrar_analisis(cur, datos)
        storage.subir_derivada(
            BUCKET_DERIVADAS, datos.ruta_derivada, BINARIO_DERIVADA, MIME_DERIVADA
        )
    except Exception:
        conexion_admin.rollback()
        raise
    conexion_admin.commit()
    return datos


def habilitar_rol_worker(conexion_admin: Any) -> None:
    """Habilita `SET ROLE qtpillo_worker` en la base local del arnés.

    El rol worker se otorga a `postgres` sin `SET`, así que `SET ROLE` falla con
    `InsufficientPrivilege`; el harness lo habilita en runtime sobre la base local
    desechable (no es una migración ni un cambio de esquema) para que la fábrica
    fije el rol por conexión sin provisionar contraseña (D4). El `db reset` lo
    vuelve a crear sin `SET`, de modo que la llamada es idempotente por corrida.
    """
    with conexion_admin.cursor() as cur:
        cur.execute("grant qtpillo_worker to current_user with set true")
    conexion_admin.commit()


def verificar_base_limpia(conexion_admin: Any, datos: DatosE2E) -> None:
    """Falla con `neurocnt_e2e_base_no_limpia` si el fixture ya está en la base.

    Solo lee: no escribe nada antes de decidir.
    """
    with conexion_admin.cursor() as cur:
        cur.execute(
            "select count(*) from public.neurocnt_ejecuciones where idempotency_key=%s",
            (datos.clave_ejecucion,),
        )
        if cur.fetchone()[0]:
            raise BaseNoLimpia()
        cur.execute(
            "select count(*) from public.reportes where id=%s", (datos.reporte_id,)
        )
        if cur.fetchone()[0]:
            raise BaseNoLimpia()


__all__ = [
    "ALTO_DERIVADA",
    "ANCHO_DERIVADA",
    "BINARIO_DERIVADA",
    "BUCKET_DERIVADAS",
    "BUCKET_ORIGINALES",
    "CORPUS_INFRACCION",
    "CORPUS_LITERAL",
    "CLAVES_MODELOS",
    "CLAVE_MODELO_EVALUADOR",
    "CLAVE_MODELO_REDACCION",
    "CLAVE_MODELO_VLM",
    "BaseNoLimpia",
    "DatosE2E",
    "ESCENARIOS",
    "ErrorE2E",
    "FUENTE_DOMINIO",
    "FUENTE_REFERENCIA",
    "FUENTE_TITULO",
    "FUENTE_TIPO",
    "FUENTE_URL_BASE",
    "HUELLA_DERIVADA",
    "HUELLA_ORIGINAL",
    "MIME_DERIVADA",
    "UBICACION_LAT",
    "UBICACION_LON",
    "VEHICULO_BBOX",
    "VEHICULO_PLACA",
    "VEHICULO_PLACA_CONFIANZA",
    "VEHICULO_TIPO",
    "datos_para",
    "habilitar_rol_worker",
    "preparar",
    "verificar_base_limpia",
]
