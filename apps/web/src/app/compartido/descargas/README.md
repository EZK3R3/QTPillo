# `compartido/descargas` — archivos que el backoffice entrega al navegador

Descargas locales, sin red ni servidor: el contenido se arma en el navegador con lo que la pantalla ya muestra.

| archivo | qué exporta |
|---|---|
| `csv.logica.ts` | `celdaCsv(valor)` (RFC 4180: un texto que empieza por `=`, `+`, `-`, `@`, tabulador o retorno de carro se antepone con `'`; comas, comillas y saltos van entre comillas dobles; un número va tal cual y uno no finito, `null` o `undefined` dejan la celda vacía), `construirCsv(cabecera, filas, metadatos?)` (BOM UTF-8 `BOM`, líneas `# …` de metadatos con `lineaMetadatos`, CRLF entre líneas y al final), `nombreSeguroCsv(nombre)` (minúsculas sin tildes, `[a-z0-9._-]`, `.csv`; vacío → `datos.csv`) y el tipo `ValorCsv` |
| `descargar-archivo.ts` | `DescargarArchivo` y el token `DESCARGAR_ARCHIVO` (`providedIn: 'root'`): `Blob` + enlace `download` que se pulsa y se retira; la URL se libera en la siguiente vuelta. Los specs lo sustituyen con `{ provide: DESCARGAR_ARCHIVO, useValue: vi.fn() }` |

Consumidores: `qx-tabla-datos` (`compartido/graficas`, entrada `descargable`) y el mapa territorial
(`backoffice/mapa/territorial`), que reexporta `celdaCsv` desde `mapa-territorial.logica.ts` y `DESCARGAR_ARCHIVO` desde
`puerto-mapa-territorial.ts` para sus propios specs.

Pruebas: `csv.logica.spec.ts` (inyección de fórmulas, citas, BOM, CRLF, metadatos y nombres) y `descargar-archivo.spec.ts`
(Blob, enlace retirado y URL liberada). `csv.logica.ts` está en la capa `logica_pura_nueva` (≥ 95 % por archivo). Sin
`data-testid` propios: no tienen plantilla.
