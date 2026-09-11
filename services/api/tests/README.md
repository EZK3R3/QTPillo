# Pruebas futuras del componente

Pruebas HTTP de identidad, ingesta y errores; integración con RLS real en entorno desechable. No sustituir autorización real por mocks en las pruebas de integración.

Esta carpeta no contiene pruebas ejecutables todavía. No interpretar la ausencia de tests como cobertura aprobada. Al implementar, añadir casos unitarios y de integración separados según sus dependencias. El gate `pnpm verify` solo ejecuta las pruebas de la base actualmente implementada.
