import { defineConfig } from 'vitest/config';

/**
 * Configuración base de Vitest para `ng test` (angular.json → test.options.runnerConfig).
 * El builder de Angular construye el proyecto (include, setupFiles, jsdom); aquí solo va lo que no
 * expone como opción.
 *
 * maxWorkers: por defecto Vitest abre un fork por núcleo menos uno (21 en una máquina de 22 hilos) y
 * cada fork arranca jsdom + los polyfills de Angular antes de avisar «started». Vitest mata con SIGTERM
 * el fork que no avisa en 60 s (START_TIMEOUT fijo en vitest/dist/chunks/cli-api) y el proceso
 * principal cae con «Worker exited unexpectedly». Solo, la suite ya gasta ~34 s de entorno por fork;
 * con carga concurrente (otra `ng test`, `ng serve`, Playwright) los forks superan los 60 s. Medido:
 * 3 suites simultáneas con 21 forks cada una fallan las tres (SIGTERM a los ~60 s); con un 25 % de los
 * núcleos por suite pasan las tres y la suite sola tarda lo mismo o menos. El porcentaje escala en CI.
 *
 * allowOnly: en CI (`CI` definida) un `.only` olvidado hace fallar la suite en lugar de ocultar el
 * resto de pruebas; en local se permite para iterar. Equivale a `forbidOnly` de playwright.config.ts.
 *
 * coverage: el universo (todos los .ts de src/app, sin specs ni fixtures) va en angular.json como
 * coverageInclude/coverageExclude y no aquí: el builder solo añade los bundles spec-*.js y chunk-*.js
 * al pre-chequeo de Vitest cuando el include llega como opción del builder; un include en este archivo
 * descarta los bundles y la cobertura sale en 0 %.
 */
export default defineConfig({
  test: {
    maxWorkers: '25%',
    allowOnly: !process.env['CI'],
  },
});
