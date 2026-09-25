# Cadena de custodia en el navegador (`compartido/custodia`)

Lo que el backoffice comprueba y explica de la cadena sin salir del navegador. Nada de este directorio llega al
ciudadano ni al bundle inicial.

| archivo | qué hace |
|---|---|
| `firma.logica.ts` | Estados de la verificación (`verificando`, `valida`, `invalida`, `huella_no_coincide`, `formato_invalido`, `clave_desconocida`, `no_soportado`), etiquetas y explicaciones, `esAlarmaFirma`, `resumirFirmas` y `huellaCorta`. Ligero: lo usa `qx-chain-timeline` |
| `verificador-firma.ts` | Verificación Ed25519 (se carga con `import()` solo si hay eventos firmados). Mensaje = bytes UTF-8 de los 64 hex del hash del evento; clave = base64 de 32 bytes crudos (o su SPKI de 44); la huella SHA-256 de la clave se comprueba antes que la firma; la firma `bytea` llega de PostgREST como `\x` + 128 hex. Primero WebCrypto (`crypto.subtle`, Ed25519 nativo); si el navegador no lo ofrece, `@noble/ed25519` 3.2.0 (MIT, JS puro, sin WebAssembly: el backoffice no admite `wasm-unsafe-eval`) en su propio chunk. No envía nada a la red. Reexporta `isDevMode` para que esbuild no saque sus ayudantes de runtime a un chunk inicial nuevo |
| `payload-custodia.ts` | `describirEvento`: el `payload` (ya sin datos personales por `custodia_payload_valido()`) traducido por acción —origen, número, huellas, score/banda, de → a con etiquetas del personal, acción/código/vía de la decisión y huella del motivo— y las alarmas comprobables de guia-estados.md §4 (no es la secuencia 1, número distinto, huella del teléfono que no coincide, transición fuera del ciclo de vida, score distinto del de la score card, original abierto por un actor no esperado) |

Integridad y firma son garantías distintas: la integridad la recalcula la BASE (`verificar_cadena()`); la firma la
verifica ESTE NAVEGADOR con la clave pública de `claves_firma`. `qx-chain-timeline` las muestra por separado.

Pruebas: `verificador-firma.spec.ts` (RFC 8032 test 1 con los dos motores, un par efímero con la forma real de los
eventos y los negativos: hash alterado, firma alterada, clave distinta, bytes crudos del hash en vez de su texto,
huella distinta, formatos y sin motor) y `payload-custodia.spec.ts`.
