---
name: cvn-cli
description: "CLI para automatizar el editor CVN de FECYT (https://editor.cvn.fecyt.es). Usar cuando: consultar datos del CVN (perfil, publicaciones, congresos, divulgación, comités, estancias, períodos, otros méritos), extraer cookies de sesión, exportar currículum, depurar GWT-RPC, o añadir nuevas secciones del CVN. Palabras clave: cvn-cli, cvn, FECYT, currículum, perfil investigador, publicaciones científicas, congresos, divulgación, comités científicos, estancias, sexenios, GWT-RPC, editor CVN."
argument-hint: "[--profile|--publicaciones|--congresos|--divulgacion|--comites|--estancias|--periodos|--otrosmeritosinv|--actividad-cientifica] [--direct] [--json]"
user-invocable: true
---

# CVN CLI — Automatización del Editor CVN de FECYT

## Qué es

`cvn-cli` es una CLI Node.js que automatiza el editor CVN de FECYT (`https://editor.cvn.fecyt.es`). El editor es una aplicación **GWT (Google Web Toolkit)** con un protocolo de serialización binario llamado **GWT-RPC** — no tiene API REST. Esta CLI ofrece dos modos: RPC directo (~0.5s) y navegador Playwright (~5s).

## Requisitos previos

- Node.js ≥ 18
- Chrome (para extracción automática de cookies en macOS)
- Haber iniciado sesión en `https://editor.cvn.fecyt.es` al menos una vez en Chrome

## Primer uso

```bash
cd /opt/cvn-cli
npm install                       # instalar dependencias
npm run auth:install-host         # registrar el host nativo una vez
# cargar chrome-extension/ en chrome://extensions (Modo desarrollador → Cargar descomprimida)
node src/cli.js --auth            # esperar al clic de la extensión (CVN + Clarivate)
node src/cli.js --profile --direct  # probar que funciona (~0.6s)
```

## Autenticación

La CLI habla con **dos servicios independientes**, cada uno con su propia sesión:

| Servicio                 | Para qué                                      | Cookie de sesión         |
| ------------------------ | --------------------------------------------- | ------------------------ |
| CVN (`editor.cvn.fecyt.es`) | todas las secciones del CVN                | `CVN_NODE` + `JSESSIONID` |
| Clarivate JCR (`jcr.clarivate.com`) | `--add-impacto` (JIF, categoría, cuartil) | `PSSID`                  |

La **extensión de Chrome** captura ambas en un solo clic y refresca los dos caches:

- `~/.cvn-cli/cookies.json` — cookies del CVN
- `~/.cvn-cli/clarivate.json` — `PSSID` de Clarivate

Si falta alguna de las dos sesiones, el clic guarda la que sí existe y el badge
se pone amarillo (`!`) con un tooltip indicando en qué web hay que iniciar sesión;
verde (`OK`) = ambas refrescadas.

Orden de resolución de las cookies del CVN:

1. **Variables de entorno** — `CVN_NODE` / `CVN_JSESSIONID`
2. **Archivo cache** — `~/.cvn-cli/cookies.json` (generado por la extensión)

Orden de resolución del `PSSID` de Clarivate:

1. **Variable de entorno** — `JCR_PSSID` (incluye las comillas del quoted-string)
2. **Archivo cache** — `~/.cvn-cli/clarivate.json` (generado por la extensión)

```bash
# Refrescar sesiones: inicia sesión en el editor CVN (y en jcr.clarivate.com
# para datos JCR) y pulsa la extensión. También puedes esperar desde la CLI:
node src/cli.js --auth

# Para CI/CD o entornos sin Chrome, usa variables de entorno:
export CVN_NODE="YOUR_CVN_NODE"
export CVN_JSESSIONID="YOUR_CVN_JSESSIONID"
export JCR_PSSID='"YOUR_CLARIVATE_PSSID"'   # solo para --add-impacto
```

## Todos los comandos

| Comando                  | Modo directo                      | Descripción                                      |
| ------------------------ | --------------------------------- | ------------------------------------------------ |
| `--auth`                 | —                                 | Extrae cookies de sesión CVN desde Chrome        |
| `--profile`              | `--profile --direct`              | Datos personales de identificación               |
| `--publicaciones`        | `--publicaciones --direct`        | Publicaciones científicas (33 registros)         |
| `--congresos`            | `--congresos --direct`            | Trabajos presentados en congresos (25 registros) |
| `--divulgacion`          | `--divulgacion --direct`          | Actividades de divulgación (7 registros)         |
| `--comites`              | `--comites --direct`              | Comités científicos                              |
| `--estancias`            | `--estancias --direct`            | Estancias de investigación                       |
| `--periodos`             | `--periodos --direct`             | Períodos de actividad investigadora              |
| `--otrosmeritosinv`      | `--otrosmeritosinv --direct`      | Otros méritos de investigación (texto libre)     |
| `--actividad-cientifica` | `--actividad-cientifica --direct` | TODAS las secciones de Act. Científica a la vez  |

**Flags comunes para todos los comandos:**

