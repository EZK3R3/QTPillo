"""T2 — superconjunto de video: contrato, validación temporal y percepción de video.

El contrato `neurocnt_hechos_video.v1` reutiliza verbatim el vocabulario de imagen y añade
duración + hechos temporales. Se prueba que:

- la salida vacía y la de solo hechos imagen son válidas;
- los hechos temporales con `instante_ms` o con `intervalo` válidos se preservan;
- tiempo faltante/fuera de duración, intervalo invertido, fotograma ajeno o fuera de duración,
  y descripción con código CNT o placa completa se rechazan con `HechosInvalidos`;
- el manifiesto de video exige exactamente una evidencia de clip y duración dentro de rango.
"""

from __future__ import annotations

import pytest

import dobles_clasificador as d
from qtpillo_clasificador import (
    ContratoInvalido,
    HechosInvalidos,
    cargar_esquema,
    componer_solicitud_video,
    extraer_hechos_video,
    errores_temporales,
    validar_contrato,
)

CLIP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
FOTO = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
AJENA = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"


def evidencia_video(evidencia_id: str = CLIP, orden: int = 1) -> dict:
    return {
        "evidencia_id": evidencia_id, "orden": orden, "transformacion_version": "original-clip.v1",
        "mime_type": "video/mp4", "bytes": 2048, "longitud_px": 320, "altura_px": 240,
    }


def evidencia_foto(evidencia_id: str = FOTO, orden: int = 2) -> dict:
    return {
        "evidencia_id": evidencia_id, "orden": orden, "transformacion_version": "clave.v1",
        "mime_type": "image/jpeg", "bytes": 1024, "longitud_px": 64, "altura_px": 48,
    }


def solicitud_video(*, evidencias: list[dict] | None = None, duracion: int = 5000, **cambios) -> dict:
    parametros = dict(
        extraccion_id=d.U,
        modelo_id=d.OTRO,
        evidencias=evidencias if evidencias is not None else [evidencia_video(), evidencia_foto()],
        catalogo=d.catalogo_video(),
        duracion_clip_ms=duracion,
    )
    parametros.update(cambios)
    return componer_solicitud_video(**parametros)


def hecho_temporal(
    *,
    clave: str = "vehiculo.tipo",
    valor: object = "automovil",
    indeterminado: bool = False,
    tiempo: object = None,
    fotogramas: object = None,
    descripcion: str = "vehiculo en movimiento",
    catalogo_version: int = 1,
    confianza: float = 0.9,
) -> dict:
    return {
        "clave": clave,
        "catalogo_version": catalogo_version,
        "valor": valor,
        "indeterminado": indeterminado,
        "confianza": confianza,
        "tiempo": {"instante_ms": 1200} if tiempo is None else tiempo,
        "fotogramas": [{"evidencia_id": CLIP, "t_ms": 1200}] if fotogramas is None else fotogramas,
        "descripcion": descripcion,
    }


def salida_video(*, hechos: list[dict] | None = None, temporales: list[dict] | None = None, duracion: int = 5000) -> dict:
    return {
        "schema_version": "neurocnt_hechos_video.v1",
        "duracion_clip_ms": duracion,
        "hechos": hechos if hechos is not None else [],
        "hechos_temporales": temporales if temporales is not None else [],
    }


# --------------------------------------------------------------------------- #
# Contrato
# --------------------------------------------------------------------------- #


def test_contrato_video_cargado_y_valida_superconjunto() -> None:
    esquema = cargar_esquema("hechos_video")
    assert esquema["title"] == "neurocnt_hechos_video.v1"
    assert esquema["properties"]["schema_version"]["const"] == "neurocnt_hechos_video.v1"
    assert set(esquema["required"]) == {"schema_version", "duracion_clip_ms", "hechos", "hechos_temporales"}
    assert validar_contrato("hechos_video", salida_video()) == salida_video()


def test_contrato_imagen_intacto() -> None:
    visual = d.payloads_canonicos()["hechos_visuales"]
    assert validar_contrato("hechos_visuales", visual) is visual
    assert cargar_esquema("hechos_visuales")["title"] == "neurocnt_hechos_visuales.v1"


