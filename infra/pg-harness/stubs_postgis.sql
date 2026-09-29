-- =============================================================================
-- QTPillo · arnés local · stubs de PostGIS
-- =============================================================================
-- Este archivo NO es una migración y NUNCA se aplica a un proyecto Supabase.
-- run.sh lo carga después de stubs.sql cuando HARNESS_POSTGIS=stubs (por defecto); con
-- HARNESS_POSTGIS=real se omite, junto con adapt_postgis.sed, y la extensión postgis real
-- la crea el lote 01 en el esquema `extensions`.
-- adapt_postgis.sed sustituye geography/geometry por text: un punto es el texto 'lon lat'
-- y la geometría de un territorio es su GeoJSON de origen. Lo que emula y lo que NO cubre
-- está en infra/pg-harness/README.md.
-- =============================================================================

create schema if not exists extensions;

create or replace function extensions.st_makepoint(lon double precision, lat double precision)
returns text language sql immutable as $$ select lon::text || ' ' || lat::text $$;
create or replace function extensions.st_setsrid(g text, srid integer)
returns text language sql immutable as $$ select g $$;
create or replace function extensions.st_x(g text)
returns double precision language sql immutable as $$ select split_part(g, ' ', 1)::double precision $$;
create or replace function extensions.st_y(g text)
returns double precision language sql immutable as $$ select split_part(g, ' ', 2)::double precision $$;
-- El geofence devuelve TRUE para cualquier polígono no nulo: toda ciudad activa con
-- límite «contiene» cualquier punto. Suficiente para ejercitar la asignación.
create or replace function extensions.st_contains(a text, b text)
returns boolean language sql immutable as $$ select a is not null $$;
create or replace function extensions.st_dwithin(a text, b text, d double precision)
returns boolean language sql immutable as $$ select false $$;
create or replace function extensions.st_geomfromtext(t text, srid integer default 4326)
returns text language sql immutable as $$ select t $$;
create or replace function extensions.st_multi(t text)
returns text language sql immutable as $$ select t $$;
create or replace function extensions.st_makeenvelope(
  xmin double precision, ymin double precision, xmax double precision, ymax double precision, srid integer default 4326)
returns text language sql immutable as $$
  select format('BOX(%s %s,%s %s)', xmin, ymin, xmax, ymax)
$$;

-- Mapa territorial (lotes 111 y 112): la geometría se guarda como el GeoJSON de origen, la
-- reparación es la identidad, toda geometría no nula es válida y toda hoja «cubre»
-- cualquier punto: cada reporte cae en la hoja de menor id. Sirve para ejercitar la forma
-- de la salida y la supresión de extremo a extremo; áreas, validez y asignación real se
-- comprueban con HARNESS_POSTGIS=real.
create or replace function extensions.st_geomfromgeojson(t text)
returns text language sql immutable as $$ select t $$;
create or replace function extensions.st_makevalid(g text)
returns text language sql immutable as $$ select g $$;
create or replace function extensions.st_collectionextract(g text, tipo integer)
returns text language sql immutable as $$ select g $$;
create or replace function extensions.st_isvalid(g text)
returns boolean language sql immutable as $$ select g is not null $$;
create or replace function extensions.st_covers(a text, b text)
returns boolean language sql immutable as $$ select a is not null and b is not null $$;
create or replace function extensions.st_asgeojson(g text, maxdecimaldigits integer default 9)
returns text language sql immutable as $$ select g $$;
-- Solo ordena la asignación de reportes a hojas: el texto 'lon lat' basta.
create or replace function extensions.st_geohash(g text, maxchars integer default 0)
returns text language sql immutable as $$ select g $$;
