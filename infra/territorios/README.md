# Territorios del Valle de Aburrá

Datos de `public.territorios` y `public.fuentes_geograficas`, que usan las funciones del mapa territorial del backoffice (`territorios_geojson`, `mapa_territorial_reportes`, `detalle_territorial_reportes`, lote 111). `preparar_territorios.mjs` descarga las fuentes oficiales, las procesa con mapshaper y escribe la migración de datos `supabase/migrations/20261003001100_112_datos_territorios_valle_aburra.sql` (lote 112). La migración es un archivo generado: no se edita a mano.

## Contenido

365 territorios de la ciudad `05001` (la única activa del piloto; su geofence cubre el Valle de Aburrá):

| nivel | territorios | tipo | id |
|---|---|---|---|
| 1 | 10 municipios: Medellín, Barbosa, Bello, Caldas, Copacabana, Envigado, Girardota, Itagüí, La Estrella y Sabaneta | `municipio` | `M<DIVIPOLA>`, p. ej. `M05360` |
| 2 | 16 comunas (01 a 16), 5 corregimientos (50, 60, 70, 80 y 90) y 2 áreas sin comuna (SN01 y SN02) de Medellín | `comuna`, `corregimiento`, `area_especial` | `M05001-C<código>`, p. ej. `M05001-C14` |
| 3 | 249 barrios, 53 veredas, 20 áreas institucionales y 10 áreas especiales de Medellín | `barrio`, `vereda`, `area_institucional`, `area_especial` | `M05001-C<comuna>-B<código>`, p. ej. `M05001-C14-B1401`, `M05001-C05-BINST4` |

Todo id empieza por el de su padre seguido de «-» (lo exige el trigger `territorios_jerarquia`). En el nivel 3 el código es el de GeoMedellín en mayúsculas y sin caracteres distintos de letras y dígitos (`Inst_4` → `INST4`). Los municipios vecinos no tienen divisiones: son hojas de nivel 1.

- Tipo de nivel 3 según `BARR_DIST` de GeoMedellín: `BARRIO` → `barrio`; `VEREDA` y `VEREDA2` → `vereda`; `A_INST` → `area_institucional`; vacío (áreas de expansión AE1 a AE7, El Llano y las áreas SN01 y SN02) → `area_especial`.
- Nombres: los de la fuente, en NFC y con los espacios normalizados. Los municipios, que el DANE publica en mayúsculas, llevan su nombre propio con tildes (el script comprueba que coincida con el del DANE). Las comunas y los corregimientos toman el nombre de la capa oficial de comunas y corregimientos; SN01 y SN02, que no tienen nombre en ninguna de las dos capas, se llaman «Sin nombre (SN01)» y «Sin nombre (SN02)».
- `fuente_codigo`: GeoMedellín para Medellín y todas sus divisiones (barrios y veredas para el municipio, cuya geometría es su disolución, y para el nivel 3; comunas y corregimientos, que da el nombre oficial, para el nivel 2) y el MGN del DANE para los nueve municipios vecinos.

## Fuentes y licencias