def test_contrato_video_rechaza_duracion_y_tiempo_invalidos() -> None:
    with pytest.raises(ContratoInvalido):
        validar_contrato("hechos_video", salida_video(duracion=999))
    with pytest.raises(ContratoInvalido):
        validar_contrato("hechos_video", salida_video(temporales=[hecho_temporal(tiempo={"instante_ms": 1, "intervalo": {"inicio_ms": 0, "fin_ms": 1}})]))
    with pytest.raises(ContratoInvalido):
        validar_contrato("hechos_video", salida_video(temporales=[hecho_temporal(fotogramas=[])]))
    with pytest.raises(ContratoInvalido):
        validar_contrato("hechos_video", salida_video(temporales=[hecho_temporal(clave="placa")]))


def test_solo_hechos_imagen_es_valido_y_preserva_el_superconjunto() -> None:
    salida = extraer_hechos_video(
        solicitud_video(),
        proveedor=_percepcion(salida_video(hechos=[d.hecho_visual("conductor.casco", "ausente", soportes=[d.soporte(evidencia_id=FOTO)])])),
    )
    assert len(salida["hechos"]) == 1
    assert salida["hechos_temporales"] == []


def test_salida_vacia_de_video_es_valida() -> None:
    salida = extraer_hechos_video(solicitud_video(), proveedor=_percepcion(salida_video()))
    assert salida["hechos"] == [] and salida["hechos_temporales"] == []


def _percepcion(respuesta: object) -> d.PercepcionFalsa:
    return d.PercepcionFalsa(respuesta=respuesta)


# --------------------------------------------------------------------------- #
# Hechos temporales válidos
# --------------------------------------------------------------------------- #


def test_temporal_con_instante_e_intervalo_validan() -> None:
    salida = extraer_hechos_video(
        solicitud_video(),
        proveedor=_percepcion(salida_video(temporales=[
            hecho_temporal(tiempo={"instante_ms": 1200}),
            hecho_temporal(
                clave="calzada.bloqueada", valor=True,
                tiempo={"intervalo": {"inicio_ms": 1000, "fin_ms": 2500}},
                fotogramas=[{"evidencia_id": FOTO, "t_ms": 1200}, {"evidencia_id": CLIP, "t_ms": 2300}],
                descripcion="calzada ocupada por un vehiculo",
            ),
        ])),
    )
    assert salida["hechos_temporales"][0]["tiempo"] == {"instante_ms": 1200}
    assert salida["hechos_temporales"][1]["tiempo"]["intervalo"] == {"inicio_ms": 1000, "fin_ms": 2500}


def test_indeterminado_conserva_tiempo_y_fotogramas() -> None:
    salida = extraer_hechos_video(
        solicitud_video(),
        proveedor=_percepcion(salida_video(temporales=[
            hecho_temporal(indeterminado=True, valor=None, descripcion="region no concluyente"),
        ])),
    )
    temporal = salida["hechos_temporales"][0]
    assert temporal["indeterminado"] is True and temporal["valor"] is None
    assert temporal["fotogramas"][0]["evidencia_id"] == CLIP


def test_temporal_d04_con_intervalo_y_fotogramas_validan() -> None:
    """D.04: `senal.detencion_secuencia=roja` con intervalo dentro de duración y fotogramas del clip."""
    salida = extraer_hechos_video(
        solicitud_video(),
        proveedor=_percepcion(salida_video(temporales=[
            hecho_temporal(
                clave="senal.detencion_secuencia", valor="roja",
                tiempo={"intervalo": {"inicio_ms": 1200, "fin_ms": 2500}},
                fotogramas=[{"evidencia_id": CLIP, "t_ms": 1200}, {"evidencia_id": FOTO, "t_ms": 2300}],
                descripcion="semaforo en rojo sin detencion observable",
            ),
        ])),
    )
    temporal = salida["hechos_temporales"][0]
    assert temporal["clave"] == "senal.detencion_secuencia" and temporal["valor"] == "roja"