| Flag            | Efecto                                     |
| --------------- | ------------------------------------------ |
| `--direct`      | Modo rápido: GWT-RPC sin navegador (~0.5s) |
| `--json`        | Salida en JSON para uso programático       |
| `--no-headless` | Navegador visible (depuración)             |

## Dos modos de operación

### Modo Directo RPC (`--direct`)

- **Velocidad**: ~0.5s por consulta
- **Funcionamiento**: `fetch()` con payloads GWT-RPC exactos. Parsea el stream de tokens serializados en **orden inverso** para extraer registros HashMap.
- **Limitación conocida**: `fechaNacimiento` aparece como `_fechaNacimientoRaw` (ID numérico) en modo directo. Usa el modo navegador para la fecha legible.

```bash
node src/cli.js --profile --direct --json   # ~0.6s
node src/cli.js --publicaciones --direct     # ~0.5s
node src/cli.js --actividad-cientifica --direct  # todas las secciones juntas
```

### Modo Navegador (por defecto)

- **Velocidad**: ~5-10s por consulta
- **Funcionamiento**: Playwright lanza Chromium headless, inyecta cookies de sesión, navega por las secciones del CVN y extrae datos del DOM.
- **Ventaja**: puede decodificar fechas y otros datos que el RPC almacena como IDs internos.

```bash
node src/cli.js --profile              # ~5s, fecha de nacimiento legible
CVN_HEADLESS=false node src/cli.js --profile  # ventana visible (debug)
CVN_SLOW_MO=500 node src/cli.js --profile     # cámara lenta (debug)
```

## Flujos de trabajo típicos

### Consultar todo el CVN de una vez

```bash
node src/cli.js --auth                                  # 1. autenticar
node src/cli.js --actividad-cientifica --direct --json > cvn.json  # 2. volcar todo
```

### Consultar una sección específica

```bash
node src/cli.js --publicaciones --direct --json | python3 -m json.tool  # publicaciones formateadas
node src/cli.js --congresos --direct       # congresos en tabla
```

### Depurar con navegador visible

```bash
CVN_HEADLESS=false CVN_SLOW_MO=300 node src/cli.js --estancias
```

## Solución de problemas

### `403 Forbidden` o sesión expirada

Las cookies han caducado. Vuelve a iniciar sesión en `https://editor.cvn.fecyt.es` en Chrome y ejecuta:

```bash
node src/cli.js --auth
```

### `Strong-name hash mismatch`

Los hashes GWT cambian cuando FECYT redespliega el editor. Recaptura los hashes del tráfico de red o de `gwtappbase.nocache.js` y actualiza `src/config.js`.

### Error `//EX[...]` en modo directo

El servidor GWT devolvió una excepción. El mensaje de error está en el array tras `//EX`. Suele indicar sesión expirada o parámetros incorrectos.

### `--add-impacto` falla con "No Clarivate session found" (antes: `JCR_PSSID is not set`)

Falta la cookie `PSSID` de Clarivate. Inicia sesión en `https://jcr.clarivate.com`
en Chrome y pulsa la extensión (captura CVN + Clarivate de una vez), o define
`JCR_PSSID` (valor entre comillas). El cache vive en `~/.cvn-cli/clarivate.json`.

### `--add-citas` añade la fila pero no se guarda

CVN descarta silenciosamente las filas de Citas con contador `0` (responde `//OK`
pero no persiste nada). Si Google Scholar reporta 0 citas, no hay fila que
guardar. Verifica siempre releyendo el detalle de la publicación.

## Arquitectura para desarrolladores

```
src/
├── cli.js              # Punto de entrada CLI (commander.js)
├── config.js           # Hashes strong-name GWT, URLs de servicios
├── auth.js             # Caches de sesión (CVN + Clarivate) escritos por la extensión
├── gwt-rpc.js          # Parsers de respuestas GWT-RPC (token stream inverso)
├── rpc-client.js       # Cliente RPC directo (fetch() sin navegador)
├── scraper.js          # Fallback Playwright para scraping DOM
├── profile.js          # Comando --profile
├── publicaciones.js / publicaciones-cmd.js
├── congresos.js / congresos-cmd.js
├── divulgacion.js / divulgacion-cmd.js
├── comites.js / comites-cmd.js
├── estancias.js / estancias-cmd.js
├── periodos.js / periodos-cmd.js
├── otrosmeritos-cmd.js
└── actividad-cientifica-cmd.js
```

**Patrón para añadir una nueva sección** (ver `gwt-rpc.md` para guía completa):

1. Encontrar el código de sección con `node sweep.mjs`
2. Añadir parser en `src/gwt-rpc.js` → `parseXResponse(body)`
3. Añadir payload + función pública en `src/rpc-client.js` → `getXPayload()` / `getX()`
4. Crear `src/nuevaseccion-cmd.js` que rutee entre modo directo y navegador
5. Cablear en `src/cli.js`: añadir opción y action handler
6. Para el fallback navegador: crear scraper Playwright en `src/nuevaseccion.js`

**Principios del código:**

- **ESM exclusivamente**: `import`/`export`, sin `require()`
- **Sin clases** — funciones puras y módulos
- **Parsers devuelven arrays de objetos planos**: `[{field1, field2, ...}, ...]`
- **Nunca commits de cookies, tokens o datos de sesión**