| código | entidad | conjunto | licencia | evidencia de la licencia |
|---|---|---|---|---|
| `geomedellin_barrios_veredas` | Distrito Especial de Ciencia, Tecnología e Innovación de Medellín | GeoMedellín, barrios y veredas (`Planeac_Barrio_Vereda_DM`) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.es) | **confirmar con GeoMedellín**: el [registro de catálogo «Barrios y Veredas»](https://www.medellin.gov.co/giscatalogacion4/srv/api/records/61a04bc9-2991-4495-8491-7f18f40a2972) no se pudo leer (HTTP 403/404); se asume la licencia del límite de comunas del mismo catálogo |
| `geomedellin_comunas_corregimientos` | Distrito Especial de Ciencia, Tecnología e Innovación de Medellín | GeoMedellín, comunas y corregimientos (solo los nombres oficiales) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.es) | el [registro «Límite Catastral de Comunas y Corregimientos»](https://www.medellin.gov.co/giscatalogacion/giscatalogacion/api/records/e296bbe3-4ec6-43da-9584-92e86b6f9065) declara CC BY SA y la cita exigida; **confirmar con GeoMedellín** su cláusula «no puede ser comercializada o transferida» |
| `dane_mgn2024_municipios` | Departamento Administrativo Nacional de Estadística – DANE | Marco Geoestadístico Nacional 2024, municipios | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.es) | el [ítem «Marco Geoestadístico Nacional (MGN) 2024 – Niveles Geográficos»](https://www.arcgis.com/home/item.html?id=513f6215f89f4cc183223598b5b74def) ofrece la información del DANE bajo Creative Commons y cita la sección 3(a)(1) de CC BY 4.0 |

URL de consulta, fecha, SHA-256, evidencia y URL de la licencia de cada fuente: `fuentes.json`. Atribuciones, que la web muestra junto al mapa a partir de `meta.fuentes`:

- Barrios y veredas: «Distrito Especial de Ciencia, Tecnología e Innovación de Medellín – GeoMedellín (Departamento Administrativo de Planeación)».
- Comunas y corregimientos, la cita que exige su registro: «Distrito Especial de Ciencia Tecnología e Innovación de Medellín - GeoMedellín - Dato proporcionado por Secretaría de Gestión y Control Territorial».
- Municipios: «Departamento Administrativo Nacional de Estadística – DANE: www.dane.gov.co».

El conjunto derivado se distribuye bajo **CC BY-SA 4.0**, la licencia compartir igual de GeoMedellín; `territorios_geojson()` devuelve siempre las tres fuentes y `licencia_conjunto`. CC BY y CC BY-SA exigen indicar las modificaciones y enlazar la licencia; junto a la atribución se indica: geometrías simplificadas (10 m barrios y veredas, 20 m municipios vecinos), disueltas (comunas, corregimientos y Medellín a partir de barrios y veredas), recortadas (municipios vecinos sin la parte que se solapa con Medellín), reparadas y con coordenadas de 5 decimales (`modificaciones` en `fuentes.json`).

El registro de comunas y corregimientos añade a la licencia dos condiciones propias: «La información no puede ser comercializada o transferida» y «La información descargada no es valida como certificación o prueba». La segunda coincide con el uso del mapa (visualización, no límites jurídicos); la primera no es compatible con CC BY-SA 4.0, que permite redistribuir, y queda **por confirmar con GeoMedellín**, igual que la licencia de barrios y veredas; `fuentes_geograficas.licencia` registra la licencia declarada y `fuentes.json` (campo `confirmar`) lo pendiente: el mapa solo sirve estas geometrías a validación y administración, sin descarga pública.

## Procesamiento

Con [mapshaper](https://github.com/mbloch/mapshaper) 0.6.121 (MPL-2.0), que el script instala fijado en `node_modules/.cache/qtpillo-territorios/` (ignorado por git, fuera del lockfile del monorepo) y usa por su API (`applyCommands`):

1. Barrios y veredas: `-clean` (corrige solapes y astillas entre polígonos vecinos), `-simplify interval=10 keep-shapes` (10 m, sin perder polígonos pequeños).
2. Comunas y corregimientos: `-dissolve limitecomu` sobre los barrios ya simplificados; Medellín: `-dissolve` de todos. Los bordes de cada nivel son exactamente los de sus barrios.
3. Municipios vecinos (MGN 2024 del DANE, sin Medellín): `-simplify interval=20 keep-shapes` y `-erase` con el polígono de Medellín.
4. Salida GeoJSON con 5 decimales (~1 m); toda geometría se escribe como MultiPolygon.
5. `area_km2`: área de la geometría publicada en la proyección de áreas iguales `+proj=laea +lat_0=6.25 +lon_0=-75.58 +ellps=GRS80 +units=m`, con 3 decimales. Referencias: Medellín 380,139 km², Bello 147,254, Itagüí 15,670, comuna 14 (El Poblado) 14,408, SN01 0,522.
6. Etiqueta (`etiqueta_lon`, `etiqueta_lat`, `cp` en la salida): `-points inner`, un punto interior de la parte mayor, con 6 decimales; el script comprueba que quede dentro del polígono.

La base repara cada geometría de forma determinista al cargarla (`st_makevalid`, solo sus polígonos, `st_multi`) y el CHECK `territorios_geom_valida` exige `st_isvalid`.

## Límites conocidos

- Son polígonos para visualización, simplificados a 10 m (Medellín) y 20 m (vecinos): no son límites jurídicos ni catastrales.
- El catastro de Medellín y el MGN del DANE no coinciden en los bordes. Donde se solapan prevalece Medellín y el vecino se recorta: 5,8 km² del MGN de los vecinos caen dentro de Medellín (4,0 con Itagüí, 0,8 con La Estrella, 0,7 con Envigado, 0,3 con Bello y menos de 0,1 con Copacabana). A la inversa, 1,5 km² del MGN de los diez municipios no los cubre ningún territorio publicado: un reporte allí no cae en ninguna hoja y cuenta como fuera del área mapeada (`reportes_fuera`).
- Los municipios vecinos forman parte del mapa de la ciudad `05001` porque su geofence, una caja aproximada del Valle de Aburrá, les asigna esa ciudad.
- mapshaper se fija en 0.6.121 pero sus dependencias transitivas no: si una cambiara el resultado, `--verificar` lo detecta.

## Reproducir y verificar

Desde la raíz del repo, con Node ≥ 20.19 y acceso a internet la primera vez:

```bash
node infra/territorios/preparar_territorios.mjs              # crudos (descarga los que falten, exige su SHA-256) → migración 112
node infra/territorios/preparar_territorios.mjs --verificar  # regenera en memoria y compara byte a byte; código 1 si difiere
node infra/territorios/preparar_territorios.mjs --actualizar-fuentes  # acepta una versión nueva de las fuentes oficiales
```

Los crudos quedan en `crudos/` (ignorado). Si una fuente oficial cambia, su SHA-256 deja de coincidir y el script se detiene; `--actualizar-fuentes` la descarga de nuevo, registra la huella y la fecha de consulta en `fuentes.json` y regenera la migración. Una migración ya aplicada no se edita: los datos nuevos van en una migración de datos correctiva.

La geometría se comprueba con PostGIS real (`HARNESS_POSTGIS=real`, ver `infra/pg-harness/README.md`): validez de las 365 geometrías, área de los hijos frente al padre (≤ 1 %), etiqueta dentro del polígono y asignación de puntos conocidos (`supabase/tests/111_mapa_territorial.sql`).

## Verificar un proyecto Supabase (solo lectura)

La reparación de las geometrías depende del GEOS de cada proyecto. Antes de aplicar la migración 112 a un proyecto, una consulta de solo lectura (un `select` en una transacción `read only`, sin escribir nada) repite esa reparación con su PostGIS y cuenta las geometrías que no quedarían válidas:

```bash
node infra/territorios/preparar_territorios.mjs --consulta-validez > validez_112.sql
psql -X -d "<conexión>" -f validez_112.sql      # criterio: invalidas = 0 y no_multipoligono_o_vacias = 0
```

Después de aplicarla, `verificar_remoto.sql` (también `read only` y con `rollback`) comprueba conteos, tipo, SRID, validez, etiquetas, áreas de hijos frente al padre y `area_km2`; cuenta los reportes por municipio con `st_covers` de forma independiente; y escribe en la carpeta actual las respuestas de las tres funciones, llamadas como `authenticated` con los claims del primer validador activo, para validarlas y cruzarlas con `packages/contracts/mapa_territorial_contracts.py`. Las instrucciones están en su cabecera.
