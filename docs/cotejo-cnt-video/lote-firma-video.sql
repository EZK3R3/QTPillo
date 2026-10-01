-- =============================================================================
-- QTPillo · corpus CNT · lote de FIRMA HUMANA (video) — 10 ítems pendientes
-- CA-catalogo-infracciones-video · plan Engram #7810 (T6)
-- Evidencia: docs/cotejo-cnt-video/README.md · ACTA-FIRMA.md
-- =============================================================================
-- ESTE LOTE NO LO EJECUTA EL AGENTE. Es el acto humano de firma.
--
-- Uso (una persona con autoridad sobre el catálogo, en base real):
--   psql -v admin_uuid=<uuid-de-perfil-administrador> -f docs/cotejo-cnt-video/lote-firma-video.sql
--
-- Requisitos previos a ejecutarlo (ver ACTA-FIRMA.md):
--   1. Revisar la evidencia de cotejo de cada ítem (docs/cotejo-cnt-video/extractos/*.md).
--   2. Decidir por ítem si se habilita (`aplica=true`) o se deja pendiente (`aplica=false`).
--   3. Completar ACTA-FIRMA.md (firmante, fecha, qué revisó, qué habilitó y qué no).
--
-- Qué hace el payload por defecto: para cada uno de los 10 ítems, `esperado` = estado
-- pendiente cargado y `nuevo` = mismo texto/cita con verificado=true, aplica=true.
-- Si la persona decide NO habilitar un ítem, editar su `nuevo.aplica` a false antes de ejecutar.
--
-- Efecto: la RPC deja `verificado=true` con procedencia (actor, instante, huella
-- corpus_cnt_huella) y las 10 auditorías comparten un único publicacion_id.
-- Fallo visible: si el estado cambió desde la carga, aborta 40001 y no aplica nada (atómico).
-- =============================================================================
\set ON_ERROR_STOP on

begin;
select set_config('request.jwt.claims',
  json_build_object('sub', :'admin_uuid', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.publicar_corpus_cnt($lote$
[
    {
        "op": "actualizar",
        "objeto": "infraccion",
        "codigo": "C.19",
        "esperado": {
            "descripcion": "Dejar o recoger pasajeros en sitios distintos de los demarcados por las autoridades, al costado derecho de la vía, salvo en paraderos especiales de vías troncales que sean diseñadas y operadas con destinación exclusiva al transporte público masivo",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.19 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": false,
            "aplica": false
        },
        "nuevo": {
            "descripcion": "Dejar o recoger pasajeros en sitios distintos de los demarcados por las autoridades, al costado derecho de la vía, salvo en paraderos especiales de vías troncales que sean diseñadas y operadas con destinación exclusiva al transporte público masivo",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.19 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": true,
            "aplica": true
        }
    },
    {
        "op": "actualizar",
        "objeto": "infraccion",
        "codigo": "C.30",
        "esperado": {
            "descripcion": "No atender una señal de ceda el paso",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.30 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": false,
            "aplica": false
        },
        "nuevo": {
            "descripcion": "No atender una señal de ceda el paso",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.30 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": true,
            "aplica": true
        }
    },
    {
        "op": "actualizar",
        "objeto": "infraccion",
        "codigo": "C.31",
        "esperado": {
            "descripcion": "No acatar las señales de tránsito o requerimientos impartidos por los agentes de tránsito",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.31 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": false,
            "aplica": false
        },
        "nuevo": {
            "descripcion": "No acatar las señales de tránsito o requerimientos impartidos por los agentes de tránsito",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.31 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": true,
            "aplica": true
        }
    },
    {
        "op": "actualizar",
        "objeto": "infraccion",
        "codigo": "C.32",
        "esperado": {
            "descripcion": "No respetar el paso de peatones que cruzan una vía en sitio permitido para ellos, o no darles la prelación en las franjas para ello establecidas",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.32 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": false,
            "aplica": false
        },
        "nuevo": {
            "descripcion": "No respetar el paso de peatones que cruzan una vía en sitio permitido para ellos, o no darles la prelación en las franjas para ello establecidas",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.32 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": true,
            "aplica": true
        }
    },
    {
        "op": "actualizar",
        "objeto": "infraccion",
        "codigo": "D.03",
        "esperado": {
            "descripcion": "Transitar en sentido contrario al estipulado para la vía, calzada o carril. En el caso de motocicletas se procederá a su inmovilización hasta tanto no se pague el valor de la multa o la autoridad competente decida sobre su imposición en los términos de los artículos 135 y 136 del Código Nacional de Tránsito",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. D.03 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": false,
            "aplica": false
        },
        "nuevo": {
            "descripcion": "Transitar en sentido contrario al estipulado para la vía, calzada o carril. En el caso de motocicletas se procederá a su inmovilización hasta tanto no se pague el valor de la multa o la autoridad competente decida sobre su imposición en los términos de los artículos 135 y 136 del Código Nacional de Tránsito",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. D.03 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": true,
            "aplica": true
        }
    },
    {
        "op": "actualizar",
        "objeto": "infraccion",
        "codigo": "D.04",
        "esperado": {
            "descripcion": "No detenerse ante una luz roja o amarilla de semáforo, una señal de \"PARE\" o un semáforo intermitente en rojo. En el caso de motocicletas se procederá a su inmovilización hasta tanto no se pague el valor de la multa o la autoridad competente decida sobre su imposición en los términos de los artículos 135 y 136 del Código Nacional de Tránsito",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. D.04 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": false,
            "aplica": false
        },
        "nuevo": {
            "descripcion": "No detenerse ante una luz roja o amarilla de semáforo, una señal de \"PARE\" o un semáforo intermitente en rojo. En el caso de motocicletas se procederá a su inmovilización hasta tanto no se pague el valor de la multa o la autoridad competente decida sobre su imposición en los términos de los artículos 135 y 136 del Código Nacional de Tránsito",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. D.04 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": true,
            "aplica": true
        }
    },
    {
        "op": "actualizar",
        "objeto": "infraccion",
        "codigo": "D.05",
        "esperado": {
            "descripcion": "Conducir un vehículo sobre aceras, plazas, vías peatonales, separadores, bermas, demarcaciones de canalización, zonas verdes o vías especiales para vehículos no motorizados. En el caso de motocicletas se procederá a su inmovilización hasta tanto no se pague el valor de la multa o la autoridad competente decida sobre su imposición en los términos de los artículos 135 y 136 del Código Nacional de Tránsito",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. D.05 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": false,
            "aplica": false
        },
        "nuevo": {
            "descripcion": "Conducir un vehículo sobre aceras, plazas, vías peatonales, separadores, bermas, demarcaciones de canalización, zonas verdes o vías especiales para vehículos no motorizados. En el caso de motocicletas se procederá a su inmovilización hasta tanto no se pague el valor de la multa o la autoridad competente decida sobre su imposición en los términos de los artículos 135 y 136 del Código Nacional de Tránsito",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. D.05 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": true,
            "aplica": true
        }
    },
    {
        "op": "actualizar",
        "objeto": "infraccion",
        "codigo": "D.06",
        "esperado": {
            "descripcion": "Adelantar a otro vehículo en berma, túnel, puente, curva, pasos a nivel y cruces no regulados o al aproximarse a la cima de una cuesta o donde la señal de tránsito correspondiente lo indique. En el caso de motocicletas se procederá a su inmovilización hasta tanto no se pague el valor de la multa o la autoridad competente decida sobre su imposición en los términos de los artículos 135 y 136 del Código Nacional de Tránsito",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. D.06 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": false,
            "aplica": false
        },
        "nuevo": {
            "descripcion": "Adelantar a otro vehículo en berma, túnel, puente, curva, pasos a nivel y cruces no regulados o al aproximarse a la cima de una cuesta o donde la señal de tránsito correspondiente lo indique. En el caso de motocicletas se procederá a su inmovilización hasta tanto no se pague el valor de la multa o la autoridad competente decida sobre su imposición en los términos de los artículos 135 y 136 del Código Nacional de Tránsito",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. D.06 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": true,
            "aplica": true
        }
    },
    {
        "op": "actualizar",
        "objeto": "infraccion",
        "codigo": "D.09",
        "esperado": {
            "descripcion": "No permitir el paso de los vehículos de emergencia, esto es, ambulancias, vehículos de cuerpo de bomberos, vehículos de socorro o emergencia y de la policía o ejército. El conductor debe orillarse al costado derecho de la calzada o carril y detener el movimiento del vehículo, cuando anuncien su presencia por medio de luces, sirenas, campanas o cualquier señal óptica o audible",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. D.09 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": false,
            "aplica": false
        },
        "nuevo": {
            "descripcion": "No permitir el paso de los vehículos de emergencia, esto es, ambulancias, vehículos de cuerpo de bomberos, vehículos de socorro o emergencia y de la policía o ejército. El conductor debe orillarse al costado derecho de la calzada o carril y detener el movimiento del vehículo, cuando anuncien su presencia por medio de luces, sirenas, campanas o cualquier señal óptica o audible",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. D.09 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": true,
            "aplica": true
        }
    },
    {
        "op": "actualizar",
        "objeto": "literal",
        "codigo_infraccion": "C.24",
        "literal": "k",
        "esperado": {
            "descripcion": "No deben adelantar a otros vehículos por la derecha o entre vehículos que transiten por sus respectivos carriles. Siempre utilizarán el carril libre a la izquierda del vehículo a sobrepasar",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.24(k) (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": false,
            "aplica": false
        },
        "nuevo": {
            "descripcion": "No deben adelantar a otros vehículos por la derecha o entre vehículos que transiten por sus respectivos carriles. Siempre utilizarán el carril libre a la izquierda del vehículo a sobrepasar",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.24(k) (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
            "vigente": true,
            "verificado": true,
            "aplica": true
        }
    }
]
$lote$::jsonb) as publicacion;
commit;