def test_temporal_clave_nueva_con_valor_fuera_de_lista_se_rechaza() -> None:
    with pytest.raises(HechosInvalidos):
        extraer_hechos_video(
            solicitud_video(),
            proveedor=_percepcion(salida_video(temporales=[
                hecho_temporal(clave="senal.detencion_secuencia", valor="verde"),
            ])),
        )


# --------------------------------------------------------------------------- #
# Rechazos temporales
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    ("temporal", "codigo"),
    [
        (hecho_temporal(tiempo={}), "tiempo_faltante"),
        (hecho_temporal(tiempo={"instante_ms": 9000}), "tiempo_fuera_duracion"),
        (hecho_temporal(tiempo={"intervalo": {"inicio_ms": 3000, "fin_ms": 1000}}), "intervalo_invertido"),
        (hecho_temporal(fotogramas=[{"evidencia_id": AJENA, "t_ms": 1200}]), "fotograma_desconocido"),
        (hecho_temporal(fotogramas=[{"evidencia_id": CLIP, "t_ms": 9000}]), "fotograma_fuera_duracion"),
        (hecho_temporal(descripcion="aplica el codigo D.04"), "descripcion_impropia"),
        (hecho_temporal(descripcion="la placa ABC-123 cruzo"), "descripcion_impropia"),
    ],
)
def test_rechazos_temporales(temporal: dict, codigo: str) -> None:
    errores = errores_temporales([temporal], 5000, [CLIP, FOTO])
    assert any(codigo in error for error in errores), errores
    with pytest.raises(HechosInvalidos):
        extraer_hechos_video(solicitud_video(), proveedor=_percepcion(salida_video(temporales=[temporal])))


def test_temporal_fuera_de_duracion_no_se_normaliza_a_vacio() -> None:
    with pytest.raises(HechosInvalidos) as excinfo:
        extraer_hechos_video(
            solicitud_video(),
            proveedor=_percepcion(salida_video(temporales=[hecho_temporal(tiempo={"instante_ms": 900000})])),
        )
    assert excinfo.value.detalle


def test_cardinalidad_imagen_sigue_aplicando_y_temporal_puede_repetir_clave() -> None:
    duplicado = [
        d.hecho_visual("conductor.casco", "ausente", soportes=[d.soporte(evidencia_id=FOTO)]),
        d.hecho_visual("conductor.casco", "presente", soportes=[d.soporte(evidencia_id=FOTO)]),
    ]
    with pytest.raises(HechosInvalidos):
        extraer_hechos_video(solicitud_video(), proveedor=_percepcion(salida_video(hechos=duplicado)))
    salida = extraer_hechos_video(
        solicitud_video(),
        proveedor=_percepcion(salida_video(temporales=[
            hecho_temporal(clave="vehiculo.tipo", valor="automovil"),
            hecho_temporal(clave="vehiculo.tipo", valor="camion", tiempo={"instante_ms": 2000}),
        ])),
    )
    assert len(salida["hechos_temporales"]) == 2


# --------------------------------------------------------------------------- #
# Manifiesto
# --------------------------------------------------------------------------- #


def test_componer_solicitud_video_valida_contra_esquema_comun() -> None:
    manifiesto = solicitud_video()
    assert manifiesto["schema_version"] == "neurocnt_solicitud_visual.v1"
    assert manifiesto["schema_salida"] == "neurocnt_hechos_video.v1"
    assert manifiesto["duracion_clip_ms"] == 5000


def test_manifiesto_rechaza_sin_clip_o_dos_videos() -> None:
    with pytest.raises(ContratoInvalido):
        solicitud_video(evidencias=[evidencia_foto()])
    with pytest.raises(ContratoInvalido):
        solicitud_video(evidencias=[evidencia_video(), evidencia_video(evidencia_id=FOTO, orden=2)])
    with pytest.raises(ContratoInvalido):
        solicitud_video(duracion=500)
