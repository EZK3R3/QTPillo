# Sustituciones de PostGIS que el arnés aplica a cada migración cuando no hay PostGIS
# real (HARNESS_POSTGIS=stubs, por defecto), junto con stubs_postgis.sql.
# Solo tocan tipos e índices de la extensión; nunca la lógica.
s/extensions\.geography(Point, *4326)/text/g
s/extensions\.geometry(MultiPolygon, *4326)/text/g
s/::extensions\.geometry/::text/g
s/::extensions\.geography/::text/g
s/using gist (ubicacion)/(ubicacion)/g
s/using gist (limite)/(limite)/g
# La geometría de un territorio es su GeoJSON como texto (más de 2.704 bytes): un btree
# sobre ella no se puede construir, así que el índice espacial se omite.
s/^create index if not exists territorios_geom_gix .*$/-- [arnés] índice espacial omitido: territorios_geom_gix/
s/^create extension if not exists postgis.*$/-- [arnés] extensión omitida: postgis/
