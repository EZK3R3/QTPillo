-- =============================================================================
-- QTPillo · corpus CNT · lote de carga técnica (video) — 10 ítems pendientes
-- CA-catalogo-infracciones-video · plan Engram #7810 (T3)
-- Evidencia: docs/cotejo-cnt-video/README.md · fuente Res. 3027/2010 art. 1 (SISJUR i=40067)
-- =============================================================================
-- Uso (administración técnica, base real):
--   psql -v admin_uuid=<uuid-de-perfil-administrador> -f docs/cotejo-cnt-video/lote-corpus-video.sql
--
-- Qué hace: reclama la identidad de un perfil administrador y llama a la única vía
-- humana de escritura del corpus, public.publicar_corpus_cnt(jsonb), con 10 ítems
-- (9 infracciones nuevas + el literal C.24/k) en estado PENDIENTE:
--   vigente=true (según cotejo), verificado=false, aplica=false.
-- El payload embebido es idéntico a docs/cotejo-cnt-video/lote-corpus-video.json.
--
-- ESTE LOTE NO FIRMA. No habilita `aplica`. La firma humana es el lote aparte
-- (lote-firma-video.sql) ejecutado por una persona con autoridad tras revisar la evidencia.
--
-- Resultado esperado: la RPC devuelve un UUID de publicación; los 10 ítems quedan cargados
-- pendientes y sus auditorías comparten un único publicacion_id.
--
-- Fallo visible: el lote es atómico (todo o nada). Si el estado del corpus cambió desde el
-- inventario, la RPC aborta con 40001/22023 y NO aplica nada. Regla de todo o nada por código.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
select set_config('request.jwt.claims',
  json_build_object('sub', :'admin_uuid', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.publicar_corpus_cnt($lote$
[
    {
        "op": "insertar",
        "objeto": "infraccion",
        "codigo": "C.19",
        "descripcion": "Dejar o recoger pasajeros en sitios distintos de los demarcados por las autoridades, al costado derecho de la vía, salvo en paraderos especiales de vías troncales que sean diseñadas y operadas con destinación exclusiva al transporte público masivo",
        "categoria": "C",
        "cuantia_smldv": 15,
        "articulo_cnt": "Ley 769/2002 art. 131 lit. C.19",
        "inmoviliza": false,
        "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.19 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
        "vigente": true,
        "verificado": false,
        "aplica": false
    },
    {
        "op": "insertar",
        "objeto": "infraccion",
        "codigo": "C.30",
        "descripcion": "No atender una señal de ceda el paso",
        "categoria": "C",
        "cuantia_smldv": 15,
        "articulo_cnt": "Ley 769/2002 art. 131 lit. C.30",
        "inmoviliza": false,
        "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.30 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
        "vigente": true,
        "verificado": false,
        "aplica": false
    },
    {
        "op": "insertar",
        "objeto": "infraccion",
        "codigo": "C.31",
        "descripcion": "No acatar las señales de tránsito o requerimientos impartidos por los agentes de tránsito",
        "categoria": "C",
        "cuantia_smldv": 15,
        "articulo_cnt": "Ley 769/2002 art. 131 lit. C.31",
        "inmoviliza": false,
        "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.31 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
        "vigente": true,
        "verificado": false,
        "aplica": false
    },
    {
        "op": "insertar",
        "objeto": "infraccion",
        "codigo": "C.32",
        "descripcion": "No respetar el paso de peatones que cruzan una vía en sitio permitido para ellos, o no darles la prelación en las franjas para ello establecidas",
        "categoria": "C",
        "cuantia_smldv": 15,
        "articulo_cnt": "Ley 769/2002 art. 131 lit. C.32",
        "inmoviliza": false,
        "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.32 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
        "vigente": true,
        "verificado": false,
        "aplica": false
    },
    {
        "op": "insertar",
        "objeto": "infraccion",
        "codigo": "D.03",
        "descripcion": "Transitar en sentido contrario al estipulado para la vía, calzada o carril. En el caso de motocicletas se procederá a su inmovilización hasta tanto no se pague el valor de la multa o la autoridad competente decida sobre su imposición en los términos de los artículos 135 y 136 del Código Nacional de Tránsito",
        "categoria": "D",
        "cuantia_smldv": 30,
        "articulo_cnt": "Ley 769/2002 art. 131 lit. D.3",
        "inmoviliza": true,
        "fuente_normativa": "Res. 3027/2010 art. 1 lit. D.03 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
        "vigente": true,
        "verificado": false,
        "aplica": false
    },
    {
        "op": "insertar",
        "objeto": "infraccion",
        "codigo": "D.04",
        "descripcion": "No detenerse ante una luz roja o amarilla de semáforo, una señal de \"PARE\" o un semáforo intermitente en rojo. En el caso de motocicletas se procederá a su inmovilización hasta tanto no se pague el valor de la multa o la autoridad competente decida sobre su imposición en los términos de los artículos 135 y 136 del Código Nacional de Tránsito",
        "categoria": "D",
        "cuantia_smldv": 30,
        "articulo_cnt": "Ley 769/2002 art. 131 lit. D.4",
        "inmoviliza": true,
        "fuente_normativa": "Res. 3027/2010 art. 1 lit. D.04 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
        "vigente": true,
        "verificado": false,
        "aplica": false
    },
    {
        "op": "insertar",
        "objeto": "infraccion",
        "codigo": "D.05",
        "descripcion": "Conducir un vehículo sobre aceras, plazas, vías peatonales, separadores, bermas, demarcaciones de canalización, zonas verdes o vías especiales para vehículos no motorizados. En el caso de motocicletas se procederá a su inmovilización hasta tanto no se pague el valor de la multa o la autoridad competente decida sobre su imposición en los términos de los artículos 135 y 136 del Código Nacional de Tránsito",
        "categoria": "D",
        "cuantia_smldv": 30,
        "articulo_cnt": "Ley 769/2002 art. 131 lit. D.5",
        "inmoviliza": true,
        "fuente_normativa": "Res. 3027/2010 art. 1 lit. D.05 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
        "vigente": true,
        "verificado": false,
        "aplica": false
    },
    {
        "op": "insertar",
        "objeto": "infraccion",
        "codigo": "D.06",
        "descripcion": "Adelantar a otro vehículo en berma, túnel, puente, curva, pasos a nivel y cruces no regulados o al aproximarse a la cima de una cuesta o donde la señal de tránsito correspondiente lo indique. En el caso de motocicletas se procederá a su inmovilización hasta tanto no se pague el valor de la multa o la autoridad competente decida sobre su imposición en los términos de los artículos 135 y 136 del Código Nacional de Tránsito",
        "categoria": "D",
        "cuantia_smldv": 30,
        "articulo_cnt": "Ley 769/2002 art. 131 lit. D.6",
        "inmoviliza": true,
        "fuente_normativa": "Res. 3027/2010 art. 1 lit. D.06 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
        "vigente": true,
        "verificado": false,
        "aplica": false
    },
    {
        "op": "insertar",
        "objeto": "infraccion",
        "codigo": "D.09",
        "descripcion": "No permitir el paso de los vehículos de emergencia, esto es, ambulancias, vehículos de cuerpo de bomberos, vehículos de socorro o emergencia y de la policía o ejército. El conductor debe orillarse al costado derecho de la calzada o carril y detener el movimiento del vehículo, cuando anuncien su presencia por medio de luces, sirenas, campanas o cualquier señal óptica o audible",
        "categoria": "D",
        "cuantia_smldv": 30,
        "articulo_cnt": "Ley 769/2002 art. 131 lit. D.9",
        "inmoviliza": false,
        "fuente_normativa": "Res. 3027/2010 art. 1 lit. D.09 (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
        "vigente": true,
        "verificado": false,
        "aplica": false
    },
    {
        "op": "insertar",
        "objeto": "literal",
        "codigo_infraccion": "C.24",
        "literal": "k",
        "descripcion": "No deben adelantar a otros vehículos por la derecha o entre vehículos que transiten por sus respectivos carriles. Siempre utilizarán el carril libre a la izquierda del vehículo a sobrepasar",
        "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.24(k) (SISJUR i=40067; D.O. 47784 28-jul-2010; consulta 2026-10-01)",
        "vigente": true,
        "verificado": false,
        "aplica": false
    }
]
$lote$::jsonb) as publicacion;
commit;
