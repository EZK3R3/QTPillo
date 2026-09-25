/**
 * Punto de entrada del chunk diferido de MediaPipe Tasks Vision (lo importa `crearDetectorMediapipe` con `import()`).
 *
 * El `isDevMode` de @angular/core no se usa: ancla el chunk a los mismos módulos que los demás chunks diferidos para
 * que esbuild deje los ayudantes de su runtime (`__spreadValues`, …) donde ya estaban, en el chunk inicial compartido,
 * en vez de sacarlos a un chunk propio que añade una petición y bytes al bundle inicial.
 */
export { isDevMode } from '@angular/core';
export { FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision';
